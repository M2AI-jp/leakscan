// HackD (CC BY 4.0) の構造化項目を加工して登録する。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normCompany } from './lib/source-feed.mjs';
import { guessSector } from './lib/sector.mjs';
const ROOT = resolve(process.env.LEAKSCAN_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..'));
const CAT = {name:'name',email:'email',address:'address',phone:'phone',birthdate:'dob',password:'login_credential',employee_data:'employment',bank_account:'bank',credit_card:'card',health:'medical',my_number:'my_number'};
const validUrl = s => { try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } };
export const keyOf = (i,a) => 'hackd-' + createHash('sha256').update(`${i.id}/${a.org}`).digest('hex').slice(0,20);
const sourceUrl = i => `https://hackd.jp/ja/incidents/${encodeURIComponent(i.id)}/`;
export const digest = (i,a) => createHash('sha256').update(JSON.stringify([i.id, i.status, i.summary?.ja, i.dates, i.corrections, a, i.sources?.map(s=>s.url)])).digest('hex');
const namesOf = o => [...new Set([o.name_ja,...(o.aliases||[])])].filter(n=>typeof n==='string' && n.replace(/\s/g,'').length >= (/[一-鿿ぁ-ヿ]/.test(n)?2:4) && !['お客様','サービス','サポート','事務局','会員','情報','お知らせ'].includes(n));
export function importHackd(db, feed, organizations, decisions=[]) {
  if (!Array.isArray(feed?.incidents) || !feed.incidents.length || !Array.isArray(organizations?.organizations)) throw Error('HackDのデータ形式が不正です');
  const orgs = new Map(organizations.organizations.map(o=>[o.id,o]));
  const review = []; let added=0,updated=0;
  const original = [...db];
  const checked = new Map(decisions.map(d => [d.id,d]));
  const byId = new Map(db.map(e => [e.id,e]));
  const today = new Date(Date.now() + 9*3600000).toISOString().slice(0,10);
  const seen = new Set();
  for (const i of feed.incidents) for (const a of i.affected_orgs || []) {
    const day = a.disclosed || i.dates?.first_disclosed;
    if (day && day < '2026-01-01') continue;
    const o=orgs.get(a.org), id=keyOf(i,a), cats=[...new Set((a.data_types||[]).map(t=>CAT[t]).filter(Boolean))];
    const description=i.summary?.ja||'', url=sourceUrl(i), fingerprint=digest(i,a);
    const pending = reason => review.push({id,organization:o?.name_ja||a.org,url,reason,fingerprint});
    if (seen.has(id)) throw Error(`HackD 組織IDの重複 ${id}`);
    seen.add(id);
    const prior = checked.get(id);
    if (prior) {
      if (prior.fingerprint !== fingerprint) pending('確認後に配信内容が変更されました');
      else if (prior.action === 'review') pending(prior.note);
      else if (prior.action !== 'exclude' && !byId.has(prior.target)) pending('紐付け先を確認してください');
      continue;
    }
    if (!day || day > today) {pending('対象となる公表日を確認してください');continue;}
    if (!a.disclosed) {pending('組織別の公表日を要確認');continue;}
    if (!o?.name_ja) {pending('組織名が未確認');continue;}
    if (!cats.length) {pending('個人情報の項目を要確認');continue;}
    if (/漏[洩え].{0,12}(確認されていない|認められない|なかった|確認されなかった)|個人情報.{0,12}(含まれない|含まれていない|保存していない)|流出.{0,12}(なかった|確認されなかった)/.test(description)) {pending('漏えいの否定または調査中の説明を要確認');continue;}
    if (!/漏[洩え]|流出|持ち出|取得|盗ま|窃取|閲覧|誤送|紛失/.test(description)) {pending('個人情報への影響を要確認');continue;}
    // 取引先ごとの発表がない場合は元事故の状態を転用しない。
    const ownSources=(i.sources||[]).filter(s=>validUrl(s.url) && (a.notice_source_id ? s.id===a.notice_source_id : i.affected_orgs.length===1));
    if (!ownSources.length) {pending('当該組織の出典を要確認');continue;}
    const existing = db.find(e=>e.id===id);
    if (existing && existing.hackd_fingerprint===fingerprint) continue;
    // 手作業で修正したデータは更新せず、差分を確認対象に残す。
    if (existing) {pending('掲載済み事案の続報を要確認');continue;}
    const tokens=[o.name_ja,...(o.aliases||[])].map(normCompany).filter(Boolean);
    const matches=original.filter(e=>[e.company,e.service,...(e.match?.names||[])].some(n=>tokens.includes(normCompany(n))));
    const exact=matches.filter(e=>(e.sources||[]).some(s=>ownSources.some(t=>t.url===s.url)));
    if (exact.length===1) {
      const e=exact[0];if (!e.sources.some(s=>s.url===url)) e.sources.push({title:'HackD｜日本のサイバー被害記録（照合に使用）',url});
      continue;
    }
    if (matches.length) {pending('既存組織の事案との同一性を要確認');continue;}
    if (i.affected_orgs.length>1 || /含まれていません|含まれません|含まれず|対象外|カード情報.{0,16}ない|パスワード.{0,16}ない/.test(description)) {pending('組織別の対象範囲と除外項目を要確認');continue;}
    const count=Number.isInteger(a.records_affected)&&a.records_affected>=0?a.records_affected:null;
    const qualifier=a.records_qualifier;
    const records=count===null?'公表なし':`${qualifier==='up_to'?'最大':qualifier==='estimated'?'約':''}${count.toLocaleString('ja-JP')}件（情報源の公表値）`;
    // 件数の有無は漏えいの確定と同義ではない。
    const possible=/可能性|おそれ|恐れ|否定でき/.test(description) || qualifier==='up_to';
    const confirmed=i.affected_orgs.length===1 && !possible && /漏えいした|漏洩した|流出した|流出を確認|漏えいを確認|漏洩を確認|取得された|誤送信/.test(description);
    const status=confirmed?'confirmed':possible?'possible':'investigating';
    db.push({id,company:o.name_ja,service:o.name_ja,sector:guessSector(o.name_ja),match:{domains:[],names:namesOf(o)},disclosed:a.disclosed,records,records_num:count,categories:cats,status,scope:`${o.name_ja}に関する個人情報の事故です。情報源に記載された漏えい項目を分類しています。対象範囲や最新の調査結果は出典で確認してください。`,cause:'unknown',ai_link:'unconfirmed',sources:[...ownSources.map(s=>({title:s.title||'当該組織の事案の出典',url:s.url})),{title:'HackD｜日本のサイバー被害記録を加工して作成（CC BY 4.0）',url}],hackd_fingerprint:fingerprint});added++;
  }
  db.sort((a,b)=>b.disclosed.localeCompare(a.disclosed)||a.id.localeCompare(b.id));
  return {db,review,added,updated};
}
async function load(path,url) {
  if(path)return JSON.parse(readFileSync(path,'utf8'));
  const r=await fetch(url,{signal:AbortSignal.timeout(60000),headers:{'user-agent':'LeakScan/1.0 (+https://leakscan.matsunai.com)'}});
  if(!r.ok)throw Error(`HackD取得失敗 ${r.status}`);
  return r.json();
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [feed,orgs]=await Promise.all([load(process.env.HACKD_INCIDENTS,'https://hackd.jp/data/incidents.json'),load(process.env.HACKD_ORGANIZATIONS,'https://hackd.jp/data/organizations.json')]);
  const p=join(ROOT,'data/breaches.json'),db=JSON.parse(readFileSync(p,'utf8'));
  const ledger=join(ROOT,'review/hackd-decisions.json');
  if(feed.license!=='CC BY 4.0' || orgs.license!=='CC BY 4.0') throw Error('HackDの利用条件を再確認してください');
  const result=importHackd(db,feed,orgs,existsSync(ledger)?JSON.parse(readFileSync(ledger,'utf8')):[]);
  mkdirSync(join(ROOT,'review'),{recursive:true});
  writeFileSync(p,JSON.stringify(result.db,null,2)+'\n');
  writeFileSync(join(ROOT,'review/hackd.json'),JSON.stringify(result.review,null,2)+'\n');
  console.log(`HackDから追加 ${result.added} 件、要確認 ${result.review.length} 件`);
}
