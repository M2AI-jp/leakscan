// 個人情報漏えい事案チェッカー（breachcheckjp.com） CC BY 4.0 の公開データを加工。
// 同じIDの改訂を別事故にせず、他の配信で掲載済みの事案には出典だけを追加する。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { normCompany, UA } from './lib/source-feed.mjs';
import { guessSector } from './lib/sector.mjs';
const url = 'https://breachcheckjp.com/data/incidents.json';
const credit = '個人情報漏えい事案チェッカー（breachcheckjp.com）を加工して作成（CC BY 4.0）';
const fields = {name:'name',address:'address',phone:'phone',email:'email',birth:'dob',gender:'gender',
  card_number:'card',card_security_code:'card',password:'login_credential',login_id:'member_id',
  purchase_history:'purchase_history',bank_account:'bank',id_document:'id_document',health:'medical',mynumber:'my_number'};
const sectors = {'金融':'金融・保険','行政':'公共','IT・通信':'IT・ソフトウェア','医療':'医療・ヘルスケア'};
const causes = {vendor_breach:'vendor',unauthorized_access:'unauthorized_access',misconfiguration:'misconfiguration',
  ransomware:'ransomware',mis_send:'mis_send',lost_device:'lost_device',insider:'insider'};
const safeUrl = s => {try {return ['https:','http:'].includes(new URL(s).protocol)} catch {return false}};
export const revision = i => createHash('sha256').update(JSON.stringify(i)).digest('hex');
export function latest(rows) {
  if (!Array.isArray(rows) || !rows.length) throw Error('配信が空です');
  const entries = new Map();
  for(const row of rows) {
    const {incident_id:id,version,org_name:name,published_at:date} = row;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || !Number.isInteger(version) || !name || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('配信形式を確認してください');
    const old = entries.get(id);
    const first = old && old.first<date ? old.first : date;
    entries.set(id, { first, row:old && old.row.version>version ? old.row : row });
  }
  return entries;
}
function cite(e,row) {
  const add = (url,title) => {if(!e.sources.some(s=>s.url===url))e.sources.push({title,url})};
  for (const [index,path] of row.source_urls.entries()) {
    if(safeUrl(path) && (row.source_kind?.[index]==='official' || !e.sources.length))
      add(path,row.source_kind?.[index]==='official'?'関連する公式発表':'参考報道');
  }
  add(`https://breachcheckjp.com/incidents/${row.incident_id}/`,credit);
}
export function sync(db, input, ledger, meta) {
  const latestRows=latest(input), byId=new Map(db.map(e=>[e.id,e]));
  const checked=new Map(ledger.map(d=>[d.id,d]));
  const orgs=new Map(), urls=new Map();
  function index(e){
    for(const n of [e.company,e.service,...e.match.names]){
      const name=normCompany(n);if(!name)continue;
      if(!orgs.has(name))orgs.set(name,new Set());orgs.get(name).add(e.id);
    }
    for(const s of e.sources)urls.set(s.url,e.id);
  }
  db.forEach(index);
  let added=0, linked=0, excluded=0;
  const review=[];
  for (const [id,{row,first}] of latestRows) {
    const d=checked.get(id),fingerprint=revision(row),co=row.org_name;
    const pending=(reason,matches=[])=>review.push({id,organization:co,reason,matches,url:`https://breachcheckjp.com/incidents/${id}/`,fingerprint});
    if(d && d.fingerprint!==fingerprint){pending('前回の確認後に公表内容が更新されました',d.target?[d.target]:[]);continue;}
    if(d?.action==='review'){pending(d.note);continue;}
    if(d?.action==='exclude'||first<'2026-01-01'){excluded++;continue;}
    if(d?.action==='link'||d?.action==='add' && byId.has(d.target)){
      const e=byId.get(d.target);
      if(!e){pending('掲載先を確認してください');continue;}
      cite(e,row);linked++;continue;
    }
    const categories=[...new Set(row.leaked_fields.map(key=>fields[key]).filter(Boolean))];
    const recordId=`bc-${id}`;
    if (!d) {
      const matches=new Set(orgs.get(normCompany(co))||[]);
      for(const ref of row.source_urls)if(urls.has(ref))matches.add(urls.get(ref));
      if(matches.size||byId.has(recordId)) {pending('同じ組織または発表の既存事案を確認してください',[...matches]);continue;}
      if(!categories.length || !row.source_kind?.includes('official') || !(row.extraction_confidence>=0.8)) {pending('個人情報の種類または発表資料を確認してください');continue;}
    }
    if(!['confirmed','possibility'].includes(row.status)||!row.source_urls.some(safeUrl)) {pending('最新の状態と出典を確認してください');continue;}
    if (!d && !row.source_urls.some((u,k)=>safeUrl(u) && row.source_kind?.[k]==='official')) {pending('公式発表のURLを確認してください');continue;}
    if(!categories.length)categories.push('unknown');
    const service=row.service_names.filter(Boolean).join(' / ')||co;
    const cause=causes[row.cause]||'unknown',status=row.status==='confirmed'?'confirmed':'possible';
    const count=Number.isSafeInteger(row.affected_count)&&row.affected_count>0?row.affected_count:null;
    const records=count?`${count.toLocaleString('ja-JP')}件${status==='possible'?'（可能性）':''}`:'公表なし';
    const names=[co].filter(n=>n.replace(/[\s・,，.。]/g,'').length>=(/[぀-ヿ一-鿿]/.test(n)?2:4));
    const category=categories.filter(k=>k!=='unknown').map(k=>meta.categories[k]).join('、')||'個人情報';
    const e={id:recordId,company:co,service,sector:sectors[row.org_sector]||((!row.org_sector||row.org_sector==='その他')?guessSector(co):row.org_sector),
      match:{domains:[],names},disclosed:first,records,records_num:count,categories,status,cause,ai_link:'unconfirmed',
      scope:`${service}に関する事案です。${category}が${status==='confirmed'?'漏えいしました':'漏えいした可能性があります'}。${row.via_vendor?'関連先は'+row.via_vendor+'です。':''}`,sources:[]};
    cite(e,row);db.push(e);index(e);byId.set(e.id,e);added++;
    if(!d)ledger.push({id,action:'add',target:recordId,fingerprint});
  }
  db.sort((a,b)=>b.disclosed.localeCompare(a.disclosed)||a.id.localeCompare(b.id));
  return {added,linked,excluded,review,checked:latestRows.size};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const file=name=>new URL(`../${name}.json`,import.meta.url);
  const read=name=>JSON.parse(readFileSync(file(name),'utf8'));
  const save=(name,rows)=>writeFileSync(file(name),JSON.stringify(rows,null,2)+'\n');
  const ledgerPath='review/breachcheck-decisions';
  const ledger=existsSync(file(ledgerPath))?read(ledgerPath):[];
  const db=read('data/breaches');
  let rows;
  if(process.env.BREACHCHECK_FILE) rows=JSON.parse(readFileSync(process.env.BREACHCHECK_FILE,'utf8'));
  else {
    const res=await fetch(url,{headers:UA,signal:AbortSignal.timeout(60000)});
    if(!res.ok)throw Error(`取得失敗 ${res.status}`);
    rows=await res.json();
  }
  const r=sync(db,rows,ledger,read('data/meta'));
  save('data/breaches',db);save(ledgerPath,ledger);save('review/breachcheck',r.review);
  console.log(`版をまとめた事案 ${r.checked} 件、追加 ${r.added} 件、掲載済み ${r.linked} 件、対象外 ${r.excluded} 件、要確認 ${r.review.length} 件`);
}
