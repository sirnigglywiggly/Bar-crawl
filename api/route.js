// Birthday Quest · the route, edited live by the host and stored in Redis (bq:route).
// Served only to the host (PARTY_ADMIN_KEY), or to everyone once the host taps REVEAL,
// or automatically at quest start (Sat Nov 28 2026, 7:00 PM New York).
const UNLOCK_AT = Date.UTC(2026, 10, 29, 0, 0); // = Nov 28 19:00 in New York (EST, UTC-5)
const REVEAL_KEY = 'bq:reveal';
const ROUTE_KEY = 'bq:route';
const MAX_STOPS = 10;
const COLORS = ['#ff4fa3', '#18d6c0', '#7bd34a', '#8a6bff', '#ffb02e', '#4fc3ff', '#e23b4e', '#3ddc84', '#ff7a1a', '#ffe14d'];

function storeConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}
async function redis(cmd) {
  const cfg = storeConfig(); if (!cfg) return null;
  const r = await fetch(cfg.url, { method: 'POST', headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json(); if (j.error) throw new Error(j.error); return j.result;
}
const clean = (v, n) => String(v || '').replace(/[^\p{L}\p{N} &'.,!?#/:()+@-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, n);

async function loadStops() {
  try { const raw = await redis(['GET', ROUTE_KEY]); const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function decorate(stops) { // colours, boss = last stop, "next" hints, mayor lines
  return stops.map((s, i) => ({
    n: s.n, a: s.a, t: s.t, note: s.note || '', col: COLORS[i % COLORS.length], boss: i === stops.length - 1 && stops.length > 1,
    leg: i < stops.length - 1 ? 'NEXT: ' + stops[i + 1].n : 'GAME CLEAR. GET HOME SAFE!',
    say: s.say || (i === 0 ? 'WELCOME TO MY CITY! FIRST ROUND AT ' + s.n + '.' : i === stops.length - 1 ? 'THE FINAL STAGE: ' + s.n + '! DANCE ALL NIGHT!' : s.n + '! FOLLOW ME, CREW!'),
  }));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  const adminKey = process.env.PARTY_ADMIN_KEY;

  if (req.method === 'POST') { // host only: reveal/hide, add/remove/move/clear bars
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    if (!adminKey || body.admin !== adminKey) return res.status(403).json({ error: 'host-only' });
    try {
      if (typeof body.reveal === 'boolean') { await redis(body.reveal ? ['SET', REVEAL_KEY, '1'] : ['DEL', REVEAL_KEY]); return res.status(200).json({ revealed: body.reveal }); }
      let stops = await loadStops();
      const i = body.index | 0;
      if (body.action === 'add') {
        if (stops.length >= MAX_STOPS) return res.status(409).json({ error: 'too-many-bars' });
        const s = body.stop || {}, st = { n: clean(s.n, 24).toUpperCase(), a: clean(s.a, 40), t: clean(s.t, 10).toUpperCase(), note: clean(s.note, 120), say: clean(s.say, 60).toUpperCase() };
        if (!st.n) return res.status(400).json({ error: 'name-needed' });
        stops.push(st);
      } else if (body.action === 'remove') { if (i >= 0 && i < stops.length) stops.splice(i, 1); }
      else if (body.action === 'move') { const j = i + (body.dir < 0 ? -1 : 1); if (i >= 0 && j >= 0 && i < stops.length && j < stops.length) [stops[i], stops[j]] = [stops[j], stops[i]]; }
      else if (body.action === 'clear') { stops = []; }
      else return res.status(400).json({ error: 'bad-action' });
      await redis(['SET', ROUTE_KEY, JSON.stringify(stops)]);
      return res.status(200).json({ ok: true, stops: decorate(stops) });
    } catch (e) { return res.status(500).json({ error: 'server-error' }); }
  }

  const host = !!adminKey && typeof q.host === 'string' && q.host === adminKey;
  let revealed = false; try { revealed = (await redis(['GET', REVEAL_KEY])) === '1'; } catch (e) {}
  const open = revealed || Date.now() >= UNLOCK_AT;
  if (!host && !open) return res.status(403).json({ error: q.host ? 'wrong-host-key' : 'locked', unlocksAt: UNLOCK_AT });
  const stops = decorate(await loadStops());
  return res.status(200).json({ host, open, revealed, unlocksAt: UNLOCK_AT, stops, guide: stops.map((s) => s.say) });
};
