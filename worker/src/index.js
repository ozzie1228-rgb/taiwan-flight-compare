// 台灣出發航程規劃：即時票價轉接程式（Cloudflare Worker）
// 作用：保管 SerpApi 金鑰，代替網頁向 Google 航班查詢即時票價，並只回傳網頁需要的欄位。
// 環境變數：SERPAPI_KEY（必填，Cloudflare secret）、ALLOWED_ORIGINS（逗號分隔，可選）

const SERP = 'https://serpapi.com/search.json';
const DEFAULT_ORIGINS = ['https://ozzie1228-rgb.github.io'];
const CACHE_SECONDS = 1800; // 同一查詢 30 分鐘內直接回快取，不重複扣額度

const IATA = /^[A-Z]{3}(,[A-Z]{3}){0,3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMES = /^\d{1,2},\d{1,2}$/;

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).concat(DEFAULT_ORIGINS);
  const ok = origin && (allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : null;
}
const json = (data, status, cors) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });

function baseParams(u) {
  const g = k => (u.searchParams.get(k) || '').trim();
  const p = {
    engine: 'google_flights', hl: 'zh-tw', gl: 'tw', currency: 'TWD',
    departure_id: g('dep').toUpperCase(), arrival_id: g('arr').toUpperCase(),
    outbound_date: g('out'), type: g('ret') ? '1' : '2',
    adults: String(Math.min(9, Math.max(1, +g('adults') || 1))),
    children: String(Math.min(8, Math.max(0, +g('children') || 0))),
    infants_on_lap: String(Math.min(4, Math.max(0, +g('infants') || 0))),
    travel_class: g('cls') === 'biz' ? '3' : '1',
  };
  if (g('ret')) p.return_date = g('ret');
  if (g('stops') === '1') p.stops = '1';
  if (TIMES.test(g('otimes'))) p.outbound_times = g('otimes');
  if (g('ret') && TIMES.test(g('rtimes'))) p.return_times = g('rtimes');
  if (!IATA.test(p.departure_id) || !IATA.test(p.arrival_id) || !DATE.test(p.outbound_date) || (p.return_date && !DATE.test(p.return_date))) return null;
  return p;
}

function exploreParams(u) {
  const g = k => (u.searchParams.get(k) || '').trim();
  const p = { engine: 'google_travel_explore', hl: 'zh-tw', gl: 'tw', currency: 'TWD', departure_id: g('dep').toUpperCase(), travel_mode: '1' };
  if (!IATA.test(p.departure_id)) return null;
  if (g('arr')) { p.arrival_id = g('arr').toUpperCase(); if (!IATA.test(p.arrival_id)) return null; }
  if (g('out')) { if (!DATE.test(g('out')) || (g('ret') && !DATE.test(g('ret')))) return null; p.outbound_date = g('out'); if (g('ret')) p.return_date = g('ret'); else p.type = '2'; }
  else { const m = +g('month') || 0; if (m < 0 || m > 12) return null; p.month = String(m); const d = +g('dur') || 2; p.travel_duration = String(Math.min(3, Math.max(1, d))); }
  if (g('stops') === '1') p.stops = '1';
  if (g('cls') === 'biz') p.travel_class = '3';
  return p;
}
function trimExplore(r) {
  return {
    destinations: (r.destinations || []).map(d => ({
      name: d.name, country: d.country, code: d.destination_airport?.code || null, start: d.start_date || null, end: d.end_date || null,
      price: d.flight_price ?? null, dur: d.flight_duration ?? null, stops: d.number_of_stops ?? null, airline: d.airline || '', al: d.airline_code || '',
    })).filter(d => d.code && d.price),
    flights: (r.flights || []).map(f => ({ from: f.departure_airport?.id, to: f.arrival_airport?.id, price: f.price ?? null, dur: f.duration ?? null, stops: f.number_of_stops ?? null, airline: f.airline || '', al: f.airline_code || '', cheapest: !!f.cheapest_flight })),
    start: r.start_date || null, end: r.end_date || null,
  };
}

