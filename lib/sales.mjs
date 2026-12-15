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
  const keyOf = s => `${s.date}|${String(s.time || '').trim().toUpperCase()}`;
  for (const b of bookings) {
    if (b.status === 'cancelled' || !b.date_key) continue;
    const k = `${b.date_key}|${String(b.time_label || '').trim().toUpperCase()}`;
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

// After bookings change, refresh every Task Hub event linked to those Shopify events.
export async function refreshByGids(ghl, gids) {
  for (const gid of new Set(gids.filter(Boolean))) {
    const r = await ghl.searchRecords(EVENTS, { query: tail(gid), pageLimit: 20 });
    for (const ev of (r.records || []).filter(e => gidList(e.properties?.shopify_event_gid).includes(gid))) {
      await refreshEventSales(ghl, ev);
    }
  }
}

export function safeJson(s, fallback) { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } }
