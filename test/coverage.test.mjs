import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { revision } from '../scripts/lib/review.mjs';
const dir = mkdtempSync(join(tmpdir(), 'leakscan-'));
try {
  cpSync(new URL('../scripts',import.meta.url), join(dir,'scripts'), {recursive:true});
  for (const d of ['data','review']) mkdirSync(join(dir,d));
  cpSync(new URL('../data/meta.json',import.meta.url), join(dir,'data/meta.json'));
  const save = (path,data) => writeFileSync(join(dir,path),JSON.stringify(data));
  const read = path => JSON.parse(readFileSync(join(dir,path)));
  const run = (name, now, maxAge = 0) => {
    const args = now ? ['--require', './clock.cjs'] : [];
    if (now) writeFileSync(join(dir, 'clock.cjs'), `Date.now = () => Date.parse('${now}');`);
    return execFileSync(process.execPath, [...args, `scripts/${name}.mjs`], {
      cwd: dir, encoding: 'utf8',
      env: { ...process.env, LEAKSCAN_FEED_SNAPSHOT: join(dir, 'snapshot'), MAX_AGE_DAYS: String(maxAge), MAX_PER_RUN: '0' }
    });
  };
  save('data/breaches.json',[]);
  const incidents = Array.from({length:65},(_,n)=>({id:`20260101-${100000+n}`,organization:{name:n===0?'ABC':'試験市'},dates:{first_published:'2026-01-01'},leaked_data:[n===64?'other':n%2?'email':'health_medical'],url:`https://incidents.seory.co.jp/incidents/20260101-${100000+n}/`}));
  save('snapshot',{incidents});
  run('autoadd'); run('autoadd'); run('coverage');
  const entries = read('data/breaches.json');
  assert.equal(entries.length,64);
  assert.deepEqual(entries.find(e=>e.company==='ABC').match.names,[]);
  assert.deepEqual(read('review/feed.json').map(x=>x.id),[incidents[64].id]);
  save('review/decisions.json',[{id:incidents[64].id,revision:revision(incidents[64]),action:'exclude'}]);
  run('coverage');
  assert.deepEqual(read('review/feed.json'),[]);
  incidents[64].leaked_data=['phone'];
  save('snapshot',{incidents}); run('autoadd'); run('coverage');
  assert.equal(read('review/feed.json')[0].reason,'確認後に配信内容が変更されました');
  assert.equal(read('data/breaches.json').length,64);
  save('review/decisions.json',[]);
  save('snapshot',{incidents}); run('autoadd'); run('coverage');
  assert.equal(read('data/breaches.json').length,65);
  assert.deepEqual(read('review/feed.json'),[]);

  // 公表日を過去1日まで含めるとき、収集と追記の対象は日本時間の午前0時に切り替わる。
  const days = ['2026-12-31', '2026-12-30'];
  save('snapshot', { incidents: days.map((day, i) => ({ ...incidents[i], dates: { first_published: day } })) });
  for (const [now, expected] of [
    ['2026-12-31T23:59:59+09:00', days],
    ['2027-01-01T00:00:00+09:00', days.slice(0, 1)],
    ['2026-12-31T23:59:59Z', days.slice(0, 1)],
    ['2027-01-01T00:00:00Z', days.slice(0, 1)]
  ]) {
    save('data/breaches.json', []);
    const listed = [...run('collect', now, 1).matchAll(/^CAND (\S+)/gm)].map(m => m[1]);
    assert.deepEqual(listed, expected, `collect ${now}`);
    run('autoadd', now, 1);
    assert.deepEqual(read('data/breaches.json').map(e => e.disclosed), expected, `autoadd ${now}`);
  }
} finally { rmSync(dir,{recursive:true,force:true}); }
