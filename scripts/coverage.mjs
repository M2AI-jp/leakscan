// 配信の全IDを掲載済み・要確認に分け、登録漏れがあれば日次処理を止める。
import { readFileSync, writeFileSync } from 'node:fs';
import { fetchFeedOrSkip, isPersonal, isKnown, knownIndex } from './lib/source-feed.mjs';
const db = JSON.parse(readFileSync(new URL('../data/breaches.json', import.meta.url)));
const { incidents } = await fetchFeedOrSkip('全件照合');
const index = knownIndex(db, new Set(incidents.map(i => i.id)));
const review = [];
for (const i of incidents) {
  if (index.byId.has(i.id)) continue;
  const matches = index.named.filter(e => isKnown(i, { byId: index.byId, named: [e] })).map(e => e.id);
  const reason = !isPersonal(i) ? '個人情報の項目を要確認' : matches.length ? '重複の可能性' : '追加漏れ';
  review.push({ id: i.id, reason, organization: i.organization.name, url: i.url, matches });
}
writeFileSync(new URL('../review/feed.json', import.meta.url), JSON.stringify(review, null, 2) + '\n');
console.log(`配信 ${incidents.length} 件、掲載済み ${incidents.length - review.length} 件、要確認 ${review.length} 件`);
if (review.some(r => r.reason === '追加漏れ')) throw Error('追記できなかった事案があります');
