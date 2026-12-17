// 每日抓取實際票價（Travelpayouts / Aviasales Data API），寫入 data/fares/
// 需求：GitHub Secret「TRAVELPAYOUTS_TOKEN」。沒有設定時只印出提示，不會失敗。
// 資料性質：Aviasales 使用者最近 48 小時內實際搜尋到的票價快取（非保留價格）。
import fs from 'node:fs/promises';
import path from 'node:path';

const TOKEN = process.env.TRAVELPAYOUTS_TOKEN;
const MARKETS = (process.env.FARE_MARKETS || 'tw,hk,us').split(',').map(s => s.trim()).filter(Boolean);
const MONTHS = Number(process.env.FARE_MONTHS || 6);
const CONCURRENCY = Number(process.env.FARE_CONCURRENCY || 4);
const API = process.env.FARE_API || 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates';
const OUT = 'data/fares';

if (!TOKEN) {
  console.log('::warning::尚未設定 TRAVELPAYOUTS_TOKEN，略過票價更新（網頁會繼續顯示估價）。');
  process.exit(0);
}

const TODAY = new Date().toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ym = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const months = [];
{
  const now = new Date();
  for (let i = 0; i < MONTHS; i++) months.push(ym(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1))));
}
const nextMonth = m => { const [y, mo] = m.split('-').map(Number); return ym(new Date(Date.UTC(y, mo, 1))); };

let calls = 0, failures = 0;
async function call(params, market) {
  const url = `${API}?${new URLSearchParams({ ...params, currency: 'twd', market, limit: '1000', sorting: 'price', unique: 'false', direct: 'false' })}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    calls++;
    try {
      const res = await fetch(url, { headers: { 'X-Access-Token': TOKEN, 'Accept-Encoding': 'gzip' } });
      if (res.status === 429) { await sleep(2000 * (attempt + 1)); continue; }
      if (res.status === 401 || res.status === 403) throw new Error(`API 權杖無效（HTTP ${res.status}）`);
      if (!res.ok) { await sleep(800); continue; }
      const j = await res.json();
      return Array.isArray(j.data) ? j.data : [];
    } catch (e) {
      if (String(e.message).includes('權杖')) throw e;
      await sleep(800);
    }
  }
  failures++;
  return [];
}

// 第一個市場（台灣）查滿全部月份；查不到時，其他市場先用前 3 個月探測，有資料才查滿，節省 API 呼叫
async function fetchMarket(origin, q, market, list) {
  const rows = [];
  for (const m of list) {
    rows.push(...await call({ origin, destination: q, departure_at: m, return_at: m, one_way: 'false' }, market));
    rows.push(...await call({ origin, destination: q, departure_at: m, return_at: nextMonth(m), one_way: 'false' }, market));
    rows.push(...await call({ origin, destination: q, departure_at: m, one_way: 'false' }, market));
    // 單程：one_way=true 且不帶 return_at
    rows.push(...(await call({ origin, destination: q, departure_at: m, one_way: 'true' }, market)).filter(r => !r.return_at));
    await sleep(120);
  }
  return rows;
}
async function fetchRoute(origin, q) {
  const [first, ...rest] = MARKETS;
  const rows = await fetchMarket(origin, q, first, months);
  if (rows.length) return { market: first, rows };
  for (const m of rest) {
    let found = false;
    for (const mo of months.slice(0, 3)) {
      if ((await call({ origin, destination: q, departure_at: mo, one_way: 'false' }, m)).length) { found = true; break; }
    }
    if (found) return { market: m, rows: await fetchMarket(origin, q, m, months) };
  }
  return { market: null, rows: [] };
}

function compact(rows) {
  // 同一組（去程日、回程日、航空、轉機數）只留最便宜；每組日期最多留 6 家
  const best = new Map();
  for (const r of rows) {
    if (!r || !r.price || !r.departure_at || r.departure_at.slice(0, 10) < TODAY) continue;
    const key = [r.departure_at.slice(0, 10), (r.return_at || '').slice(0, 10), r.airline, r.transfers, r.return_transfers ?? ''].join('|');
    const cur = best.get(key);
    if (!cur || r.price < cur.price) best.set(key, r);
  }
  const byDates = new Map();
  for (const r of best.values()) {
    const k = r.departure_at.slice(0, 10) + '|' + (r.return_at || '').slice(0, 10);
    if (!byDates.has(k)) byDates.set(k, []);
    byDates.get(k).push(r);
  }
  const out = [];
  for (const list of byDates.values()) {
    list.sort((a, b) => a.price - b.price).slice(0, 6).forEach(r => out.push([
      r.departure_at, r.return_at || null, Math.round(r.price), r.airline || '', String(r.flight_number || ''),
      r.transfers ?? 0, r.return_transfers ?? null, r.duration_to ?? null, r.duration_back ?? null, r.link || '',
      r.origin_airport || '', r.destination_airport || '',
    ]));
  }
  return out.sort((a, b) => a[2] - b[2]);
}

const routes = JSON.parse(await fs.readFile('data/routes.json', 'utf8')).origins;
const jobs = [];
for (const [origin, list] of Object.entries(routes)) for (const r of list) jobs.push({ origin, ...r });

const index = { updated: new Date().toISOString(), source: 'Travelpayouts / Aviasales Data API（最近 48 小時搜尋快取）', months, routes: {} };
let i = 0;
async function worker() {
  while (i < jobs.length) {
    const job = jobs[i++];
    const { market, rows } = await fetchRoute(job.origin, job.q);
    const t = compact(rows);
    if (!t.length) continue;
    await fs.mkdir(path.join(OUT, job.origin), { recursive: true });
    await fs.writeFile(path.join(OUT, job.origin, `${job.d}.json`), JSON.stringify({ updated: index.updated, market, t }));
    const rt = t.filter(x => x[1]), ow = t.filter(x => !x[1]);
    index.routes[`${job.origin}-${job.d}`] = {
      n: t.length, market,
      rt: rt.length ? [rt[0][2], rt[0][0].slice(0, 10), rt[0][1].slice(0, 10)] : null,
      ow: ow.length ? [ow[0][2], ow[0][0].slice(0, 10)] : null,
    };
  }
}
try {
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
} catch (e) {
  console.log(`::error::${e.message}`);
  process.exit(1);
}
// 移除這次沒有資料的舊路線檔，避免顯示過期票價
for (const origin of Object.keys(routes)) {
  const dir = path.join(OUT, origin);
  let files = [];
  try { files = await fs.readdir(dir); } catch { continue; }
  for (const f of files) if (!index.routes[`${origin}-${f.replace('.json', '')}`]) await fs.rm(path.join(dir, f));
}
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, 'index.json'), JSON.stringify(index));
console.log(`完成：${Object.keys(index.routes).length} 條航線有實際票價；API 呼叫 ${calls} 次，失敗 ${failures} 次。`);
