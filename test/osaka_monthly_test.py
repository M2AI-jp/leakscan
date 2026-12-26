import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('osaka_monthly', Path(__file__).resolve().parents[1] / 'scripts/osaka_monthly.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
NOTICE = {'source': '大阪市', 'title': '令和8年1月一括公表分', 'url': 'https://www.city.osaka.lg.jp/hodoshiryo/somu/example.html'}
HTML = '''<table><tr><th>項番</th><th>報告日</th><th>事案の概要</th><th>人数</th></tr>
<tr><td>1</td><td>12月3日</td><td>資料の混入<br><a href="/example.html">個別公表</a></td><td>2</td><td>架空課</td></tr>
<tr><td>2</td><td>12月4日</td><td>誤廃棄</td><td>1</td><td>架空課</td></tr></table>'''


class MonthlyTest(unittest.TestCase):
    def test_extract_preserves_review_cases_and_year_ambiguity(self):
        items = module.extract_items(HTML, NOTICE)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]['reported'], '12月3日')
        self.assertEqual(items[0]['individual_urls'], ['https://www.city.osaka.lg.jp/example.html'])
        self.assertEqual(items[1]['status'], 'review')
        self.assertEqual(items[1]['title'], '誤廃棄')

    def test_filter_deduplicate_and_retry_failure(self):
        calls = []
        def fetch(url):
            calls.append(url)
            return HTML
        rows, errors = module.collect([NOTICE, NOTICE, dict(NOTICE, source='他市')], [], fetch)
        self.assertEqual(len(rows), 2)
        self.assertEqual(len(calls), 1)
        self.assertFalse(errors)
        module.collect([NOTICE], rows, fetch)
        self.assertEqual(len(calls), 1)
        rows, errors = module.collect([NOTICE], [], lambda url: '<p>表なし</p>')
        self.assertFalse(rows)
        self.assertEqual(len(errors), 1)
        rows, errors = module.collect([dict(NOTICE, url='https://example.com/x')], [], fetch)
        self.assertFalse(rows)
        self.assertEqual(len(calls), 1)


if __name__ == '__main__':
    unittest.main()
