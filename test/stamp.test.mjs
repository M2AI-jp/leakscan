/* 更新日が自動で押されるかの検査。
 *
 *   node test/stamp.test.mjs
 *
 * 商品名に入れた年とデータの年がずれたときに気づけるかも、ここで見る。
 *
 * これが無かったあいだ、data/meta.json の updated は手で書いた値のままだった。
 * 日次ジョブが事案を追記してもサイトの「最終更新」は動かず、
 * 新しい事案が古い日付のまま出ていた。気づけなかったのはテストが無かったため。
 *
 * 仮の作業場にリポジトリを写してから build.mjs / stamp.mjs を動かす。
 * 本物の data/ には触らない。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORK = mkdtempSync(join(tmpdir(), 'leakscan-stamp-'));
process.on('exit', () => rmSync(WORK, { recursive: true, force: true }));
for (const dir of ['scripts', 'data', 'site', 'extension']) {
  cpSync(join(ROOT, dir), join(WORK, dir), { recursive: true });
}

const run = (...args) => execFileSync(process.execPath, args, { cwd: WORK, encoding: 'utf8' });
const build = () => run('scripts/build.mjs');
const stamp = () => run('scripts/stamp.mjs');
const meta = () => JSON.parse(readFileSync(join(WORK, 'data/meta.json'), 'utf8'));
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const bpath = join(WORK, 'data/breaches.json');
const manifestPath = join(WORK, 'extension/manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const steps = readFileSync(join(ROOT, '.github/workflows/daily.yml'), 'utf8')
  .split(/^ +- name: /m).map(step => step.split('\n').map(line => line.trim()));
const gen = steps.find(step => step.includes('id: gen'));

let pass = 0, fail = 0;
const ok = (name, fn) => {
  try { fn(); pass++; }
  catch (e) { fail++; console.error('NG ' + name + '\n   ' + (e && e.message)); }
};

/* daily.yml は警告の行数を year_stray に記録する。複数年でも警告は1行にまとまる。 */
function checkWarnings(out, name, years) {
  const warnings = out.split('\n').filter(line => line.includes('混ざっています'));
  assert.equal(warnings.length, years.length ? 1 : 0, out);
  if (years.length) {
    const expected = `収録年に ${years.join('・')} が混ざっています。商品名は「${name}」のまま。`;
    assert.ok(warnings[0].startsWith(expected), out);
  }
}

/* ---------------------------------------------- 中身が変わっていないとき */
const source = readFileSync(bpath, 'utf8');
const entries = JSON.parse(source);
const before = meta();
const initialBuild = build();
ok('中身が同じなら更新日は動かない（CIが毎回落ちないため）', () => {
  const m = meta();
  assert.equal(m.updated, before.updated);
  assert.equal(m.version, before.version);
  assert.equal(m.fingerprint, before.fingerprint);
});

ok('リポジトリの meta.json の指紋は、いまの事案と一致している', () => {
  assert.ok(before.fingerprint, 'fingerprint が空（build.mjs を実行してコミットすること）');
  assert.equal(meta().fingerprint, before.fingerprint);
});

ok('実データの警告には、商品名と異なる公表年だけが含まれる', () => {
  const brandYear = manifest.name.match(/20\d{2}/)?.[0];
  const years = new Set(entries.map(e => e.disclosed.split('-')[0]));
  const stray = [...years].filter(y => brandYear && y !== brandYear && /^20\d{2}$/.test(y));
  assert.match(initialBuild, /^収録年/m);
  checkWarnings(initialBuild, manifest.name, stray.sort());
});

/* ---------------------------------------------- 事案が変わったとき */
const changed = { ...entries[0], scope: (entries[0].scope || '') + '（テスト）' };
writeFileSync(bpath, JSON.stringify([changed, ...entries.slice(1)], null, 2) + '\n');
build();

ok('事案が変わったら更新日が今日になる', () => {
  assert.equal(meta().updated, today);
});

ok('version も更新日に合う（二つが食い違わない）', () => {
  assert.equal(meta().version, today.replace(/-/g, '.'));
});

ok('データの改訂番号が増える', () => {
  assert.equal(meta().dataRevision, (before.dataRevision || 0) + 1);
});

ok('指紋が変わっている', () => {
  assert.notEqual(meta().fingerprint, before.fingerprint);
});

ok('配信物とブラウザ拡張の写しにも新しい日付が入る', () => {
  for (const f of ['site/data/meta.json', 'extension/data/meta.json']) {
    const m = JSON.parse(readFileSync(join(WORK, f), 'utf8'));
    assert.equal(m.updated, today, f);
  }
});

const after = meta();
build();
ok('もう一度ビルドしても何も変わらない', () => {
  assert.deepEqual(meta(), after);
});

/* ---------------------------------------------- 確認日 */
ok('stamp.mjs は確認日を今日にする', () => {
  writeFileSync(join(WORK, 'data/meta.json'),
    JSON.stringify({ ...after, checked: '2020-01-01' }, null, 2) + '\n');
  stamp();
  assert.equal(meta().checked, today);
});

ok('stamp.mjs は更新日に触らない（「確認した」と「変わった」は別のこと）', () => {
  assert.equal(meta().updated, after.updated);
  assert.equal(meta().fingerprint, after.fingerprint);
});

ok('stamp.mjs を二度動かしても何も変わらない', () => {
  const m1 = meta();
  stamp();
  assert.deepEqual(meta(), m1);
});

