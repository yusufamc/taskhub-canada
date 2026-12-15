// Alerts: nearby-events (proximity) and website/Shopify listing problems.
import { objKey } from './ghl.mjs';
import { km } from './geo.mjs';
import { safeJson } from './sales.mjs';

const ALERTS = objKey('alerts');
const now = () => new Date().toISOString();
const flat = r => r && ({ id: r.id, ...(r.properties || {}) });

export async function alertsFor(ghl, eventId) {
  const r = await ghl.searchRecords(ALERTS, { query: eventId, pageLimit: 100 });
  return (r.records || []).map(flat).filter(a => a.event_id === eventId || a.other_event_id === eventId);
}
export async function openAlerts(ghl) {
  return (await ghl.allRecords(ALERTS)).map(flat).filter(a => a.status === 'open');
}
async function byKey(ghl, key) {
  if (ghl._alertCache) return ghl._alertCache.get(key);
  const r = await ghl.searchRecords(ALERTS, { query: key, pageLimit: 20 });
  return (r.records || []).map(flat).find(a => a.alert_key === key);
}
// Create or refresh an alert. Cleared / force-closed alerts stay closed unless `reopen` is set.
export async function raise(ghl, a, { reopen = false } = {}) {
  const ex = await byKey(ghl, a.alert_key);
  if (!ex) { const n = flat((await ghl.createRecord(ALERTS, { ...a, status: 'open', attempts: 0, first_seen: now(), last_checked: now() })).record); ghl._alertCache?.set(a.alert_key, n); return n; }
  const closed = ['cleared', 'force_closed'].includes(ex.status) && !reopen;
  await ghl.updateRecord(ALERTS, ex.id, { title: a.title, details: a.details, last_checked: now(), ...(closed ? {} : { status: 'open' }) });
  return { ...ex, ...a };
}
export async function resolveIfExists(ghl, key, by = 'system') {
  const ex = await byKey(ghl, key);
  if (ex && ex.status === 'open') await ghl.updateRecord(ALERTS, ex.id, { status: 'fixed', resolved_by: by, last_checked: now() });
}
export const setStatus = (ghl, id, props) => ghl.updateRecord(ALERTS, id, { ...props, last_checked: now() });

const dates = ev => { const s = safeJson(ev.sessions_json, []).map(x => x.date).filter(Boolean).sort(); return [s[0] || String(ev.start_date || '').slice(0, 10), s.at(-1) || String(ev.end_date || ev.start_date || '').slice(0, 10)]; };
const gapDays = (a, b) => { const [a1, a2] = dates(a), [b1, b2] = dates(b); if (!a1 || !b1) return Infinity;
  if (a2 >= b1 && b2 >= a1) return 0; return Math.abs((new Date(a1 > b2 ? a1 : b1) - new Date(a1 > b2 ? b2 : a2)) / 864e5); };

// Two location events < distance_km apart and < weeks apart → one alert shown on both.
export async function checkProximity(ghl, ev, allEvents, rules) {
  if (!ev.lat || !ev.lng || ev.parent_id) return [];
  const raised = [];
  for (const o of allEvents) {
    if (o.id === ev.id || o.parent_id || !o.lat || !o.lng || o.archived === 'true') continue;
    const d = km({ lat: +ev.lat, lng: +ev.lng }, { lat: +o.lat, lng: +o.lng });
    const gap = gapDays(ev, o);
    const key = `proximity:${[ev.id, o.id].sort().join(':')}`;
    if (d < (rules.distance_km || 50) && gap < (rules.weeks || 8) * 7) {
      raised.push(await raise(ghl, { alert_key: key, event_id: ev.id, other_event_id: o.id, type: 'proximity',
        title: `${ev.name} is ${Math.round(d)} km from ${o.name}`,
        details: `${ev.name} (${dates(ev).join(' → ')}) and ${o.name} (${dates(o).join(' → ')}) are ${Math.round(d)} km apart and ${Math.round(gap / 7 * 10) / 10} weeks apart. The rule is less than ${rules.distance_km || 50} km within ${rules.weeks || 8} weeks — the two events may compete for the same customers. Change a date or venue, or clear this alert if it's intended.` }));
    } else await resolveIfExists(ghl, key);
  }
  return raised;
}
