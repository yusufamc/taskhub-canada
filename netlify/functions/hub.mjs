// Task Hub API. Every call needs a signed-in user (GHL session or Netlify team login).
import { GHL, objKey } from '../../lib/ghl.mjs';
import { env } from '../../lib/env.mjs';
import { currentUser, decryptGhlUser, signSession, access, canSeeEvent } from '../../lib/auth.mjs';
import { mergeSales, safeJson, gidList, cityOf, refreshLocation } from '../../lib/sales.mjs';
import { shopifyGql } from '../../lib/shopify.mjs';
import { DEFAULT_SETTINGS } from '../../lib/schema.mjs';
import { geocode } from '../../lib/geo.mjs';
import { alertsFor, openAlerts, checkProximity, setStatus } from '../../lib/alerts.mjs';
import { checkEvent, makeCache } from '../../lib/sitecheck.mjs';
import { driveConfigured, ensurePath, listFolder, uploadSession, trashFile, ALLOWED } from '../../lib/drive.mjs';

const O = { events: objKey('events'), subtasks: objKey('subtasks'), activity: objKey('activity'), venues: objKey('venues'), locations: objKey('recommended_locations'), settings: objKey('hub_settings'), bookings: objKey('bookings'), alerts: objKey('alerts') };
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (msg, status = 400) => json({ error: msg }, status);
const flat = r => r && ({ id: r.id, ...(r.properties || {}), _updated: r.updatedAt });
const now = () => new Date().toISOString();
const TIME_RE = /^(1[0-2]|0?[1-9]):[0-5]\d\s?(AM|PM)$/i;
const clean = o => { Object.keys(o).forEach(k => (o[k] === undefined || o[k] === '' || o[k] === null) && delete o[k]); return o; };

// ---------- settings ----------
async function loadSettings(ghl) {
  const rows = await ghl.allRecords(O.settings);
  const s = {}; const ids = {};
  for (const r of rows) { const p = r.properties || {}; s[p.setting_key] = safeJson(p.value_json, null); ids[p.setting_key] = r.id; }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) if (s[k] == null) s[k] = v; // new defaults before setup has run
  if ((s.readiness || []).some(r => r.key === 'global')) { s.readiness = s.readiness.filter(r => r.key !== 'global'); s._migrate = true; }
  return { s, ids };
}
async function saveSetting(ghl, ids, key, value, userId) {
  const props = { setting_key: key, value_json: JSON.stringify(value), changed_by: userId, updated_at: now() };
  if (ids[key]) await ghl.updateRecord(O.settings, ids[key], props);
  else { const r = await ghl.createRecord(O.settings, props); ids[key] = (r.record || r).id; }
}

