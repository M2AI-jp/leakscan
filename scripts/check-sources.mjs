#!/usr/bin/env node
/* LeakScan — link rot check. A breach list whose citations 404 is worthless,
 * so every source URL in the dataset is checked. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const entries = JSON.parse(readFileSync(join(ROOT, 'data/breaches.json'), 'utf8'));

const urls = new Map();
for (const e of entries) for (const s of e.sources || []) {
  if (!urls.has(s.url)) urls.set(s.url, []);
  urls.get(s.url).push(e.id);
}

const UA = { 'user-agent': 'LeakScan-link-check/1.0 (+https://leakscan.matsunai.com)' };
const dead = [];
let ok = 0;

async function probe(url) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(url, { method, headers: UA, redirect: 'follow', signal: AbortSignal.timeout(25000) });
      await res.body?.cancel();
      if (res.ok) return { ok: true };
      if (method === 'GET') return { ok: false, status: res.status };
    } catch (e) {
      if (method === 'GET') return { ok: false, status: String(e.message || e) };
    }
  }
  return { ok: false, status: 'unknown' };
}

// 全URLは14日で一巡する。LINK_CHECK_ALL=1 は手動の全件確認用。
const day = Math.floor(Date.now() / 86400000);
const list = [...urls.keys()].filter(url => process.env.LINK_CHECK_ALL === '1' ||
  createHash('sha256').update(url).digest().readUInt32BE(0) % 14 === day % 14);
const hosts = new Map();
for (const url of list) {
  const host = new URL(url).hostname;
  if (!hosts.has(host)) hosts.set(host, []);
  hosts.get(host).push(url);
}
const groups = [...hosts.values()];
// 同一ホストは直列に処理し、次のURLまで700ミリ秒空ける。
async function worker() {
  while (groups.length) {
    const group = groups.shift();
    for (const url of group) {
      const result = await probe(url);
      if (result.ok) ok++;
      else dead.push({url, status: result.status, ids: urls.get(url)});
      await new Promise(resolve => setTimeout(resolve, 700));
    }
  }
}
await Promise.all(Array.from({length: 5}, worker));
console.log(`全 ${urls.size} URLを14日で巡回。本日の確認対象は ${list.length} URLです。`);

console.log(`出典URL ${list.length} 件中 ${ok} 件が生存`);
if (dead.length) {
  console.log(`\nリンク切れ ${dead.length} 件:`);
  for (const d of dead) console.log(`  ✗ [${d.status}] ${d.url}\n      使用: ${d.ids.join(', ')}`);
  process.exit(1);
}
