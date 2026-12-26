"""国内の公表資料へのリンクを確認待ちに保存する。本文は保存しない。"""
import argparse
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import time
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

HOST = 'security.qutori.jp'
SITEMAP = f'https://{HOST}/sitemap.xml'
ROOT = Path(__file__).resolve().parents[1]


class Articles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.field = None
        self.tag = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'article':
            self.row = {'company': '', 'date': '', 'context': '', 'url': ''}
        if self.row is None:
            return
        if tag == 'h3':
            self.field, self.tag = 'company', tag
        elif tag == 'time' and not self.row['date']:
            self.field, self.tag = 'date', tag
        elif tag == 'p' and 'context' in attrs.get('class', '').split():
            self.field, self.tag = 'context', tag
        elif tag == 'a' and 'source' in attrs.get('class', '').split():
            self.row['url'] = self.row['url'] or attrs.get('href', '')

    def handle_data(self, text):
        if self.row is not None and self.field:
            self.row[self.field] += text

    def handle_endtag(self, tag):
        if tag == self.tag:
            self.field = self.tag = None
        if tag != 'article' or self.row is None:
            return
        r = self.row
        if ('所在地：日本' in r['context'] and
                re.fullmatch(r'\d{4}-\d{2}-\d{2}', r['date'].strip()) and
                urlsplit(r['url']).scheme in ('https', 'http') and urlsplit(r['url']).hostname):
            self.rows.append(dict(url=r['url'], organization=r['company'].split('｜')[0].strip(),
                                  disclosed=r['date'].strip()))
        self.row = None
        self.field = self.tag = None


def pages(xml, today):
    months = {today.strftime('%Y-%m'), (today.replace(day=1)-timedelta(days=1)).strftime('%Y-%m')}
    result = set()
    for el in ET.fromstring(xml).iter():
        if el.tag.split('}')[-1] != 'loc' or not el.text:
            continue
        u = urlsplit(el.text.strip())
        m = re.fullmatch(r'/disclosures/(\d{4}-\d{2})(?:-p\d+)?\.html', u.path)
        if u.scheme == 'https' and u.netloc == HOST and m and m[1] in months:
            result.add(el.text.strip())
    if not result:
        raise ValueError('当月・前月の公表一覧が見つかりません')
    return sorted(result)


def merge(existing, found, decisions, db):
    ledger = {r['url']: r for r in decisions}
    known = {s['url'].rstrip('/') for e in db for s in e.get('sources', [])}
    ids = {e['id'] for e in db}
    combined = {r['url']: r for r in existing}
    newest = {}
    for r in found:
        url = r['url']
        if url not in newest or newest[url]['disclosed'] < r['disclosed']:
            newest[url] = r
    combined.update(newest)
    out = []
    for url, r in combined.items():
        d = ledger.get(url)
        changed = d and d.get('disclosed') and d['disclosed'] != r.get('disclosed')
        if changed:
            reason = '確認後に一覧の公表日が変更されました'
        elif d and d['action'] == 'review':
            reason = d.get('note') or '前回から確認待ちです'
        elif d and d['action'] in ('add', 'link') and d.get('target') not in ids:
            reason = '掲載先を確認してください'
        elif url.rstrip('/') in known or (d and d['action'] in ('add', 'link', 'exclude')):
            continue
        else:
            reason = r.get('reason') or '新しい公表資料の内容を確認してください'
        out.append(dict(url=url, organization=r.get('organization', r.get('company', '')),
                        disclosed=r.get('disclosed', ''), reason=reason))
    return sorted(out, key=lambda r: (r['disclosed'], r['url']), reverse=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--snapshot-dir', type=Path)
    ap.add_argument('--root', type=Path, default=ROOT)
    args = ap.parse_args()
    last = 0
    def fetch(url):
        nonlocal last
        if args.snapshot_dir:
            name = 'qt-sitemap.xml' if url == SITEMAP else 'qt-'+url.rsplit('/', 1)[-1]
            return (args.snapshot_dir / name).read_bytes()
        time.sleep(max(0, 1-(time.monotonic()-last)))
        last = time.monotonic()
        with urlopen(Request(url, headers={'User-Agent':'LeakScan/1.0 (+https://leakscan.matsunai.com/)'}), timeout=30) as res:
            if urlsplit(res.geturl()).hostname != HOST:
                raise ValueError('一覧が別ドメインへ転送されました')
            raw = res.read(12000001)
            if len(raw) > 12000000:
                raise ValueError('一覧が12MBを超えています')
            return raw
    def read(path):
        p = args.root / path
        return json.loads(p.read_text()) if p.exists() else []
    today = datetime.now(timezone(timedelta(hours=9))).date()
    found, failures = [], []
    try:
        urls = pages(fetch(SITEMAP), today)
    except Exception as exc:
        print(f'::warning::公表一覧の取得に失敗しました {exc}')
        return 1
    for url in urls:
        try:
            parser = Articles()
            parser.feed(fetch(url).decode('utf-8'))
            if not parser.rows:
                raise ValueError('国内の公表資料が見つかりません')
            found.extend(parser.rows)
        except Exception as exc:
            failures.append(url)
            print(f'::warning::{url} {exc}')
    output = merge(read('review/disclosures.json'), found, read('review/disclosure-decisions.json'), read('data/breaches.json'))
    path = args.root / 'review/disclosures.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(output, ensure_ascii=False, indent=2)+'\n')
    temporary.replace(path)
    print(f'公表一覧の取得成功 {len(urls)-len(failures)}/{len(urls)}、確認待ち {len(output)} 件')
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main())
