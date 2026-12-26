// 続報で取り下げた事案の復活と、統合先が消えた照合結果を検出する。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => JSON.parse(readFileSync(new URL(`../${name}.json`, import.meta.url)));
const entries = new Set(read('data/breaches').map(row => row.id));
const withdrawn = read('review/withdrawn');
assert.equal(new Set(withdrawn.map(row => row.id)).size, withdrawn.length, '取り下げ記録の重複');
for (const row of withdrawn) {
  assert.ok(!entries.has(row.id), `取り下げた事案が再掲載されました ${row.id}`);
  assert.ok(row.reason && /^https?:\/\//.test(row.url), `続報の根拠がありません ${row.id}`);
}
for (const name of ['decisions', 'breachcheck-decisions', 'hackd-decisions', 'disclosure-decisions']) {
  for (const row of read(`review/${name}`)) {
    if (row.action === 'link' || row.action === 'add') {
      assert.ok(entries.has(row.target), `${name} の掲載先がありません ${row.id || row.url} ${row.target}`);
    }
  }
}
console.log(`取り下げ ${withdrawn.length} 件と4種類の照合記録を確認しました。`);