const seg = s => ({
  from: s.departure_airport?.id, fromName: s.departure_airport?.name, dep: s.departure_airport?.time,
  to: s.arrival_airport?.id, toName: s.arrival_airport?.name, arr: s.arrival_airport?.time,
  dur: s.duration, airline: s.airline, no: s.flight_number, plane: s.airplane, overnight: !!s.overnight,
});
const itin = (x, best) => ({
  best: !!best, price: x.price ?? null, dur: x.total_duration, type: x.type, logo: x.airline_logo,
  flights: (x.flights || []).map(seg),
  layovers: (x.layovers || []).map(l => ({ id: l.id, name: l.name, dur: l.duration, overnight: !!l.overnight })),
  departure_token: x.departure_token || null, booking_token: x.booking_token || null,
});
function trimFlights(r) {
  return {
    flights: [...(r.best_flights || []).map(x => itin(x, true)), ...(r.other_flights || []).map(x => itin(x, false))],
    insights: r.price_insights ? { lowest: r.price_insights.lowest_price, level: r.price_insights.price_level, range: r.price_insights.typical_price_range } : null,
    google: r.search_metadata?.google_flights_url || null,
  };
}
function trimBooking(r) {
  const pick = o => o && ({
    with: o.book_with, airline: !!o.airline, price: o.price ?? null, title: o.option_title || '', flights: o.marketed_as || [],
    bags: o.baggage_prices || [], req: o.booking_request ? { url: o.booking_request.url, post: o.booking_request.post_data } : null, phone: o.booking_phone || null,
  });
  return {
    options: (r.booking_options || []).map(b => b.separate_tickets
      ? { separate: true, total: b.together?.price ?? null, out: pick(b.departing), back: pick(b.returning) }
      : { separate: false, ...pick(b.together) }),
    bags: r.baggage_prices || null,
    google: r.search_metadata?.google_flights_url || null,
  };
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin');
    const cors = corsHeaders(origin, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return json({ error: '不允許的來源網站' }, 403, {});
    if (req.method !== 'GET') return json({ error: '只接受 GET' }, 405, cors);
    if (!env.SERPAPI_KEY) return json({ error: '轉接程式尚未設定 SERPAPI_KEY' }, 500, cors);

    const u = new URL(req.url);
    const path = u.pathname.replace(/\/+$/, '');

    if (path === '/quota') {
      const r = await fetch(`https://serpapi.com/account.json?api_key=${encodeURIComponent(env.SERPAPI_KEY)}`);
      if (!r.ok) return json({ error: '無法讀取額度' }, 502, cors);
      const a = await r.json();
      return json({ left: a.total_searches_left ?? a.plan_searches_left ?? null, perMonth: a.searches_per_month ?? null, used: a.this_month_usage ?? null }, 200, cors);
    }
    if (!['/search', '/return', '/booking', '/explore'].includes(path)) return json({ error: '找不到這個功能' }, 404, cors);

    const p = path === '/explore' ? exploreParams(u) : baseParams(u);
    if (!p) return json({ error: '查詢參數不正確' }, 400, cors);
    const token = u.searchParams.get('token') || '';
    if (['/return', '/booking'].includes(path) && (!token || token.length > 4000)) return json({ error: '缺少航班代碼' }, 400, cors);
    if (path === '/return') p.departure_token = token;
    if (path === '/booking') p.booking_token = token;

    // 邊緣快取：同樣查詢 30 分鐘內不重複扣 SerpApi 額度
    const cacheKey = new Request(`https://cache.local${path}?${new URLSearchParams(p)}`);
    const cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) { const body = await hit.json(); return json({ ...body, cached: true }, 200, cors); }

    // 多機場（如 NRT,HND）用逗號直接帶入，避免被編碼成 %2C 而查不到
    const serp = q => fetch(`${SERP}?${new URLSearchParams({ ...q, api_key: env.SERPAPI_KEY }).toString().replace(/%2C/gi, ',')}`);
    let r = await serp(p);
    let data;
    try { data = await r.json(); } catch { return json({ error: '即時票價服務暫時無法回應' }, 502, cors); }
    // Google 航班偶爾第一次回傳空結果：重試一次；多機場仍查不到時，改用各城市的主要機場
    const isEmpty = d => d && d.error && /results/i.test(String(d.error));
    if (path !== '/explore' && isEmpty(data)) {
      const tries = [{ ...p, no_cache: 'true' }];
      if (p.arrival_id.includes(',') || p.departure_id.includes(',')) tries.push({ ...p, no_cache: 'true', arrival_id: p.arrival_id.split(',')[0], departure_id: p.departure_id.split(',')[0] });
      for (const q of tries) {
        r = await serp(q);
        try { data = await r.json(); } catch { return json({ error: '即時票價服務暫時無法回應' }, 502, cors); }
        if (!isEmpty(data)) break;
      }
    }
    if (!r.ok || data.error) {
      const msg = String(data.error || '');
      const out = /run out|exceed|limit/i.test(msg) ? '本月免費查詢額度已用完，下個月會自動恢復' : /hasn't returned any results|no results/i.test(msg) ? '這組條件查不到航班' : '即時票價服務暫時無法回應';
      return json({ error: out, detail: msg.slice(0, 200), empty: /results/i.test(msg) }, /results/i.test(msg) ? 200 : 502, cors);
    }
    const body = path === '/booking' ? trimBooking(data) : path === '/explore' ? trimExplore(data) : trimFlights(data);
    body.fetchedAt = new Date().toISOString();
    ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(body), { headers: { 'Cache-Control': `max-age=${CACHE_SECONDS}` } })));
    return json(body, 200, cors);
  },
};
