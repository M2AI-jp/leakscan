// 配信の内容が変わった時だけ、以前確認した事案を再確認する。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
const file = new URL('../../review/decisions.json', import.meta.url);
export const decisions = new Map((existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : []).map(d => [d.id,d]));
export function revision(i) {
  const fields = [i.organization.name, i.dates, i.status, i.records, i.leaked_data, i.types,
    i.entry_vectors, i.announcements, i.summary];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}