async function logActivity(ghl, { event_id, type, user, summary, body = '', mentions = [] }) {
  await ghl.createRecord(O.activity, { summary: summary.slice(0, 250), event_id, type, author_user_id: user.id, author_name: user.name, body, mentions: [...new Set(mentions)].filter(Boolean).join(','), created_at: now(), read_by: '' });
}
async function listUsers(ghl, me, settings) {
  try {
    const r = await ghl.req('GET', '/users/', { query: { locationId: ghl.locationId } });
    return (r.users || []).map(u => ({ id: u.id, name: u.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email, email: u.email }));
  } catch {
    const known = Object.entries(settings.permissions?.users || {}).map(([id, p]) => ({ id, name: p.name || id, email: p.email || '' }));
    if (!known.some(u => u.id === me.id)) known.push({ id: me.id, name: me.name, email: me.email });
    return known;
  }
}
function checkRequired(settings, merged) {
  const order = (settings.statuses || []).map(s => s.key); const at = order.indexOf(merged.status);
  return (settings.required_from || []).filter(r => { const from = order.indexOf(r.status); const v = merged[r.field]; const empty = v == null || v === '' || (typeof v === 'object' && !Number(v.value)); return from >= 0 && at >= from && empty; })
    .map(r => `${r.field.replace(/_/g, ' ')} is required from "${settings.statuses.find(s => s.key === r.status)?.label}" on`);
}
function validate(props) {
  const errs = [];
  for (const s of safeJson(props.sessions_json, [])) if (s.time && !s.sold && !TIME_RE.test(String(s.time).trim())) errs.push(`Session time "${s.time}" should look like 10:00 AM`);
  if (props.start_date && props.end_date && String(props.end_date) < String(props.start_date)) errs.push('End date is before start date');
  if (props.capacity != null && props.capacity !== '' && !/^\d+$/.test(String(props.capacity))) errs.push('Capacity should be a whole number, e.g. 40');
  return errs;
}
async function nextEventCode(ghl, ids, user) {
  // read the counter record directly: GHL search can lag a few seconds, which gave two new events the same code
  const rec = ids.id_counter ? (await ghl.getRecord(O.settings, ids.id_counter)).record : null;
  const c = safeJson(rec?.properties?.value_json, null) || (await loadSettings(ghl)).s.id_counter || { next: 1, prefix: 'CAN' };
  await saveSetting(ghl, ids, 'id_counter', { ...c, next: c.next + 1 }, user.id);
  return `${c.prefix}-${String(c.next).padStart(4, '0')}`;
}
async function venueContact(ghl, v) {
  if (!v.contact_email && !v.contact_phone) return null;
  const [firstName, ...rest] = (v.contact_name || '').split(' ');
  const r = await ghl.upsertContact({ email: v.contact_email || undefined, phone: v.contact_phone || undefined, firstName: firstName || undefined, lastName: rest.join(' ') || undefined, companyName: v.name || undefined, tags: ['venue contact'] });
  return r.contact?.id || r.id || null;
}
const allEvents = async ghl => (await ghl.allRecords(O.events)).map(flat).filter(e => e.archived !== 'true');
const childrenOf = (evs, id) => evs.filter(e => e.parent_id === id);
async function refreshSales(ghl, ev, settings, discover = false, fresh = []) {
  const evs = await allEvents(ghl); for (const f of fresh) if (!evs.some(e => e.id === f.id)) evs.push(f); // new records can lag in GHL search
  const parent = ev.parent_id ? evs.find(e => e.id === ev.parent_id) : { ...(evs.find(e => e.id === ev.id) || {}), ...ev };
  // sessions already linked to a different location are never pulled in
  const elsewhere = new Set(evs.filter(e => e.id !== parent.id && !e.parent_id).flatMap(e => gidList(e.shopify_event_gid)));
  const all = discover ? (await ghl.allRecords(O.bookings)).map(r => r.properties || {}).filter(b => !elsewhere.has(b.event_gid)) : null;
  return refreshLocation(ghl, parent, childrenOf(evs, parent.id), settings, all);
}
async function geoAndProximity(ghl, ev, settings) {
  const p = await geocode(ev);
  if (p) { await ghl.updateRecord(O.events, ev.id, { lat: String(p.lat), lng: String(p.lng) }); Object.assign(ev, { lat: p.lat, lng: p.lng }); }
  return checkProximity(ghl, ev, await allEvents(ghl), settings.alert_rules || {});
}

