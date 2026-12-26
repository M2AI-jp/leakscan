/* LeakScan matching tests — run with: node test/match.test.js */
const fs = require('fs');
const path = require('path');
const M = require('../extension/lib/match.js');
const A = require('../extension/lib/advice.js');

const entries = JSON.parse(fs.readFileSync(path.join(__dirname, '../site/data/breaches.json'), 'utf8'));
const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '../site/data/meta.json'), 'utf8'));
const services = entries.map((e) => ({ id: e.id, label: e.service, domains: e.match.domains, names: e.match.names }));
const byId = (id) => services.find((s) => s.id === id);
/** 組織の同一性。自治体の局・課は同じ自治体として扱う
 *  （scripts/lib/source-feed.mjs の orgKey と同じ規則） */
const normCo = (s) => {
  const c = String(s || '').normalize('NFKC');
  const m = /^(.{1,8}?[都道府県])(?=[^都道府県]|$)/.exec(c) || /^(.{1,10}?[市区町村])(?=[^市区町村]|$)/.exec(c);
  return m ? m[1] : normCorp(c);
};
/** 法人格・区切りを落として企業名を比べる（同一企業の別事案を区別しないため） */
const normCorp = (s) => String(s || '')
  .normalize('NFKC')
  .replace(/株式会社|有限会社|合同会社|一般財団法人|公益財団法人|公益社団法人|一般社団法人|国立大学法人|学校法人|生活協同組合/g, '')
  .replace(/[（(][^）)]*[）)]/g, '')
  .replace(/[\s・＆&,，.。、]/g, '')
  .toLowerCase();

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function section(t) { console.log('\n' + t); }

/** which services does this sender hit, across the whole DB? */
function hits(sender) {
  return services.filter((s) => M.matchSender(sender, s)).map((s) => s.id);
}

section('1. ドメイン一致');
ok('muji.net → MUJI', M.matchSender({ email: 'info@muji.net', name: '無印良品' }, byId('ryohin-keikaku-muji-2026-10')) === 'domain');
ok('サブドメインも一致', M.matchSender({ email: 'no-reply@mail.muji.com', name: '' }, byId('ryohin-keikaku-muji-2026-10')) === 'domain');
ok('大文字アドレスも一致', M.matchSender({ email: 'News@LAWSON.CO.JP', name: '' }, byId('lawson-id-2026-10')) === 'domain');
ok('部分文字列ドメインは不一致', M.matchSender({ email: 'a@notmuji.net', name: '' }, byId('ryohin-keikaku-muji-2026-10')) === null);
ok('接尾辞偽装ドメインは不一致', M.matchSender({ email: 'a@lawson.co.jp.evil.com', name: '' }, byId('lawson-id-2026-10')) === null);

section('2. 表示名一致（ドメイン未知のサービス）');
ok('表示名「ローソン」', M.matchSender({ email: 'x@unknown-mail.jp', name: 'ローソン' }, byId('lawson-id-2026-10')) === 'name');
ok('全角/半角ゆれを吸収', M.matchSender({ email: 'x@y.jp', name: 'ﾋﾞｯｸﾞｴｺｰ' }, byId('daiichikosho-2026-10')) === 'name');
ok('スペース入り表示名', M.matchSender({ email: 'x@y.jp', name: '花 キューピット' }, byId('hanacupid-2026-10')) === 'name');
ok('短い英字パターンは採用しない', M.minNameLen('au') === 4 && M.minNameLen('ローソン') === 2);

