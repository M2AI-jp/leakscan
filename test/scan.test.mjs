// Gmailに接続せず、検索が一部失敗しても照合済みとして表示しないことを確認する。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import M from '../extension/lib/match.js';
const code=readFileSync(new URL('../extension/content/gmail.js',import.meta.url),'utf8');
const start=code.indexOf('  async function runScan('),end=code.indexOf('/* --------------------------------------------------------------- selftest');
assert.ok(start>0 && end>start);
const run = new Function('runSearch','buildQuery','matchSender',`
  let cancelled=false;
  const TRUNCATION_ROWS=24, location={}, chrome={runtime:{sendMessage(){}}};
  const mountOverlay=()=>({update(){},done(){}});
  ${code.slice(start,end)}
  return runScan;`);
const services=['first','second'].map(id=>({id,domains:[id+'.example'],names:[]}));
const test=fn=>run(fn,M.buildQuery,M.matchSender)({services,options:{batchSize:1}});
const empty={senders:[],more:false,rows:0};
const some=await test(async(q,s)=>{if(s==='second.example')throw Error('timeout');return empty});
assert.equal(some.incomplete,1);assert.equal(some.scanned,1);assert.equal(some.queries,3);
const many=await test(async()=>({...empty,more:true}));
assert.equal(many.scanned,0);assert.equal(many.incomplete,2);
const ok=await test(async()=>({...empty,senders:[{email:'a@first.example',name:'Sender'}]}));
assert.equal(ok.scanned,2);assert.equal(ok.incomplete,0);assert.equal(ok.matches[0].id,'first');
