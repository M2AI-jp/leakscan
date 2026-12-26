#!/usr/bin/env python3
"""大阪市の未処理の一括公表を、公開せず個別レビュー候補に展開する。
出力済みsource_urlは再取得しない。失敗したURLは次回再試行する。
"""
import argparse
import json
import re
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen


class TableParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables = []
        self.depth = 0
        self.rows = []
        self.row = None
        self.cell = None
        self.links = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'table':
            if not self.depth:
                self.rows = []
            self.depth += 1
        if not self.depth:
            return
        if tag == 'tr':
            self.row = []
        if tag in ('td', 'th') and self.row is not None:
            self.cell = []
            self.links = []
        if tag == 'br' and self.cell is not None:
            self.cell.append(' ')
        if tag == 'a' and self.cell is not None:
            self.links.append(attrs.get('href', ''))

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append((' '.join(''.join(self.cell).split()), self.links))
            self.cell = None
        if tag == 'tr' and self.row is not None:
            self.rows.append(self.row)
            self.row = None
        if tag == 'table' and self.depth:
            self.depth -= 1
            if not self.depth:
                self.tables.append(self.rows)


def extract_items(document, notice):
    parser = TableParser()
    parser.feed(document)
    items = []
    for table in parser.tables:
        if not any(any('事案の概要' in c[0] for c in row) for row in table):
            continue
        for row in table:
            if len(row) < 4 or not row[0][0].isdigit():
                continue
            number, report, detail, count = [c[0] for c in row[:4]]
            # No keyword-based exclusions: a reviewer checks losses and other cases too.
            items.append({
                'source': '大阪市', 'source_url': notice['url'],
                'source_title': notice['title'], 'item_number': int(number),
                'reported': report, 'title': detail, 'records_text': count,
                'department': row[4][0] if len(row) > 4 else '',
                'individual_urls': [urljoin(notice['url'], u) for u in row[2][1]],
                'status': 'review',
            })
    return items


def collect(notices, existing, fetch):
    output = list(existing)
    processed = {i['source_url'] for i in existing if 'source_url' in i}
    failures = []
    for notice in notices:
        url = notice.get('url', '')
        if (notice.get('source') != '大阪市' or '一括公表' not in notice.get('title', '')
                or url in processed):
            continue
        parts = urlsplit(url)
        if parts.scheme != 'https' or parts.hostname != 'www.city.osaka.lg.jp':
            failures.append({'url': url, 'error': '公式HTTPS URLではありません'})
            continue
        try:
            items = extract_items(fetch(url), notice)
            if not items:
                raise ValueError('事案の表が見つかりません（訂正発表を含む）')
            output.extend(items)
            processed.add(url)
        except Exception as exc:
            failures.append({'url': url, 'error': str(exc)})
    return output, failures


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--notices', type=Path, default=root / 'review/notices.json')
    parser.add_argument('--output', type=Path, default=root / 'review/osaka-items.json')
    args = parser.parse_args()
    notices = json.loads(args.notices.read_text())
    existing = json.loads(args.output.read_text()) if args.output.exists() else []

    def fetch(url):
        with urlopen(url, timeout=30) as response:
            if urlsplit(response.url).hostname != 'www.city.osaka.lg.jp':
                raise ValueError('公式ドメイン外への転送')
            document = response.read().decode('utf-8')
        time.sleep(0.3)
        return document

    output, failures = collect(notices, existing, fetch)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix('.tmp')
    temporary.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(args.output)
    print(json.dumps({'new_items': len(output) - len(existing), 'failures': failures}, ensure_ascii=False))
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main())