section('3. 関連ドメイン（完全一致でなくても拾う）');
const lawson = byId('lawson-id-2026-10');     // lawson.co.jp
const bic    = byId('biccamera-2026-11');     // biccamera.com
ok('別TLDの同一ブランド', M.matchSender({ email: 'news@lawson.jp', name: '' }, lawson) === 'related');
ok('配信用の別ドメイン(brand+mail)', M.matchSender({ email: 'mg@lawsonmail.jp', name: '' }, lawson) === 'related');
ok('配信用の別ドメイン(接辞+brand)', M.matchSender({ email: 'x@mail-biccamera.jp', name: '' }, bic) === 'related');
ok('ハイフン有無を吸収', M.matchSender({ email: 'x@bic-camera.com', name: '' }, bic) === 'related');
ok('完全一致は related より優先', M.matchSender({ email: 'a@lawson.co.jp', name: '' }, lawson) === 'domain');
ok('サブドメインも domain', M.matchSender({ email: 'a@mail.lawson.co.jp', name: '' }, lawson) === 'domain');
ok('短いブランドは related にしない', M.usableBrand('muji') === false);
ok('一般語は related にしない', M.usableBrand('life') === false && M.usableBrand('point') === false);
ok('数字だけは related にしない', M.usableBrand('12345') === false);

section('4. 誤検知（これが一番大事）');
const innocuous = [
  { email: 'info@lifenet-seimei.co.jp', name: 'ライフネット生命' },
  { email: 'news@point-town.com', name: 'ポイントタウン' },
  { email: 'x@tokyo-gas.co.jp', name: '東京ガス' },
  { email: 'friend@gmail.com', name: '山田太郎' },
  { email: 'noreply@github.com', name: 'GitHub' },
  { email: 'team@slack.com', name: 'Slack' },
  { email: 'paul@example.com', name: 'Paul Auster' },
  { email: 'info@example.co.jp', name: '株式会社サンプル' },
  { email: 'no-reply@accounts.google.com', name: 'Google' },
  { email: 'billing@stripe.com', name: 'Stripe' },
  { email: 'news@nikkei-shimbun-fake.example', name: 'authentication service' }
];
/* 上の差出人は実在の会社なので、その会社が本当に漏洩を公表して自動追記されると
   「その会社自身の事案」に一致する。これは正しい一致で、誤検知ではない
   （2026-11 に東京ガス・ライフネット生命の事案が入り、日次更新が毎回ここで落ちていた）。
   その会社自身の事案（会社名が同じ）は除き、別の会社の事案に一致しないことだけを確かめる。
   ドメインでは「自身」と見なさない（別の会社の事案に誤ったドメインが入ったのを見逃すため）。 */
const ownEntry = (s, id) => {
  const e = entries.find((x) => x.id === id);
  const a = normCorp(s.name), b = normCorp(e.company);
  return a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a));
};
for (const s of innocuous) {
  const h = hits(s);
  const own = h.filter((id) => ownEntry(s, id));
  if (own.length) console.log('  （' + s.email + ' はその会社自身の事案に一致: ' + own.join(',') + '。誤検知には数えない）');
  const other = h.filter((id) => !own.includes(id));
  ok('無関係な差出人が一致しない: ' + s.email, other.length === 0, other.join(','));
}

section('5. 1差出人が別の企業の事案に一致しないか');
/* 同じ企業が年内に複数回漏洩している場合、1つの差出人が複数の事案に
   一致するのは正しい。問題なのは「別の企業の事案」に一致すること。 */
const companyOf = new Map(entries.map((e) => [e.id, normCo(e.company)]));
const sameCompany = (ids) => new Set(ids.map((i) => companyOf.get(i))).size === 1;

let multi = [];
for (const e of entries) {
  for (const d of e.match.domains) {
    const h = hits({ email: 'noreply@' + d, name: '' });
    if (h.length > 1 && !sameCompany(h)) {
      multi.push(d + ' → ' + h.map((i) => i + '(' + companyOf.get(i) + ')').join(', '));
    }
  }
}
ok('別企業への衝突なし', multi.length === 0, multi.join(' | '));

