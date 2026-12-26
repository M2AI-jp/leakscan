import importlib.util
from pathlib import Path
from datetime import date
import unittest

spec = importlib.util.spec_from_file_location('disclosures', Path(__file__).resolve().parents[1]/'scripts/disclosures.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class DisclosuresTest(unittest.TestCase):
    def test_only_factual_fields_from_domestic_article(self):
        p=m.Articles()
        p.feed('<article><time>2026-12-01</time><time>2026-12-04</time><h3>試験大学｜他社の要約</h3><p class="context">企業所在地：日本 ／ 教育</p><p>保存してはいけない要約</p><a class="source" href="https://example.ac.jp/news">原文</a></article><article><time>2026-12-01</time><h3>海外社</h3><p class="context">所在地：米国</p><a class="source" href="https://example.com">原文</a></article>')
        self.assertEqual(p.rows,[dict(url='https://example.ac.jp/news',organization='試験大学',disclosed='2026-12-01')])

    def test_previous_year_and_extra_pages(self):
        xml='<urlset>'+''.join('<url><loc>'+u+'</loc></url>' for u in ['https://security.qutori.jp/disclosures/2027-01.html','https://security.qutori.jp/disclosures/2026-12-p2.html','https://security.qutori.jp/disclosures/2026-11.html','https://example.com/disclosures/2027-01.html'])+'</urlset>'
        self.assertEqual(len(m.pages(xml,date(2027,1,2))),2)

    def test_pending_survives_partial_fetch_and_date_change(self):
        row=lambda u,d='2026-12-01':dict(url=u,organization='試験大学',disclosed=d)
        decisions=[dict(url='known',action='link',target='one',disclosed='2026-12-01'),dict(url='closed',action='exclude',disclosed='2026-12-01')]
        result=m.merge([row('pending')],[row('known'),row('closed','2026-12-03')],decisions,[dict(id='one',sources=[dict(url='known')])])
        self.assertEqual({r['url'] for r in result},{'pending','closed'})
        self.assertIn('変更',result[0]['reason'])

    def test_missing_target_stays_pending(self):
        result=m.merge([], [dict(url='u',organization='市',disclosed='2026-12-01')], [dict(url='u',action='add',target='missing')],[])
        self.assertEqual(result[0]['reason'],'掲載先を確認してください')

if __name__=='__main__':unittest.main()
