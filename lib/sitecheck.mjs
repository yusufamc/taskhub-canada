// Website check: every OPEN session in the Task Hub must exist and be live in the Shopify event
// records (metaobjects) that the artmastersclass.ca booking table is built from.
import { shopifyGql } from './shopify.mjs';
import { raise, resolveIfExists } from './alerts.mjs';
import { safeJson, gidList } from './sales.mjs';
import { objKey } from './ghl.mjs';

const MO = `id type handle updatedAt capabilities { publishable { status } } fields { key value }`;
const NOT_LIVE = /^(cancel+ed|hidden|closed|draft|inactive|paused|archived|disabled|off|false)$/i;

export function minutesOf(t) {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i); if (!m) return null;
  let h = Number(m[1]); const ap = (m[3] || '').toUpperCase(); if (ap === 'PM' && h < 12) h += 12; if (ap === 'AM' && h === 12) h = 0;
  return h * 60 + Number(m[2]);
}
const allTimes = s => [...String(s).matchAll(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/gi)].map(m => minutesOf(m[0]));
const text = mo => (mo.fields || []).map(f => `${f.key}=${f.value}`).join(' | ');
// The booking app may store dates as 2027-01-30, 20270130, 30/01/2027, 01/30/2027 or "January 30, 2027"
function hasDate(t, iso) {
  const [y, m, d] = iso.split('-'); const dt = new Date(`${iso}T12:00:00`);
  const long = dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }), short = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const low = t.toLowerCase();
  return [iso, `${y}${m}${d}`, `${d}/${m}/${y}`, `${m}/${d}/${y}`].some(v => t.includes(v)) || ((low.includes(long.toLowerCase()) || low.includes(short.toLowerCase() + ',') || low.includes(short.toLowerCase() + ' ')) && t.includes(y));
}
const fmtT = m => { const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0'); return `${((h + 11) % 12) + 1}:${mm} ${h < 12 ? 'AM' : 'PM'}`; };

function liveState(mo) {
  const pub = mo.capabilities?.publishable?.status;
  if (pub && pub !== 'ACTIVE') return `not published (status ${pub})`;
  const bad = (mo.fields || []).find(f => /status|state|visible|active|enabled|published/i.test(f.key) && NOT_LIVE.test(String(f.value).trim()));
  return bad ? `marked “${bad.value}” in field “${bad.key}”` : null;
}

// Cache of recent metaobjects per type for one run (so 20 events cost a handful of calls).
export function makeCache() { return { byType: {}, byId: {} }; }
async function getMo(cache, gid) {
  if (cache.byId[gid] !== undefined) return cache.byId[gid];
  const d = await shopifyGql(`query($id: ID!) { metaobject(id: $id) { ${MO} } }`, { id: gid }).catch(() => ({}));
  return (cache.byId[gid] = d.metaobject || null);
}
async function recentOfType(cache, type) {
  if (cache.byType[type]) return cache.byType[type];
  const out = []; let after = null;
  for (let i = 0; i < 4; i++) {
    const d = await shopifyGql(`query($type: String!, $after: String) { metaobjects(type: $type, first: 250, after: $after, sortKey: "updated_at", reverse: true) { pageInfo { hasNextPage endCursor } nodes { ${MO} } } }`, { type, after });
    out.push(...d.metaobjects.nodes); if (!d.metaobjects.pageInfo.hasNextPage) break; after = d.metaobjects.pageInfo.endCursor;
  }
  for (const m of out) cache.byId[m.id] = m;
  return (cache.byType[type] = out);
}

export async function checkEvent(ghl, ev, settings, cache) {
  const rules = settings.alert_rules || {};
  const order = (settings.statuses || []).map(s => s.key);
  if (order.indexOf(ev.status) < order.indexOf(rules.check_from_status || 'ready_for_sale')) return { skipped: 'stage' };
  const sessions = safeJson(ev.sessions_json, []);
  const linked = (await Promise.all(gidList(ev.shopify_event_gid).map(g => getMo(cache, g)))).filter(Boolean);
  const type = linked[0]?.type || settings.shopify_event_type;
  const city = String(ev.city || ev.name || '').split(',')[0].trim().toLowerCase();
  const pool = new Map(linked.map(m => [m.id, m]));
  if (type && city) for (const m of await recentOfType(cache, type)) if (text(m).toLowerCase().includes(city) && sessions.some(x => x.date && hasDate(text(m), x.date))) pool.set(m.id, m);
  const mos = [...pool.values()];
  const results = [];
  for (const s of sessions) {
    if (!s.date) continue;
    const want = minutesOf(s.time);
    const key = `website:${ev.id}:${s.date}|${want ?? s.time}`;
    const hit = mos.find(m => hasDate(text(m), s.date) && (want == null || allTimes(text(m)).includes(want)));
    const label = `${new Date(`${s.date}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })} ${want != null ? fmtT(want) : s.time}`;
    const open = s.open !== false;
    if (open && !hit) {
      results.push({ session: label, ok: false });
      await raise(ghl, { alert_key: key, event_id: ev.id, type: 'website', title: `${ev.name}: ${label} is open in the Task Hub but missing on the website`,
        details: `The session ${label} is open in the Task Hub, but no matching Shopify event (the records behind the artmastersclass.ca booking table) was found for ${ev.city || ev.name}.\n\nHow to fix: add this date and time to the ${ev.city || ev.name} event in the booking app (aogen adapter / Shopify), or close the session in the Task Hub if it shouldn't be sold.\n\nChecked ${mos.length} Shopify event record(s) for this city.` });
    } else if (open && liveState(hit)) {
      results.push({ session: label, ok: false });
      await raise(ghl, { alert_key: key, event_id: ev.id, type: 'website', title: `${ev.name}: ${label} exists but isn't live on the website`,
        details: `Shopify event ${hit.handle} for ${label} is ${liveState(hit)}.\n\nHow to fix: publish / re-open this session in the booking app.` });
    } else if (!open && hit && !liveState(hit)) {
      results.push({ session: label, ok: false });
      await raise(ghl, { alert_key: key, event_id: ev.id, type: 'website', title: `${ev.name}: ${label} is closed in the Task Hub but still bookable`,
        details: `The session is switched off in the Task Hub, but Shopify event ${hit.handle} is still live, so customers can book it.\n\nHow to fix: close it in the booking app, or re-open it in the Task Hub.` });
    } else { results.push({ session: label, ok: true }); await resolveIfExists(ghl, key); }
  }
  // product pages linked to this event must load
  for (const h of String(ev.shopify_product_handle || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const key = `website:${ev.id}:page:${h}`;
    const url = `${rules.site_url || 'https://artmastersclass.ca'}/products/${h}`;
    const r = await fetch(url, { method: 'GET', redirect: 'follow' }).catch(() => null);
    if (!r || r.status >= 400) await raise(ghl, { alert_key: key, event_id: ev.id, type: 'website', title: `${ev.name}: product page doesn't open`, details: `${url} returned ${r ? r.status : 'no response'}.\n\nHow to fix: check the product is active and published to the Online Store.` });
    else await resolveIfExists(ghl, key);
  }
  await ghl.updateRecord(objKey('events'), ev.id, { last_site_check: new Date().toISOString() });
  return { type, checked: results.length, problems: results.filter(r => !r.ok).length, results };
}
