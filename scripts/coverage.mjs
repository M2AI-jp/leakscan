// 配信の全IDを掲載済み・確認済み対象外・要確認に分ける。
import { readFileSync, writeFileSync } from 'node:fs';
import { fetchFeedOrSkip, isPersonal, isKnown, knownIndex } from './lib/source-feed.mjs';
import { decisions, revision } from './lib/review.mjs';
const db = JSON.parse(readFileSync(new URL('../data/breaches.json', import.meta.url)));
const { incidents } = await fetchFeedOrSkip('全件照合');
const index = knownIndex(db, new Set(incidents.map(i => i.id)));
const review = [];
let excluded = 0, listed = 0;
for (const i of incidents) {
  const decision = decisions.get(i.id);
  const changed = decision && decision.revision !== revision(i);
  const published = index.byId.has(i.id);
  if (published && !changed) { listed++; continue; }
  if (!published && !changed && decision?.action === 'exclude') { excluded++; continue; }
  const matches = published ? db.filter(e => e.sources.some(s => s.url === i.url)).map(e => e.id)
    : index.named.filter(e => isKnown(i, { byId: index.byId, named: [e] })).map(e => e.id);
  const reason = changed ? '確認後に配信内容が変更されました' : !isPersonal(i) ? '個人情報の項目を要確認' : matches.length ? '重複の可能性' : '追加漏れ';
  review.push({ id: i.id, reason, organization: i.organization.name, url: i.url, matches });
}
writeFileSync(new URL('../review/feed.json', import.meta.url), JSON.stringify(review, null, 2) + '\n');
console.log(`配信 ${incidents.length} 件、掲載済み ${listed} 件、現時点の対象外 ${excluded} 件、要確認 ${review.length} 件`);
if (review.some(r => r.reason === '追加漏れ')) throw Error('追記できなかった事案があります');
