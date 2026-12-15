// Every 4 hours: check each upcoming location event (from "Ready for sale" on) against the
// Shopify event records that the artmastersclass.ca booking table uses, and raise/resolve alerts.
import { GHL, objKey } from '../../lib/ghl.mjs';
import { env } from '../../lib/env.mjs';
import { DEFAULT_SETTINGS } from '../../lib/schema.mjs';
import { safeJson } from '../../lib/sales.mjs';
import { checkEvent, makeCache } from '../../lib/sitecheck.mjs';

export default async () => {
  const ghl = new GHL({ token: env('GHL_TOKEN'), locationId: env('GHL_LOCATION_ID') });
  const settings = { ...DEFAULT_SETTINGS };
  for (const r of await ghl.allRecords(objKey('hub_settings'))) { const p = r.properties || {}; const v = safeJson(p.value_json, null); if (v != null) settings[p.setting_key] = v; }
  const today = new Date().toISOString().slice(0, 10);
  const events = (await ghl.allRecords(objKey('events'))).map(r => ({ id: r.id, ...(r.properties || {}) }))
    .filter(e => e.archived !== 'true' && !e.parent_id)
    .filter(e => { const ds = safeJson(e.sessions_json, []).map(s => s.date).filter(Boolean).sort(); return (ds.at(-1) || String(e.end_date || e.start_date || '')) >= today; });
  events.sort((a, b) => String(a.last_site_check || '').localeCompare(String(b.last_site_check || ''))); // oldest check first
  ghl._alertCache = new Map((await ghl.allRecords(objKey('alerts'))).map(r => [r.properties?.alert_key, { id: r.id, ...(r.properties || {}) }]));
  const cache = makeCache(); let problems = 0, checked = 0;
  const started = Date.now();
  for (const ev of events) {
    if (Date.now() - started > 22000) break; // scheduled functions get 30 s; the rest are checked next run
    try { const r = await checkEvent(ghl, ev, settings, cache); if (!r.skipped) { checked++; problems += r.problems || 0; } }
    catch (e) { console.error(`[site-check] ${ev.name}: ${e.message}`); }
  }
  console.log(`[site-check] checked ${checked} events, ${problems} problem sessions`);
};

export const config = { schedule: '0 */4 * * *' };
