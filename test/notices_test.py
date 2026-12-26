import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('notices', Path(__file__).resolve().parents[1] / 'scripts/notices.py')
notices = importlib.util.module_from_spec(spec)
spec.loader.exec_module(notices)

class Response:
    def __init__(self, url, text): self.url, self.text = url, text
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def read(self, size): return self.text.encode()
    def geturl(self): return self.url

class MonthlyNoticesTest(unittest.TestCase):
    def test_monthly_links_and_host_boundary(self):
        base = 'https://www.city.kumamoto.jp/'
        pages = {
            base + 'index.html': '<a href="dec.html">報道発表　令和8年12月</a><a href="dec.html">報道発表　令和8年12月</a><a href="https://example.com/">報道発表　令和8年11月</a>',
            base + 'dec.html': '<a href="incident.html">個人情報の誤送信について</a><a href="event.html">催しのお知らせ</a>'
        }
        visited = []
        def fetch(req, timeout):
            visited.append(req.full_url)
            return Response(req.full_url, pages[req.full_url])
        with patch.object(notices, 'urlopen', fetch):
            rows = notices.scan(dict(name='熊本市', url=base+'index.html', format='html', follow='monthly'))
        self.assertEqual(visited, [base+'index.html', base+'dec.html'])
        self.assertEqual([r['url'] for r in rows], [base+'incident.html'])

    def test_missing_monthly_links_fail(self):
        url = 'https://www.city.kumamoto.jp/index.html'
        with patch.object(notices, 'urlopen', return_value=Response(url, '<a href="/">ホーム</a>')):
            with self.assertRaisesRegex(ValueError, '月別'):
                notices.scan(dict(name='熊本市', url=url, format='html', follow='monthly'))

if __name__ == '__main__': unittest.main()
