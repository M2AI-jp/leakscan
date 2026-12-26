"""公表元の月別一覧と報道の新着情報を確認する。記事本文は保存しない。"""
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.parse import urljoin, urlsplit
import json, re, sys, time
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
queue = root / 'review/notices.json'
found = {x['url']:x for x in json.loads(queue.read_text())} if queue.exists() else {}
known = {s['url'] for e in json.loads((root/'data/breaches.json').read_text()) for s in e['sources']}
pattern = re.compile('漏えい|漏洩|流出|紛失|誤送|誤交付|誤配|誤廃棄|誤掲載|不正アクセス|情報漏れ|情報の公開|墨塗り|個人情報.*(事故|不備|お詫び)')

class Links(HTMLParser):
    def __init__(self):
        super().__init__(); self.rows = []; self.link = None
    def handle_starttag(self, tag, attrs):
        if tag == 'a': self.link = dict(attrs).get('href'); self.title = ''
    def handle_data(self, data):
        if self.link: self.title += data
    def handle_endtag(self, tag):
        if tag == 'a' and self.link:
            self.rows.append((self.link, self.title)); self.link = None

def scan(name, url, xml=False):
    with urlopen(Request(url, headers={'User-Agent':'LeakScan/1.0 (+https://leakscan.matsunai.com)'}), timeout=15) as res:
        raw = res.read(5000000)
    if xml:
        rows = [(e.findtext('{*}link'),e.findtext('{*}title')) for e in ET.fromstring(raw).iterfind('.//{*}item')]
    else:
        parser = Links(); parser.feed(raw.decode('utf-8')); rows = parser.rows
    if not rows: raise ValueError('一覧が空です')
    for href, title in rows:
        link = urljoin(url,href or '')
        if not href or urlsplit(link).scheme != 'https' or urlsplit(link).hostname != urlsplit(url).hostname: continue
        if pattern.search(title or '') and link not in known:
            found[link] = dict(source=name, title=' '.join(title.split())[:240], url=link)

now = datetime.now(timezone(timedelta(hours=9)))
months = range(1,now.month+1) if '--year' in sys.argv else [now.month]
sources = [('Security NEXT','https://www.security-next.com/feed',True),('大阪府','https://www.pref.osaka.lg.jp/shinchaku/shinchaku.xml',True),('山口大学','https://www.yamaguchi-u.ac.jp/news/')]
for m in months:
    sources.extend([('大阪市',f'https://www.city.osaka.lg.jp/hodoshiryo/0-{now.year}{m:02}.html' if m!=now.month else 'https://www.city.osaka.lg.jp/hodoshiryo/0-Curr.html'),('三重大学',f'https://www.mie-u.ac.jp/news/topics/{now.year}/{m:02}/')])
for source in sources:
    try: scan(*source)
    except Exception as err: print(f'::warning::{source[0]} {source[1]} {err}')
    time.sleep(.35)
rows = [found[k] for k in sorted(found) if k not in known]
queue.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')
print(f'公式発表・報道の確認候補 {len(rows)} 件')