ok('確認日は更新日より古く表示されない', () => {
  /* site/assets/app.js の lastChecked と同じ規則 */
  const lastChecked = (m) => {
    const u = String(m.updated || ''), c = String(m.checked || '');
    return c > u ? c : u;
  };
  assert.equal(lastChecked({ updated: '2026-11-06' }), '2026-11-06', 'checked が無い古い配信物');
  assert.equal(lastChecked({ updated: '2026-11-06', checked: '2026-11-09' }), '2026-11-09');
  assert.equal(lastChecked({ updated: '2026-11-06', checked: '2026-11-01' }), '2026-11-06', '逆転していたら新しい方');
});

/* ---------------------------------------------- 商品名の年 */
const brand = '試験版2026';
const december = {
  id: 'test-dec', disclosed: '2026-12-31', company: '試験社', service: '試験サービス',
  sector: '未分類', match: { domains: [], names: ['試験社'] }, categories: ['email'],
  records: '公表なし', records_num: null, status: 'investigating', cause: 'unknown',
  ai_link: 'unconfirmed', sources: [{ title: '発表', url: 'https://example.org/notice' }], official: true
};
const january = { ...december, id: 'test-jan', disclosed: '2027-01-01' };

// 未来日の検査を含め、合成データだけを日本時間の2027年1月1日午前8時に検証する。
writeFileSync(join(WORK, 'clock.cjs'), `Date.now = () => Date.parse('2026-12-31T23:00:00Z');`);
function buildSample(name, rows) {
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, name }));
  writeFileSync(bpath, JSON.stringify(rows));
  run('--require', './clock.cjs', 'scripts/validate.mjs');
  return run('--require', './clock.cjs', 'scripts/build.mjs');
}

ok('2026年の事案だけなら商品名の年と一致し、警告は出ない', () => {
  const out = buildSample(brand, [december]);
  assert.match(out, /^収録年: 2026（商品名の 2026 と一致）$/m);
  checkWarnings(out, brand, []);
});

ok('年をまたぐと両年の事案が配信され、2027年の警告だけで日次更新の要確認条件を満たす', () => {
  const rows = [january, december];
  const out = buildSample(brand, rows);
  checkWarnings(out, brand, ['2027']);
  const buildIndex = gen.indexOf('node scripts/build.mjs | tee /tmp/build.txt');
  const yearIndex = gen.indexOf(`echo "year_stray=$(grep -c '混ざっています' /tmp/build.txt || true)" >> "$GITHUB_OUTPUT"`);
  assert.ok(buildIndex >= 0 && yearIndex > buildIndex, '生成ログから year_stray を記録する');
  const triage = steps.find(step => step[0].startsWith('要確認のIssue'));
  const condition = triage.find(line => line.startsWith('if: '));
  assert.ok(condition.slice(4).split(' || ').includes("steps.gen.outputs.year_stray != '0'"));
  for (const dir of ['data', 'site/data', 'extension/data']) {
    assert.deepEqual(JSON.parse(readFileSync(join(WORK, dir, 'breaches.json'))), rows, dir);
    assert.equal(JSON.parse(readFileSync(join(WORK, dir, 'meta.json'))).updated, '2027-01-01', dir);
  }
});

ok('商品名から年を外したら、ずれの指摘はしない', () => {
  const out = buildSample('試験版', [january, december]);
  assert.match(out, /^収録年: 2026・2027（商品名に年は入っていません）$/m);
  checkWarnings(out, '試験版', []);
});

/* ---------------------------------------------- 日次更新の取り消し */
// 一時リポジトリの登録内容を復元元にする。呼び出し元の Git の設定は引き継がない。
const git = (...args) => execFileSync('git', args, { cwd: WORK, env: { PATH: process.env.PATH } });
git('init', '-q');
writeFileSync(bpath, source);
git('add', '--', 'data/breaches.json');
ok('日次更新では生成前に事案が検証され、失敗時は追記が取り消される', () => {
  const validateIndex = gen.indexOf('node scripts/validate.mjs');
  assert.ok(validateIndex >= 0 && validateIndex < gen.indexOf('node scripts/build.mjs | tee /tmp/build.txt'));
  assert.ok(!gen.includes('continue-on-error: true'));
  const rollback = steps.find(step => step.includes('if: failure()'));
  assert.ok(rollback.includes('git checkout -- data/breaches.json || true'));
});

for (const [name, bad, error] of [
  ['IDの重複', JSON.stringify([...entries, entries[0]]), /id が重複/],
  ['公表日の誤り', JSON.stringify([...entries, { ...january, disclosed: '2027-01-32' }]), /disclosed が実在しない日付/],
  ['途中で切れたJSON', source.trimEnd().slice(0, -1), /SyntaxError/]
]) {
  ok(`${name}は生成前に拒否され、事案が追記前の内容に戻る`, () => {
    writeFileSync(bpath, bad);
    const result = spawnSync(process.execPath, ['scripts/validate.mjs'], { cwd: WORK, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, error);
    git('checkout', '--', 'data/breaches.json');
    assert.equal(readFileSync(bpath, 'utf8'), source);
  });
}

console.log(`検査（更新日と商品名の年）: ${pass} 件合格` + (fail ? ` / ${fail} 件失敗` : ''));
process.exit(fail ? 1 : 0);
