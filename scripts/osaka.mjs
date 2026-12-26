// 市の発表のうち、メール誤送信による漏えいが明示されたものだけを登録する。
import { readFileSync, writeFileSync } from 'node:fs';
import { UA } from './lib/source-feed.mjs';
const file = new URL('../data/breaches.json', import.meta.url);
const queue = new URL('../review/notices.json', import.meta.url);
const db = JSON.parse(readFileSync(file));
const notices = JSON.parse(readFileSync(queue));
const known = new Set(db.flatMap(e => e.sources.map(s => s.url)));
for (const { title, url } of notices) {
  const id = /^https:\/\/www\.city\.osaka\.lg\.jp\/hodoshiryo\/[a-z0-9_-]+\/(\d+)\.html$/.exec(url)?.[1];
  if (!id || known.has(url) || !/メール誤送信による個人情報等?の漏えいについて（[^）]+）$/.test(title)) continue;
  await new Promise(r => setTimeout(r, 600));
  try {
    const res = await fetch(url, { headers: UA, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw Error(String(res.status));
    const html = await res.text();
    const date = /class="page_day01"><p>(\d{4})年(\d+)月(\d+)日/.exec(html);
    if (!date || !/<title>[^<]*メール誤送信による個人情報等?の漏えいについて<\/title>/.test(html) || !html.includes('メールアドレス')) continue;
    const disclosed = date.slice(1).map(n => n.padStart(2,'0')).join('-');
    const service = title.split('におけるメール誤送信')[0];
    if (service === title || db.some(e => e.company === '大阪市' && e.disclosed === disclosed)) continue;
    db.push({ id: `osaka-${id}`, company:'大阪市', service, sector:'公共', match:{ domains:['city.osaka.lg.jp'], names:['大阪市'] }, disclosed,
      records:'公式発表を参照', records_num:null, categories:['email'], status:'confirmed',
      scope:`大阪市が${service}でのメール誤送信による個人情報の漏えいを公表しました。対象人数や情報の詳細は市の発表で確認してください。`,
      cause:'unknown', ai_link:'unconfirmed', sources:[{title,url}] });
    known.add(url);
    console.log('公式発表から追加', disclosed, service);
  } catch (err) { console.warn(`::warning::${url} ${err.message}`); }
}
db.sort((a,b) => b.disclosed.localeCompare(a.disclosed) || a.id.localeCompare(b.id));
writeFileSync(file, JSON.stringify(db,null,2)+'\n');
writeFileSync(queue, JSON.stringify(notices.filter(n => !known.has(n.url)),null,2)+'\n');