// ---------- Shopify pop-ups (grouped by city in the product name + dates ≤ 3 days apart) ----------
export async function shopifyEvents(ghl, settings = {}) {
  const exclude = (settings.import_exclude || []).map(x => x.toLowerCase()).filter(Boolean);
  const slots = new Map();
  for (const r of await ghl.allRecords(O.bookings)) {
    const b = r.properties || {};
    if (!b.event_gid || exclude.some(x => String(b.venue_address || '').toLowerCase().includes(x))) continue;
    const e = slots.get(b.event_gid) || { gid: b.event_gid, products: new Set(), handles: new Set(), venue_address: '', city: '', bookings: [] };
    e.products.add(b.product_title); if (b.product_handle) e.handles.add(b.product_handle); if (!e.venue_address && b.venue_address) e.venue_address = b.venue_address;
    if (!e.city) e.city = cityOf(b.product_title); e.bookings.push(b); slots.set(b.event_gid, e);
  }
  const bySite = {};
  for (const e of slots.values()) {
    const ds = e.bookings.map(b => b.date_key).filter(Boolean).sort(); e.first = ds[0] || ''; e.last = ds.at(-1) || '';
    (bySite[e.city || e.venue_address.toLowerCase() || e.gid] ||= []).push(e);
  }
  const popups = [];
  for (const list of Object.values(bySite)) {
    list.sort((a, b) => a.first.localeCompare(b.first)); let cur = null;
    for (const e of list) {
      const gap = cur && e.first && cur.last ? (new Date(e.first) - new Date(cur.last)) / 864e5 : (cur ? 0 : Infinity);
      if (!cur || gap > 3) { cur = { slots: [], first: e.first, last: e.last }; popups.push(cur); }
      cur.slots.push(e); if (e.last > cur.last) cur.last = e.last; if (!cur.first) cur.first = e.first;
    }
  }
  return popups.map(p => {
    const bookings = p.slots.flatMap(s => s.bookings); const { sessions, total } = mergeSales([], bookings, null);
    return { id: p.slots[0].gid, gids: p.slots.map(s => s.gid), city: p.slots[0].city, products: [...new Set(p.slots.flatMap(s => [...s.products]))], handles: [...new Set(p.slots.flatMap(s => [...s.handles]))], venue_address: p.slots.find(s => s.venue_address)?.venue_address || '', sessions, sold: total, first: p.first, last: p.last };
  }).sort((a, b) => String(a.first || '9').localeCompare(String(b.first || '9')));
}
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUNE', 'JULY', 'AUG', 'SEPT', 'OCT', 'NOV', 'DEC'];
function parseVenue(addr = '', city = '') {
  const parts = addr.split(',').map(s => s.trim()).filter(Boolean);
  const pc = addr.match(/[A-Z]\d[A-Z]\s?\d[A-Z]\d/i)?.[0]?.toUpperCase().replace(/^(...)\s?(...)$/, '$1 $2') || '';
  const [c, prov] = city ? city.split(',').map(s => s.trim()) : [];
  const p2 = (prov || addr.match(/\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/)?.[1] || '').toUpperCase();
  const title = s => s.replace(/\b\w/g, x => x.toUpperCase());
  return { venue_name: parts[0] || '', city: c ? title(c) : '', province: p2, postal_code: pc };
}
async function metaobjectFields(gid) {
  try { const d = await shopifyGql(`query($id: ID!) { metaobject(id: $id) { type fields { key value } } }`, { id: gid }); return { type: d.metaobject?.type, f: Object.fromEntries((d.metaobject?.fields || []).map(x => [x.key, x.value])) }; } catch { return { f: {} }; }
}
const matches = (title, t) => String(title || '').toLowerCase().includes(String(t.match || t.key).toLowerCase());

