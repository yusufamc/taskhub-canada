// Ticket counts: bookings (from Shopify) → per-session and total sold on the Task Hub event.
import { objKey } from './ghl.mjs';

const BOOKINGS = objKey('bookings');
const EVENTS = objKey('events');
const tail = gid => String(gid || '').split('/').pop();

export async function bookingsForGid(ghl, gid) {
  if (!gid) return [];
  const out = [];
  for (let page = 1; page < 50; page++) {
    const r = await ghl.searchRecords(BOOKINGS, { query: tail(gid), page, pageLimit: 100 });
    const recs = r.records || [];
    out.push(...recs.filter(x => x.properties?.event_gid === gid).map(x => ({ id: x.id, ...x.properties })));
    if (recs.length < 100) break;
  }
  return out;
}

// Merge sold counts into the event's sessions (adds sessions Shopify sold that the planner hasn't listed).
export function mergeSales(sessions, bookings, defaultCapacity) {
  const list = (sessions || []).map(s => ({ ...s, sold: 0 }));
  const keyOf = s => `${s.date}|${toMinutes(s.time)}`; // "2:00 PM", "2:00pm" and "14:00" are the same session
  for (const b of bookings) {
    if (b.status === 'cancelled' || !b.date_key) continue;
    const k = `${b.date_key}|${toMinutes(b.time_label)}`;
    let s = list.find(x => keyOf(x) === k);
    if (!s) { s = { date: b.date_key, time: b.time_label || '', capacity: defaultCapacity || null, sold: 0, from_shopify: true }; list.push(s); }
    s.sold += Number(b.qty) || 0;
  }
  list.sort((a, b) => (a.date + toMinutes(a.time)).localeCompare(b.date + toMinutes(b.time)));
  return { sessions: list, total: list.reduce((t, s) => t + s.sold, 0) };
}

function toMinutes(t) {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return '9999';
  let h = Number(m[1]) % 12; if ((m[3] || '').toUpperCase() === 'PM') h += 12; if (!m[3]) h = Number(m[1]);
  return String(h * 60 + Number(m[2])).padStart(4, '0');
}

export const gidList = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);

export async function bookingsForGids(ghl, gids) {
  const out = [];
  for (const g of gidList(gids)) out.push(...await bookingsForGid(ghl, g));
  return out;
}

export async function refreshEventSales(ghl, eventRecord) {
  const p = eventRecord.properties || eventRecord;
  const id = eventRecord.id;
  const bookings = await bookingsForGids(ghl, p.shopify_event_gid);
  const sessions = safeJson(p.sessions_json, []);
  const merged = mergeSales(sessions, bookings, Number(p.capacity) || null);
  const props = { sessions_json: JSON.stringify(merged.sessions), tickets_sold: merged.total };
  if (id) await ghl.updateRecord(EVENTS, id, props);
  return { ...props, bookings };
}

// After bookings change (webhook), refresh the location events they belong to: linked by Shopify id,
// or a session in the same city & dates that isn't linked yet (it gets linked automatically).
export async function refreshByGids(ghl, gids, newBookings = []) {
  const evs = (await ghl.allRecords(EVENTS)).map(r => ({ id: r.id, ...(r.properties || {}) })).filter(e => e.archived !== 'true');
  const locs = evs.filter(e => !e.parent_id);
  const settingsRows = await ghl.allRecords(objKey('hub_settings'));
  const wt = settingsRows.map(r => r.properties || {}).find(p => p.setting_key === 'workshop_types');
  const settings = { workshop_types: safeJson(wt?.value_json, [{ key: 'mosaic', label: 'Mosaic', match: 'mosaic' }, { key: 'ceramic', label: 'Ceramic', match: 'ceramic' }]) };
  const linked = new Set(locs.flatMap(e => gidList(e.shopify_event_gid)));
  const touched = new Set();
  for (const gid of new Set(gids.filter(Boolean))) {
    let hits = locs.filter(e => gidList(e.shopify_event_gid).includes(gid));
    if (!hits.length && !linked.has(gid)) {
      const b = newBookings.find(x => x.event_gid === gid);
      const m = b && locs.find(e => bookingMatchesEvent(b, e));
      if (m) { m.shopify_event_gid = [...gidList(m.shopify_event_gid), gid].join(','); linked.add(gid); hits = [m]; }
    }
    hits.forEach(h => touched.add(h));
  }
  for (const loc of touched) await refreshLocation(ghl, loc, evs.filter(e => e.parent_id === loc.id), settings);
  return touched.size;
}

export function safeJson(s, fallback) { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } }

// ---- locations & workshops ----
// City as written in the Shopify product title: "Mosaic Lamp Workshop in Peterborough, ON" → "peterborough, on"
export const cityOf = title => (String(title || '').match(/\s(?:in|à)\s+([^,]+,\s*[A-Z]{2})\s*$/i)?.[1] || '').toLowerCase().replace(/\s+/g, ' ').trim();
const evCity = ev => `${String(ev.city || ev.name || '').split(',')[0].trim()}, ${ev.province || String(ev.name || '').split(',')[1] || ''}`.toLowerCase().replace(/\s+/g, ' ').trim();
const range = ev => { const ds = safeJson(ev.sessions_json, []).map(x => x.date).filter(Boolean).sort(); return [ds[0] || String(ev.start_date || '').slice(0, 10), ds.at(-1) || String(ev.end_date || ev.start_date || '').slice(0, 10)]; };
export function bookingMatchesEvent(b, ev) {
  const c = cityOf(b.product_title); if (!c || !b.date_key) return false;
  const [a, z] = range(ev); if (!a) return false;
  const pad = d => new Date(new Date(`${d}T12:00:00`).getTime()).toISOString().slice(0, 10);
  return c.split(',')[0] === evCity(ev).split(',')[0] && b.date_key >= pad(a) && b.date_key <= pad(z || a);
}

// Refresh a location event and its workshop pages. `allBookings` (optional) lets us discover Shopify
// sessions in the same city & dates that aren't linked yet (e.g. a 2 PM slot added later).
export async function refreshLocation(ghl, parent, children, settings, allBookings = null) {
  const EVENTS = objKey('events');
  let gids = gidList(parent.shopify_event_gid);
  if (allBookings) for (const b of allBookings) if (b.event_gid && !gids.includes(b.event_gid) && bookingMatchesEvent(b, parent)) gids.push(b.event_gid);
  const bookings = allBookings ? allBookings.filter(b => gids.includes(b.event_gid)) : await bookingsForGids(ghl, gids.join(','));
  const base = safeJson(parent.sessions_json, []);
  const merged = mergeSales(base, bookings, Number(parent.capacity) || null);
  const keep = (s) => ({ ...s, open: base.find(x => x.date === s.date && x.time === s.time)?.open ?? s.open });
  const props = { sessions_json: JSON.stringify(merged.sessions.map(keep)), tickets_sold: merged.total, shopify_event_gid: gids.join(',') };
  await ghl.updateRecord(EVENTS, parent.id, props);
  const types = settings.workshop_types || [];
  for (const c of children) {
    const t = types.find(x => x.key === c.workshop_type);
    const mine = bookings.filter(b => t && String(b.product_title || '').toLowerCase().includes(String(t.match || t.key).toLowerCase()));
    const m = mergeSales(merged.sessions.map(s => ({ date: s.date, time: s.time, capacity: s.capacity, open: s.open })), mine, Number(parent.capacity) || null);
    await ghl.updateRecord(EVENTS, c.id, { sessions_json: JSON.stringify(m.sessions), tickets_sold: m.total });
  }
  return { ...parent, ...props, bookings };
}
