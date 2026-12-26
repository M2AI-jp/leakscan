"""公式発表と報道の一覧から候補を集める。本文や個人の情報は保管しない。"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.parse import urljoin, urlsplit, urldefrag
import json, re, sys, time, unicodedata
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
PATTERN = re.compile(r'漏えい|漏洩|漏泄|情報.{0,8}流出|誤送|誤交付|誤配|誤廃棄|誤掲載|不正アクセス|情報漏れ|墨塗り|紛失|個人(情報|番号).{0,24}(事故|不備|お詫び|おわび|流出|公開|閲覧|滅失|誤り|取扱い誤り|所在不明)|ランサムウェア|サイバー攻撃')

class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.link = None

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            self.link = dict(attrs).get('href')
            self.title = ''

    def handle_data(self, data):
        if self.link:
            self.title += data

    def handle_endtag(self, tag):
        if tag == 'a' and self.link:
            self.rows.append((self.link, self.title))
            self.link = None

def parse(raw, kind):
    if kind == 'html':
        parser = Links()
        try:
            parser.feed(raw.decode('utf-8'))
        except UnicodeDecodeError:
            parser = Links()
            parser.feed(raw.decode('cp932'))
        return parser.rows
    # RSS 1.0、RSS 2.0、Atom の各形式を扱う。一部の自治体はHTMLの文字参照を含む。
    raw = re.sub(rb'&(?!(?:amp|lt|gt|quot|apos);)[a-zA-Z]+;',
                 lambda m: unescape(m[0].decode()).replace('&','&amp;').encode(), raw)
    tree = ET.fromstring(raw)
    rows = []
    for node in tree.iter():
        if node.tag.split('}')[-1] not in ('item','entry'):
            continue
        link = node.find('{*}link')
        if link is not None:
            rows.append((link.get('href') or link.text, node.findtext('{*}title')))
    return rows

class PartialScanError(RuntimeError):
    """月別一覧の取得結果と、再取得が必要なページを保持する。"""
    def __init__(self, matches, failures):
        super().__init__(f"月別一覧のうち{len(failures)}ページを取得できませんでした")
        self.matches = matches
        self.failures = failures

def scan(source):
    name, url = source['name'], source['url']
    req = Request(url,headers={'User-Agent':'LeakScan/1.0 (+https://leakscan.matsunai.com)'})
    with urlopen(req,timeout=20) as res:
        raw = res.read(8000001)
        if len(raw) > 8000000:
            raise ValueError('一覧が8MBを超えています')
        base = res.geturl()
    rows = parse(raw,source['format'])
    if not rows:
        raise ValueError('一覧が空です')
    result = []
    if source.get('follow') == 'monthly':
        # 月の一覧は固定URLにせず、公式の報道発表一覧から取得する。
        seen = set()
        failures = []
        for href, title in rows:
            if not href or not title or not re.search(r'報道発表\s*令和\d+年\d+月', title):
                continue
            link = urldefrag(urljoin(base, href.strip())).url
            if urlsplit(link).scheme != 'https' or urlsplit(link).hostname != urlsplit(base).hostname or link in seen:
                continue
            seen.add(link)
            if len(seen) > 1:
                time.sleep(1)
            try:
                result.extend(scan(dict(name=name, url=link, format='html')))
            except Exception as err:
                failures.append(dict(name=name, url=link, format='html', error=str(err)))
        if not seen:
            raise ValueError('月別の報道発表一覧が見つかりません')
        if failures:
            raise PartialScanError(result, failures)
    for href, title in rows:
        if not href or not title:
            continue
        link = urldefrag(urljoin(base,href.strip())).url
        host = urlsplit(link).hostname
        if urlsplit(link).scheme != 'https' or host not in (urlsplit(base).hostname,urlsplit(url).hostname):
            continue
        title = ' '.join(title.split())
        if PATTERN.search(unicodedata.normalize('NFKC',title)):
            result.append(dict(source=name,title=title[:240],url=link))
    return result

def main():
    queue = ROOT/'review/notices.json'
    found = {x['url']:x for x in json.loads(queue.read_text())} if queue.exists() else {}
    known = {urldefrag(s['url']).url for e in json.loads((ROOT/'data/breaches.json').read_text()) for s in e['sources']}
    decisions = json.loads((ROOT/'review/notice-decisions.json').read_text())
    closed = {d['url']:d.get('title') for d in decisions if d['action']=='exclude'}
    now = datetime.now(timezone(timedelta(hours=9)))
    sources = json.loads((ROOT/'data/public-sources.json').read_text())
    for row in sources:
        row['url'] = row['url'].replace('{ym}',now.strftime('%Y%m'))
    # 月初をまたぐ週は前月末の発表も再取得する。
    months = {(now.year,m) for m in range(1,now.month+1)} if '--year' in sys.argv else {(now.year,now.month)}
    if now.day <= 7:
        prev = now.replace(day=1)-timedelta(days=1)
        months.add((prev.year,prev.month))
    for y,m in sorted(months):
        page = 'Curr' if (y,m)==(now.year,now.month) else f'{y}{m:02}'
        sources.extend([dict(name='大阪市',url=f'https://www.city.osaka.lg.jp/hodoshiryo/0-{page}.html',format='html'),
                        dict(name='三重大学',url=f'https://www.mie-u.ac.jp/news/topics/{y}/{m:02}/',format='html')])
    groups = {}
    for source in sources:
        groups.setdefault(urlsplit(source['url']).hostname,[]).append(source)
    def run(group):
        results = []
        for n, source in enumerate(group):
            if n: time.sleep(1)
            try:
                results.append((source,scan(source),None))
            except PartialScanError as err:
                results.append((source,err.matches,err))
            except Exception as err:
                results.append((source,[],str(err)))
        return results
    failures = []
    incomplete_sources = 0
    collected_count = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        for group in pool.map(run,groups.values()):
            for source, matches, err in group:
                if err:
                    print(f"::warning::{source['name']} {source['url']} {err}")
                    incomplete_sources += 1
                    if isinstance(err, PartialScanError):
                        failures.extend(err.failures)
                    else:
                        failures.append({**source, 'error': str(err)})
                collected_count += len(matches)
                for match in matches:
                    found[match['url']] = match
    rows = [v for k,v in sorted(found.items()) if k not in known and closed.get(k)!=v['title']]
    queue.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')
    (ROOT/'review/unavailable.json').write_text(json.dumps(failures,ensure_ascii=False,indent=2)+'\n')
    print(f'取得成功 {len(sources)-incomplete_sources}/{len(sources)}、公式発表・報道の確認候補 {len(rows)} 件')
    if len(sources)==incomplete_sources and not collected_count:
        raise RuntimeError('すべての情報源の取得に失敗しました')

if __name__ == '__main__':
    main()