// ---------- router ----------
export default async (req, context) => {
  const url = new URL(req.url);
  const [res, id, sub] = url.pathname.replace(/^\/api\/hub\/?/, '').split('/').filter(Boolean);
  const ghl = new GHL({ token: env('GHL_TOKEN'), locationId: env('GHL_LOCATION_ID') });
  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await req.json().catch(() => ({})) : {};
  try {
    if (res === 'session' && req.method === 'POST') { const user = decryptGhlUser(body.encryptedData); return json({ token: signSession(user), user }); }
    const user = currentUser(req, context);
    if (!user) return fail('Please open the Task Hub from GHL', 401);
    const { s: settings, ids: settingIds } = await loadSettings(ghl);
    const acc = access(user, settings);
    if (!acc) return fail('You do not have access to the Task Hub yet. Ask an admin to add you in Settings → Permissions.', 403);
    const mustEdit = () => { if (!acc.canEdit) throw Object.assign(new Error('You have view-only access'), { status: 403 }); };
    const mustAdmin = () => { if (!acc.admin) throw Object.assign(new Error('Admins only'), { status: 403 }); };
    const getEv = async eid => flat((await ghl.getRecord(O.events, eid)).record);

    if (res === 'bootstrap') {
      if (settings._migrate && acc.admin) await saveSetting(ghl, settingIds, 'readiness', settings.readiness, user.id);
      delete settings._migrate;
      return json({ user, access: acc, settings, users: await listUsers(ghl, user, settings), drive: driveConfigured(), alerts: await openAlerts(ghl).catch(() => []) });
    }
    if (res === 'settings' && req.method === 'PUT') {
      mustAdmin();
      if (!(id in DEFAULT_SETTINGS) && !['permissions', 'hierarchy', 'shopify_event_type'].includes(id)) return fail('unknown setting');
      await saveSetting(ghl, settingIds, id, body.value, user.id); return json({ ok: true });
    }

    // ----- events -----
    if (res === 'events') {
      if (req.method === 'GET' && !id) return json((await allEvents(ghl)).filter(e => canSeeEvent(acc, e)));
      if (req.method === 'GET' && sub === 'bookings') {
        const ev = await getEv(id); const parent = ev.parent_id ? await getEv(ev.parent_id) : ev;
        const gids = gidList(parent.shopify_event_gid);
        const all = (await ghl.allRecords(O.bookings)).map(r => r.properties || {}).filter(b => gids.includes(b.event_gid));
        const t = (settings.workshop_types || []).find(x => x.key === ev.workshop_type);
        return json(ev.parent_id && t ? all.filter(b => matches(b.product_title, t)) : all);
      }
      if (req.method === 'POST' && sub === 'refresh-sales') {
        await refreshSales(ghl, await getEv(id), settings, true);
        return json(await getEv(id));
      }
      if (req.method === 'POST' && sub === 'check') {
        const ev = await getEv(id); const loc = ev.parent_id ? await getEv(ev.parent_id) : ev;
        const r = await checkEvent(ghl, loc, { ...settings, alert_rules: { ...settings.alert_rules, check_from_status: settings.statuses?.[0]?.key } }, makeCache());
        if (r.type && !settings.shopify_event_type) await saveSetting(ghl, settingIds, 'shopify_event_type', r.type, user.id);
        return json({ ...r, alerts: await alertsFor(ghl, loc.id) });
      }
      if (req.method === 'POST' && sub === 'workshops') {
        mustEdit();
        const parent = await getEv(id);
        if (parent.parent_id) return fail('Add workshops to the location, not to another workshop');
        const t = (settings.workshop_types || []).find(x => x.key === body.type); if (!t) return fail('Unknown workshop type');
        if (childrenOf(await allEvents(ghl), id).some(c => c.workshop_type === t.key)) return fail(`${t.label} already exists for this location`);
        const c = flat((await ghl.createRecord(O.events, clean({ name: `${t.label} — ${parent.name}`, parent_id: id, workshop_type: t.key, event_code: await nextEventCode(ghl, settingIds, user), project_id: parent.project_id, folder_id: parent.folder_id, list_id: parent.list_id, team_id: parent.team_id, status: parent.status, sessions_json: parent.sessions_json || '[]', capacity: parent.capacity, city: parent.city, province: parent.province, start_date: parent.start_date, end_date: parent.end_date, archived: 'false', listing_status: 'Not yet' }))).record);
        await logActivity(ghl, { event_id: id, type: 'created', user, summary: `${user.name} added ${t.label} to ${parent.name}` });
        await refreshSales(ghl, parent, settings, false, [c]);
        return json(await getEv(c.id));
      }
      if (req.method === 'POST' && !id) {
        mustEdit();
        const props = clean({ ...body, project_id: body.project_id || settings.hierarchy?.projects?.[0]?.id, team_id: body.team_id || settings.teams?.[0]?.id, status: body.status || settings.statuses?.[0]?.key, event_code: await nextEventCode(ghl, settingIds, user), archived: 'false' });
        const problems = [...validate(props), ...checkRequired(settings, props)];
        if (problems.length) return fail(problems.join('; '));
        const ev = flat((await ghl.createRecord(O.events, props)).record);
        await logActivity(ghl, { event_id: ev.id, type: 'created', user, summary: `${user.name} created ${props.name}`, mentions: String(props.assignees || '').split(',') });
        if (!props.parent_id && (props.venue_address || props.city)) await geoAndProximity(ghl, { ...props, id: ev.id }, settings).catch(() => {});
        if (props.shopify_event_gid) await refreshSales(ghl, { ...props, id: ev.id }, settings, false, [{ ...props, id: ev.id }]).catch(() => {});
        return json(await getEv(ev.id));
      }
      if (req.method === 'PUT' && id) {
        mustEdit();
        const before = await getEv(id);
        if (!canSeeEvent(acc, before)) return fail('Not allowed', 403);
        const merged = { ...before, ...body };
        const order = (settings.statuses || []).map(x => x.key);
        const forward = body.status && body.status !== before.status && order.indexOf(body.status) > order.indexOf(before.status);
        const problems = [...validate(body), ...(forward ? checkRequired(settings, merged).map(p => `Can't move to this stage yet: ${p}`) : [])];
        if (problems.length) return fail(problems.join('; '));
        const { id: _i, _updated, event_code, ...props } = body;
        await ghl.updateRecord(O.events, id, props);
        const kids = before.parent_id ? [] : childrenOf(await allEvents(ghl), id);
        if (body.status && body.status !== before.status) {
          const label = k => settings.statuses?.find(s => s.key === k)?.label || k;
          await logActivity(ghl, { event_id: id, type: 'status', user, summary: `${user.name} moved ${merged.name} from ${label(before.status)} to ${label(body.status)}`, mentions: String(merged.assignees || '').split(',').filter(a => a !== user.id) });
        }
        // workshop pages share the location's dates, sessions, capacity, stage and place
        const shared = Object.fromEntries(['status', 'start_date', 'end_date', 'capacity', 'city', 'province', 'project_id', 'folder_id', 'list_id'].filter(k => k in body).map(k => [k, body[k]]));
        if (Object.keys(shared).length) for (const c of kids) await ghl.updateRecord(O.events, c.id, shared);
        if (body.assignees !== undefined && body.assignees !== before.assignees) {
          const added = String(body.assignees).split(',').filter(a => a && !String(before.assignees || '').split(',').includes(a));
          if (added.length) await logActivity(ghl, { event_id: id, type: 'assigned', user, summary: `${user.name} assigned you to ${merged.name}`, mentions: added });
        }
        if (!before.parent_id) {
          const where = ['venue_address', 'city', 'province', 'postal_code'].some(k => k in body && body[k] !== before[k]);
          const when = ['sessions_json', 'start_date', 'end_date'].some(k => k in body && body[k] !== before[k]);
          if (where || (when && before.lat) || (!before.lat && (merged.venue_address || merged.city))) await geoAndProximity(ghl, { ...merged, id }, settings).catch(() => {});
          if ('sessions_json' in body || 'shopify_event_gid' in body || 'capacity' in body) await refreshSales(ghl, { ...merged, id }, settings).catch(() => {});
        }
        return json(await getEv(id));
      }
      if (req.method === 'DELETE' && id) {
        mustEdit();
        const ev = await getEv(id);
        if (!canSeeEvent(acc, ev)) return fail('Not allowed', 403);
        const ids = [id, ...childrenOf(await allEvents(ghl), id).map(c => c.id)];
        for (const eid of ids) {
          await ghl.deleteRecord(O.events, eid);
          const subs = await ghl.searchRecords(O.subtasks, { query: eid, pageLimit: 100 });
          for (const t of (subs.records || []).filter(t => t.properties?.event_id === eid)) await ghl.deleteRecord(O.subtasks, t.id);
          for (const a of await alertsFor(ghl, eid).catch(() => [])) await ghl.deleteRecord(O.alerts, a.id);
        }
        return json({ ok: true, deleted: ids.length });
      }
    }

    // ----- alerts -----
    if (res === 'alerts') {
      if (req.method === 'GET') return json(url.searchParams.get('event_id') ? await alertsFor(ghl, url.searchParams.get('event_id')) : await openAlerts(ghl));
      const a = flat((await ghl.getRecord(O.alerts, id)).record);
      if (sub === 'clear') {
        mustEdit();
        if (a.type === 'website') return fail('Website alerts are cleared by “Mark fixed”, which re-checks the website.');
        await setStatus(ghl, id, { status: 'cleared', resolved_by: user.name });
        await logActivity(ghl, { event_id: a.event_id, type: 'alert', user, summary: `${user.name} cleared alert: ${a.title}` });
        return json({ ok: true, status: 'cleared' });
      }
      if (sub === 'fix') {
        mustEdit();
        if (a.type === 'proximity') {
          const ev = await getEv(a.event_id); await checkProximity(ghl, ev, await allEvents(ghl), settings.alert_rules || {});
        } else {
          await checkEvent(ghl, await getEv(a.event_id), { ...settings, alert_rules: { ...settings.alert_rules, check_from_status: settings.statuses?.[0]?.key } }, makeCache());
        }
        const after = flat((await ghl.getRecord(O.alerts, id)).record);
        if (after.status === 'open') {
          const attempts = (Number(a.attempts) || 0) + 1; await setStatus(ghl, id, { attempts });
          return json({ ok: false, status: 'open', attempts, message: a.type === 'proximity' ? 'Re-checked: the two events are still too close. Change a date or venue, or clear the alert if it’s intended.' : 'Re-checked the website: the problem is still there.' });
        }
        await logActivity(ghl, { event_id: a.event_id, type: 'alert', user, summary: `${user.name} fixed alert: ${a.title}` });
        return json({ ok: true, status: after.status });
      }
      if (sub === 'force') {
        mustEdit();
        if (!(Number(a.attempts) >= 1) && !acc.admin) return fail('Try “Mark fixed” first.');
        await setStatus(ghl, id, { status: 'force_closed', resolved_by: `${user.name} (force)` });
        await logActivity(ghl, { event_id: a.event_id, type: 'alert', user, summary: `${user.name} force-closed alert: ${a.title}`, body: body.reason || '' });
        return json({ ok: true, status: 'force_closed' });
      }
    }

    // ----- files & creatives (Google Drive) -----
    if (res === 'files' || res === 'creatives') {
      if (!driveConfigured()) return fail('Google Drive isn’t connected yet. An admin needs to add the Google service account in Netlify (see Settings → Google Drive).', 412);
      if (req.method === 'DELETE' && id) { mustEdit(); await trashFile(id); return json({ ok: true }); }
      let folderId;
      if (res === 'creatives') folderId = await ensurePath(['Creatives']);
      else {
        const eid = url.searchParams.get('event_id') || body.event_id; let ev = await getEv(eid);
        if (ev.parent_id) ev = await getEv(ev.parent_id);
        folderId = ev.drive_folder_id;
        if (!folderId) {
          const p = (settings.hierarchy?.projects || []).find(x => x.id === ev.project_id);
          const f = p?.folders?.find(x => x.id === ev.folder_id); const l = p?.folders?.flatMap(x => x.lists || []).find(x => x.id === ev.list_id);
          folderId = await ensurePath([p?.name || 'Events', l?.name || f?.name, ev.name].filter(Boolean));
          await ghl.updateRecord(O.events, ev.id, { drive_folder_id: folderId });
        }
      }
      if (req.method === 'GET') return json({ folderId, url: `https://drive.google.com/drive/folders/${folderId}`, files: await listFolder(folderId) });
      if (req.method === 'POST' && id === 'upload-url') {
        mustEdit();
        if (!ALLOWED.test(body.name || '')) return fail('That file type isn’t allowed. Use PDF, Word, Excel, PowerPoint, CSV, images (JPG, PNG, GIF, WEBP, HEIC, SVG), MP4/MOV, ZIP or TXT.');
        return json({ uploadUrl: await uploadSession(folderId, body.name, body.mimeType || 'application/octet-stream', req.headers.get('origin') || url.origin) });
      }
    }

    // ----- subtasks -----
    if (res === 'subtasks') {
      if (req.method === 'GET') { const eid = url.searchParams.get('event_id'); const r = await ghl.searchRecords(O.subtasks, { query: eid, pageLimit: 100 }); return json((r.records || []).map(flat).filter(t => t.event_id === eid).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))); }
      mustEdit();
      if (req.method === 'POST') return json(flat((await ghl.createRecord(O.subtasks, { done: 'false', ...body })).record));
      if (req.method === 'PUT') { await ghl.updateRecord(O.subtasks, id, body); return json({ ok: true }); }
      if (req.method === 'DELETE') { await ghl.deleteRecord(O.subtasks, id); return json({ ok: true }); }
    }
    // ----- activity / inbox -----
    if (res === 'activity') {
      if (req.method === 'GET') { const eid = url.searchParams.get('event_id'); const r = await ghl.searchRecords(O.activity, { query: eid, pageLimit: 100 }); return json((r.records || []).map(flat).filter(a => a.event_id === eid).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))); }
      if (req.method === 'POST') { const ev = await getEv(body.event_id); await logActivity(ghl, { event_id: body.event_id, type: 'comment', user, summary: `${user.name} on ${ev.name}: ${String(body.body).slice(0, 120)}`, body: body.body, mentions: body.mentions || [] }); return json({ ok: true }); }
    }
    if (res === 'inbox') {
      if (req.method === 'GET') { const r = await ghl.searchRecords(O.activity, { query: user.id, pageLimit: 100 }); return json((r.records || []).map(flat).filter(a => String(a.mentions || '').split(',').includes(user.id)).map(a => ({ ...a, unread: !String(a.read_by || '').split(',').includes(user.id) })).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))); }
      if (req.method === 'POST') { for (const aid of body.ids || []) { const a = flat((await ghl.getRecord(O.activity, aid)).record); const read = new Set(String(a.read_by || '').split(',').filter(Boolean)); read.add(user.id); await ghl.updateRecord(O.activity, aid, { read_by: [...read].join(',') }); } return json({ ok: true }); }
    }
    // ----- venues & recommended locations -----
    if (res === 'venues' || res === 'locations') {
      const key = O[res];
      if (req.method === 'GET') return json((await ghl.allRecords(key)).map(flat));
      mustEdit();
      const props = { ...body }; delete props.id; delete props._updated;
      if (res === 'venues') { const cid = await venueContact(ghl, props).catch(() => null); if (cid) props.ghl_contact_id = cid; }
      if (req.method === 'POST') return json(flat((await ghl.createRecord(key, props)).record));
      if (req.method === 'PUT') { await ghl.updateRecord(key, id, props); return json(flat((await ghl.getRecord(key, id)).record)); }
      if (req.method === 'DELETE') { await ghl.deleteRecord(key, id); return json({ ok: true }); }
    }

    // ----- Shopify pop-ups → Task Hub -----
    if (res === 'shopify-events' && req.method === 'GET') {
      const linked = new Set((await allEvents(ghl)).flatMap(e => gidList(e.shopify_event_gid)));
      return json((await shopifyEvents(ghl, settings)).map(e => ({ ...e, linked: e.gids.some(g => linked.has(g)) })));
    }
    if (res === 'shopify-import' && req.method === 'POST') {
      mustAdmin();
      const wanted = new Set(body.ids || []);
      const list = (await shopifyEvents(ghl, settings)).filter(e => wanted.has(e.id));
      const hierarchy = structuredClone(settings.hierarchy || { projects: [] });
      const project = hierarchy.projects.find(p => p.id === 'p_events') || hierarchy.projects[0];
      const created = [], failed = [];
      for (const e of list) {
        try {
          const dated = /^\d{4}-\d{2}-\d{2}$/.test(e.first || ''); const d = dated ? new Date(`${e.first}T12:00:00`) : new Date(); const year = String(d.getFullYear());
          let folder = project.folders.find(f => f.name === year); if (!folder) { folder = { id: `f_${year}`, name: year, lists: [] }; project.folders.push(folder); }
          const listName = dated ? `${MONTHS[d.getMonth()]} ${year.slice(2)}` : 'NO DATE';
          let lst = folder.lists.find(l => l.name === listName); if (!lst) { lst = { id: dated ? `l_${year}_${d.getMonth() + 1}` : `l_${year}_nodate`, name: listName, color: '#8b5cf6' }; folder.lists.push(lst); }
          const meta = await metaobjectFields(e.gids[0]);
          if (meta.type && !settings.shopify_event_type) { settings.shopify_event_type = meta.type; await saveSetting(ghl, settingIds, 'shopify_event_type', meta.type, user.id); }
          const capacity = Number(Object.entries(meta.f).find(([k]) => /capacity|seats|spots|max/i.test(k))?.[1]) || null;
          const v = parseVenue(e.venue_address, e.city);
          const props = clean({ name: v.city ? `${v.city}, ${v.province}` : (e.products[0] || 'Shopify event').replace(/^.* (in|à) /, ''), event_code: await nextEventCode(ghl, settingIds, user),
            project_id: project.id, folder_id: folder.id, list_id: lst.id, team_id: settings.teams?.[0]?.id, status: 'live', start_date: dated ? e.first : undefined, end_date: /^\d{4}-\d{2}-\d{2}$/.test(e.last || '') ? e.last : undefined,
            capacity: capacity || undefined, sessions_json: JSON.stringify(e.sessions.filter(s => s.date).map(s => ({ date: s.date, time: s.time, capacity, open: true }))), venue_address: e.venue_address, ...v,
            shopify_event_gid: e.gids.join(','), shopify_product_handle: e.handles.join(','), archived: 'false', listing_status: 'Listed', venue_notes: `Imported from Shopify. Products: ${e.products.join(', ')}` });
          const evId = (await ghl.createRecord(O.events, props)).record.id; const made = [];
          for (const t of settings.workshop_types || []) if (e.products.some(p => matches(p, t))) {
            made.push(flat((await ghl.createRecord(O.events, clean({ name: `${t.label} — ${props.name}`, parent_id: evId, workshop_type: t.key, event_code: await nextEventCode(ghl, settingIds, user), project_id: props.project_id, folder_id: props.folder_id, list_id: props.list_id, team_id: props.team_id, status: 'live', sessions_json: props.sessions_json, capacity: props.capacity, start_date: props.start_date, end_date: props.end_date, city: props.city, province: props.province, archived: 'false', listing_status: 'Listed', shopify_product_handle: e.handles.filter(h => h.includes(t.match || t.key)).join(',') }))).record));
          }
          await refreshSales(ghl, { ...props, id: evId }, settings, false, [{ ...props, id: evId }, ...made]);
          await geoAndProximity(ghl, { ...props, id: evId }, settings).catch(() => {});
          created.push(evId);
        } catch (err) { failed.push(`${e.city || e.venue_address || e.id}: ${err.message.slice(0, 200)}`); }
      }
      await saveSetting(ghl, settingIds, 'hierarchy', hierarchy, user.id);
      return json({ created: created.length, failed });
    }
    return fail('Not found', 404);
  } catch (e) { return fail(e.message, e.status || 500); }
};

export const config = { path: ['/api/hub', '/api/hub/*'] };