ok('ブランドラベルが別企業と衝突しない', (function () {
  const owner = new Map(); const clash = [];
  for (const s2 of services) for (const d of s2.domains) {
    if (M.isGeoOrGov(d)) continue;              // 自治体はブランド部分で広げない
    if (!M.usableBrand(M.brandLabel(d))) continue;
    const b = M.brandLabel(d).replace(/-/g, '');
    const co = companyOf.get(s2.id);
    if (owner.has(b) && owner.get(b) !== co) clash.push(b + ': ' + owner.get(b) + ' / ' + co);
    else owner.set(b, co);
  }
  return clash.length === 0 || (console.log('     衝突:', clash.join(' | ')), false);
})());

section('6. クエリ生成');
/* 日本語の表示名を含む事案を必ず1つ入れる（引用符の確認のため） */
const mujiSvc = byId('ryohin-keikaku-muji-2026-10');
const batch = [mujiSvc, ...services.filter((s) => s.id !== mujiSvc.id).slice(0, 7)];
const q = M.buildQuery(batch, {});
ok('from:(...) 形式', /^from:\(.+\)$/.test(q));
ok('OR 区切り', q.includes(' OR '));
ok('日本語は引用符で囲む', q.includes('"無印良品"'));
ok('クエリ長が実用範囲 (<1500)', q.length < 1500, 'len=' + q.length);
ok('in:anywhere オプション', M.buildQuery(batch, { includeSpamTrash: true }).endsWith(' in:anywhere'));
const longest = (() => { let mx = 0; for (let i = 0; i < services.length; i += 8) mx = Math.max(mx, M.buildQuery(services.slice(i, i + 8), {}).length); return mx; })();
ok('全バッチで1500字未満', longest < 1500, 'max=' + longest);

section('7. データ整合性');
ok('全エントリにidとsourcesがある', entries.every((e) => e.id && e.sources && e.sources.length));
ok('statusは既知の値', entries.every((e) => meta.status_labels[e.status]));
ok('causeは既知の値', entries.every((e) => meta.cause_labels[e.cause]));
ok('ai_linkは既知の値', entries.every((e) => meta.ai_link_labels[e.ai_link]));
ok('categoriesは既知の値', entries.every((e) => e.categories.every((c) => meta.categories[c])));
ok('照合パターンを持つ事案が9割以上',
  entries.filter((e) => e.match.domains.length || e.match.names.length).length / entries.length > 0.9);
ok('AI断定なし（国内事案でai_link=confirmedがない）',
  !entries.some((e) => e.ai_link === 'confirmed' && e.id !== 'litellm-supplychain-2026-10'));

section('8. 対応アドバイス');
ok('マイナンバーは危険度3', A.severity(['my_number']) === 3);
ok('登録できる全項目に説明がある', Object.keys(require('../data/meta.json').categories).every(c=>A.adviceFor([c]).length));
ok('カード漏洩は危険度3', A.severity(['card', 'name']) === 3);
ok('メールのみは危険度1', A.severity(['email']) === 1);
ok('パスワード漏洩で「今すぐ」が出る', A.adviceFor(['password']).some((a) => a.urgency === 3));
ok('全エントリでアドバイスが1件以上', entries.every((e) => A.adviceFor(e.categories).length >= 1));

section('9. 実在しそうな受信箱でのシミュレーション');
const inbox = [
  { email: 'info@muji.net', name: '無印良品' },
  { email: 'noreply@lawson.co.jp', name: 'ローソン' },
  { email: 'mail@capcom.com', name: 'CAPCOM ID' },
  { email: 'info@so-net.ne.jp', name: 'So-net' },
  { email: 'friend@gmail.com', name: '友人' },
  { email: 'noreply@github.com', name: 'GitHub' },
  { email: 'ticket@skyticket.jp', name: 'skyticket' }
];
const matched = new Set();
for (const s of inbox) for (const id of hits(s)) matched.add(id);
ok('6件中5サービスを検出', matched.size === 5, [...matched].join(', '));
ok('MUJIを検出', matched.has('ryohin-keikaku-muji-2026-10'));
ok('skyticketを検出', matched.has('skyticket-2026-10'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
