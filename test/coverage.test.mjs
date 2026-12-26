import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const dir = mkdtempSync(join(tmpdir(), 'leakscan-'));
try {
  cpSync(new URL('../scripts',import.meta.url), join(dir,'scripts'), {recursive:true});
  for (const d of ['data','review']) mkdirSync(join(dir,d));
  cpSync(new URL('../data/meta.json',import.meta.url), join(dir,'data/meta.json'));
  const save = (path,data) => writeFileSync(join(dir,path),JSON.stringify(data));
  const read = path => JSON.parse(readFileSync(join(dir,path)));
  const run = name => execFileSync(process.execPath,[`scripts/${name}.mjs`],{cwd:dir,env:{...process.env,LEAKSCAN_FEED_SNAPSHOT:join(dir,'snapshot'),MAX_AGE_DAYS:'0',MAX_PER_RUN:'0'}});
  save('data/breaches.json',[]);
  const incidents = Array.from({length:65},(_,n)=>({id:`20260101-${100000+n}`,organization:{name:n===0?'ABC':'試験市'},dates:{first_published:'2026-01-01'},leaked_data:[n===64?'other':n%2?'email':'health_medical'],url:`https://incidents.seory.co.jp/incidents/20260101-${100000+n}/`}));
  save('snapshot',{incidents});
  run('autoadd'); run('autoadd'); run('coverage');
  const entries = read('data/breaches.json');
  assert.equal(entries.length,64);
  assert.deepEqual(entries.find(e=>e.company==='ABC').match.names,[]);
  assert.deepEqual(read('review/feed.json').map(x=>x.id),[incidents[64].id]);
  incidents[64].leaked_data=['phone'];
  save('snapshot',{incidents}); run('autoadd'); run('coverage');
  assert.equal(read('data/breaches.json').length,65);
  assert.deepEqual(read('review/feed.json'),[]);
} finally { rmSync(dir,{recursive:true,force:true}); }
