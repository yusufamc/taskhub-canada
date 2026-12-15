// Task Hub API. Every call needs a signed-in user (GHL session or Netlify team login).
import { GHL, objKey } from '../../lib/ghl.mjs';
import { env } from '../../lib/env.mjs';
import { currentUser, decryptGhlUser, signSession, access, canSeeEvent } from '../../lib/auth.mjs';
import { refreshEventSales, bookingsForGids, mergeSales, safeJson, gidList } from '../../lib/sales.mjs';
import { shopifyGql } from '../../lib/shopify.mjs';

const O = { events: objKey('events'), subtasks: objKey('subtasks'), activity: objKey('activity'), venues: objKey('venues'), locations: objKey('recommended_locations'), settings: objKey('hub_settings'), bookings: objKey('bookings') };
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (msg, status = 400) => json({ error: msg }, status);
const flat = r => r && ({ id: r.id, ...(r.properties || {}), _updated: r.updatedAt });
const now = () => new Date().toISOString();

// ---------- settings ----------
async function loadSettings(ghl) {
  const rows = await ghl.allRecords(O.settings);
  const s = {}; const ids = {};
  for (const r of rows) { const p = r.properties || {}; s[p.setting_key] = safeJson(p.value_json, null); ids[p.setting_key] = r.id; }
  return { s, ids };
}
async function saveSetting(ghl, ids, key, value, userId) {
  const props = { setting_key: key, value_json: JSON.stringify(value), changed_by: userId, updated_at: now() };
  if (ids[key]) await ghl.updateRecord(O.settings, ids[key], props);
  else await ghl.createRecord(O.settings, props);
}

// ---------- activity / notifications ----------
async function logActivity(ghl, { event_id, type, user, summary, body = '', mentions = [] }) {
  await ghl.createRecord(O.activity, {
    summary: summary.slice(0, 250), event_id, type, author_user_id: user.id, author_name: user.name,
    body, mentions: [...new Set(mentions)].filter(Boolean).join(','), created_at: now(), read_by: '',
  });
}

// ---------- GHL users (for assignee pickers). Needs "View Users" on the token; falls back gracefully. ----------
async function listUsers(ghl, me, settings) {
  try {
    const r = await ghl.req('GET', '/users/', { query: { locationId: ghl.locationId } });
    return (r.users || []).map(u => ({ id: u.id, name: u.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email, email: u.email, role: u.roles?.role || '' }));
  } catch {
    const known = Object.entries(settings.permissions?.users || {}).map(([id, p]) => ({ id, name: p.name || id, email: p.email || '' }));
    if (!known.some(u => u.id === me.id)) known.push({ id: me.id, name: me.name, email: me.email });
    return known;
  }
}

function checkRequired(settings, props, merged) {
  const order = (settings.statuses || []).map(s => s.key);
  const at = order.indexOf(merged.status);
  const missing = (settings.required_from || []).filter(r => {
    const from = order.indexOf(r.status);
    const v = merged[r.field];
    const empty = v == null || v === '' || (typeof v === 'object' && !Number(v.value));
    return from >= 0 && at >= from && empty;
  });
  return missing.map(r => `${r.field.replace(/_/g, ' ')} is required from "${settings.statuses.find(s => s.key === r.status)?.label}" on`);
}

async function nextEventCode(ghl, settings, ids, user) {
  const c = settings.id_counter || { next: 1, prefix: 'CAN' };
  const code = `${c.prefix}-${String(c.next).padStart(4, '0')}`;
  await saveSetting(ghl, ids, 'id_counter', { ...c, next: c.next + 1 }, user.id);
  return code;
}

// Venue contact → GHL contact (+ link to event). Returns contact id or null.
async function venueContact(ghl, v) {
  if (!v.contact_email && !v.contact_phone) return null;
  const [firstName, ...rest] = (v.contact_name || '').split(' ');
  const r = await ghl.upsertContact({ email: v.contact_email || undefined, phone: v.contact_phone || undefined, firstName: firstName || undefined, lastName: rest.join(' ') || undefined, companyName: v.name || undefined, tags: ['venue contact'] });
  return r.contact?.id || r.id || null;
}

// ---------- Shopify events → pop-ups ----------
// In Shopify each session slot is its own event (metaobject). A pop-up = the same venue on dates
// no more than 3 days apart, so we group slots into pop-ups for import and linking.
async function shopifyEvents(ghl, settings = {}) {
  const exclude = (settings.import_exclude || ['7250 Keele']).map(x => x.toLowerCase()).filter(Boolean);
  const all = await ghl.allRecords(O.bookings);
  const slots = new Map();
  for (const r of all) {
    const b = r.properties || {};
    if (!b.event_gid) continue;
    if (exclude.some(x => String(b.venue_address || '').toLowerCase().includes(x))) continue;
    const e = slots.get(b.event_gid) || { gid: b.event_gid, products: new Set(), venue_address: b.venue_address || '', handle: b.product_handle, bookings: [] };
    e.products.add(b.product_title); if (!e.venue_address && b.venue_address) e.venue_address = b.venue_address; e.bookings.push(b);
    slots.set(b.event_gid, e);
  }
  const bySite = {};
  for (const e of slots.values()) {
    const dates = e.bookings.map(b => b.date_key).filter(Boolean).sort();
    e.first = dates[0] || ''; e.last = dates.at(-1) || '';
    const site = (e.venue_address || e.handle || e.gid).toLowerCase().replace(/\s+/g, ' ');
    (bySite[site] ||= []).push(e);
  }
  const popups = [];
  for (const list of Object.values(bySite)) {
    list.sort((a, b) => a.first.localeCompare(b.first));
    let cur = null;
    for (const e of list) {
      const gap = cur ? (new Date(e.first) - new Date(cur.last)) / 864e5 : Infinity;
      if (!cur || gap > 3) { cur = { slots: [], first: e.first, last: e.last }; popups.push(cur); }
      cur.slots.push(e); if (e.last > cur.last) cur.last = e.last;
    }
  }
  return popups.map(p => {
    const bookings = p.slots.flatMap(s => s.bookings);
    const { sessions, total } = mergeSales([], bookings, null);
    return { id: p.slots[0].gid, gids: p.slots.map(s => s.gid), products: [...new Set(p.slots.flatMap(s => [...s.products]))], venue_address: p.slots.find(s => s.venue_address)?.venue_address || '', sessions, sold: total, first: p.first, last: p.last };
  }).sort((a, b) => String(a.first).localeCompare(String(b.first)));
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUNE', 'JULY', 'AUG', 'SEPT', 'OCT', 'NOV', 'DEC'];
function parseVenue(addr = '') {
  const parts = addr.split(',').map(s => s.trim()).filter(Boolean);
  const pc = addr.match(/[A-Z]\d[A-Z]\s?\d[A-Z]\d/i)?.[0]?.toUpperCase() || '';
  const prov = addr.match(/\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/)?.[1] || '';
  const provIdx = parts.findIndex(p => new RegExp(`\\b${prov}\\b`).test(p));
  const city = provIdx > 0 ? parts[provIdx - 1] : '';
  return { venue_name: parts[0] || '', city, province: prov, postal_code: pc };
}

async function metaobjectFields(gid) {
  try {
    const d = await shopifyGql(`query($id: ID!) { metaobject(id: $id) { type handle fields { key value } } }`, { id: gid });
    return Object.fromEntries((d.metaobject?.fields || []).map(f => [f.key, f.value]));
  } catch { return {}; }
}

// ---------- router ----------
export default async (req, context) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/hub\/?/, '').split('/').filter(Boolean);
  const [res, id, sub] = parts;
  const ghl = new GHL({ token: env('GHL_TOKEN'), locationId: env('GHL_LOCATION_ID') });
  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await req.json().catch(() => ({})) : {};

  try {
    if (res === 'session' && req.method === 'POST') {
      const user = decryptGhlUser(body.encryptedData);
      return json({ token: signSession(user), user });
    }

    const user = currentUser(req, context);
    if (!user) return fail('Please open the Task Hub from GHL', 401);
    const { s: settings, ids: settingIds } = await loadSettings(ghl);
    const acc = access(user, settings);
    if (!acc) return fail('You do not have access to the Task Hub yet. Ask an admin to add you in Settings → Permissions.', 403);
    const mustEdit = () => { if (!acc.canEdit) throw Object.assign(new Error('You have view-only access'), { status: 403 }); };
    const mustAdmin = () => { if (!acc.admin) throw Object.assign(new Error('Admins only'), { status: 403 }); };

    // ----- bootstrap -----
    if (res === 'bootstrap') {
      return json({ user, access: acc, settings, users: await listUsers(ghl, user, settings) });
    }

    // ----- settings -----
    if (res === 'settings' && req.method === 'PUT') {
      mustAdmin();
      if (!id || !(id in settings) && !['permissions', 'hierarchy', 'import_exclude'].includes(id)) return fail('unknown setting');
      await saveSetting(ghl, settingIds, id, body.value, user.id);
      return json({ ok: true });
    }

    // ----- events -----
    if (res === 'events') {
      if (req.method === 'GET' && !id) {
        const all = (await ghl.allRecords(O.events)).map(flat).filter(e => e.archived !== 'true' && canSeeEvent(acc, e));
        return json(all);
      }
      if (req.method === 'GET' && id && sub === 'bookings') {
        const ev = flat((await ghl.getRecord(O.events, id)).record);
        return json(await bookingsForGids(ghl, ev.shopify_event_gid));
      }
      if (req.method === 'POST' && id && sub === 'refresh-sales') {
        const rec = (await ghl.getRecord(O.events, id)).record;
        await refreshEventSales(ghl, rec);
        return json(flat((await ghl.getRecord(O.events, id)).record));
      }
      if (req.method === 'POST' && !id) {
        mustEdit();
        const props = { ...body, project_id: body.project_id || settings.hierarchy?.projects?.[0]?.id, team_id: body.team_id || settings.teams?.[0]?.id, status: body.status || settings.statuses?.[0]?.key, event_code: await nextEventCode(ghl, settings, settingIds, user), archived: 'false' };
        const problems = checkRequired(settings, props, props);
        if (problems.length) return fail(problems.join('; '));
        const r = await ghl.createRecord(O.events, props);
        const ev = flat(r.record || r);
        await logActivity(ghl, { event_id: ev.id, type: 'created', user, summary: `${user.name} created ${props.name}`, mentions: String(props.assignees || '').split(',') });
        if (props.shopify_event_gid) await refreshEventSales(ghl, { id: ev.id, properties: props });
        return json(flat((await ghl.getRecord(O.events, ev.id)).record));
      }
      if (req.method === 'PUT' && id) {
        mustEdit();
        const before = flat((await ghl.getRecord(O.events, id)).record);
        if (!canSeeEvent(acc, before)) return fail('Not allowed', 403);
        const merged = { ...before, ...body };
        const order = (settings.statuses || []).map(x => x.key);
        const movingForward = body.status && body.status !== before.status && order.indexOf(body.status) > order.indexOf(before.status);
        const problems = movingForward ? checkRequired(settings, body, merged) : [];
        if (problems.length) return fail(`Can't move to this stage yet: ${problems.join('; ')}`);
        const { id: _i, _updated, event_code, ...props } = body;
        await ghl.updateRecord(O.events, id, props);
        if (body.status && body.status !== before.status) {
          const label = k => settings.statuses?.find(s => s.key === k)?.label || k;
          await logActivity(ghl, { event_id: id, type: 'status', user, summary: `${user.name} moved ${merged.name} from ${label(before.status)} to ${label(body.status)}`, mentions: String(merged.assignees || '').split(',').filter(a => a !== user.id) });
        }
        if (body.assignees !== undefined && body.assignees !== before.assignees) {
          const added = String(body.assignees).split(',').filter(a => a && !String(before.assignees || '').split(',').includes(a));
          if (added.length) await logActivity(ghl, { event_id: id, type: 'assigned', user, summary: `${user.name} assigned you to ${merged.name}`, mentions: added });
        }
        if (body.shopify_event_gid !== undefined && body.shopify_event_gid !== before.shopify_event_gid || body.sessions_json !== undefined) {
          await refreshEventSales(ghl, { id, properties: { ...merged } });
        }
        return json(flat((await ghl.getRecord(O.events, id)).record));
      }
      if (req.method === 'DELETE' && id) {
        mustEdit();
        const ev = flat((await ghl.getRecord(O.events, id)).record);
        if (!canSeeEvent(acc, ev)) return fail('Not allowed', 403);
        await ghl.deleteRecord(O.events, id);
        const subs = await ghl.searchRecords(O.subtasks, { query: id, pageLimit: 100 });
        for (const t of (subs.records || []).filter(t => t.properties?.event_id === id)) await ghl.deleteRecord(O.subtasks, t.id);
        return json({ ok: true });
      }
    }

    // ----- subtasks -----
    if (res === 'subtasks') {
      if (req.method === 'GET') {
        const eid = url.searchParams.get('event_id');
        const r = await ghl.searchRecords(O.subtasks, { query: eid, pageLimit: 100 });
        return json((r.records || []).map(flat).filter(t => t.event_id === eid).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)));
      }
      mustEdit();
      if (req.method === 'POST') return json(flat((await ghl.createRecord(O.subtasks, { done: 'false', ...body })).record));
      if (req.method === 'PUT') { await ghl.updateRecord(O.subtasks, id, body); return json({ ok: true }); }
      if (req.method === 'DELETE') { await ghl.deleteRecord(O.subtasks, id); return json({ ok: true }); }
    }

    // ----- activity / comments / inbox -----
    if (res === 'activity') {
      if (req.method === 'GET') {
        const eid = url.searchParams.get('event_id');
        const r = await ghl.searchRecords(O.activity, { query: eid, pageLimit: 100 });
        return json((r.records || []).map(flat).filter(a => a.event_id === eid).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))));
      }
      if (req.method === 'POST') {
        const ev = flat((await ghl.getRecord(O.events, body.event_id)).record);
        await logActivity(ghl, { event_id: body.event_id, type: 'comment', user, summary: `${user.name} on ${ev.name}: ${String(body.body).slice(0, 120)}`, body: body.body, mentions: body.mentions || [] });
        return json({ ok: true });
      }
    }
    if (res === 'inbox') {
      if (req.method === 'GET') {
        const r = await ghl.searchRecords(O.activity, { query: user.id, pageLimit: 100 });
        const items = (r.records || []).map(flat).filter(a => String(a.mentions || '').split(',').includes(user.id))
          .map(a => ({ ...a, unread: !String(a.read_by || '').split(',').includes(user.id) }))
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return json(items);
      }
      if (req.method === 'POST') {
        for (const aid of body.ids || []) {
          const a = flat((await ghl.getRecord(O.activity, aid)).record);
          const read = new Set(String(a.read_by || '').split(',').filter(Boolean)); read.add(user.id);
          await ghl.updateRecord(O.activity, aid, { read_by: [...read].join(',') });
        }
        return json({ ok: true });
      }
    }

    // ----- venues & recommended locations -----
    if (res === 'venues' || res === 'locations') {
      const key = O[res];
      if (req.method === 'GET') return json((await ghl.allRecords(key)).map(flat));
      mustEdit();
      let props = { ...body }; delete props.id; delete props._updated;
      if (res === 'venues') { const cid = await venueContact(ghl, props).catch(() => null); if (cid) props.ghl_contact_id = cid; }
      if (req.method === 'POST') return json(flat((await ghl.createRecord(key, props)).record));
      if (req.method === 'PUT') { await ghl.updateRecord(key, id, props); return json(flat((await ghl.getRecord(key, id)).record)); }
      if (req.method === 'DELETE') { await ghl.deleteRecord(key, id); return json({ ok: true }); }
    }

    // ----- Shopify events → Task Hub import -----
    if (res === 'shopify-events' && req.method === 'GET') {
      const events = await ghl.allRecords(O.events);
      const linked = new Set(events.flatMap(e => gidList(e.properties?.shopify_event_gid)));
      return json((await shopifyEvents(ghl, settings)).map(e => ({ ...e, linked: e.gids.some(g => linked.has(g)) })));
    }
    if (res === 'shopify-import' && req.method === 'POST') {
      mustAdmin();
      const wanted = new Set(body.ids || []);
      const list = (await shopifyEvents(ghl, settings)).filter(e => wanted.has(e.id));
      const hierarchy = structuredClone(settings.hierarchy || { projects: [] });
      let project = hierarchy.projects.find(p => p.id === 'p_events') || hierarchy.projects[0];
      const created = [];
      const failed = [];
      for (const e of list) { try {
        const dated = /^\d{4}-\d{2}-\d{2}$/.test(e.first || '');
        const d = dated ? new Date(`${e.first}T12:00:00`) : new Date();
        const year = String(d.getFullYear());
        let folder = project.folders.find(f => f.name === year);
        if (!folder) { folder = { id: `f_${year}`, name: year, lists: [] }; project.folders.push(folder); }
        const listName = dated ? `${MONTHS[d.getMonth()]} ${year.slice(2)}` : 'NO DATE';
        let lst = folder.lists.find(l => l.name === listName);
        if (!lst) { lst = { id: dated ? `l_${year}_${d.getMonth() + 1}` : `l_${year}_nodate`, name: listName }; folder.lists.push(lst); }
        const meta = await metaobjectFields(e.gids[0]);
        const capacity = Number(Object.entries(meta).find(([k]) => /capacity|seats|spots|max/i.test(k))?.[1]) || null;
        const v = parseVenue(e.venue_address);
        const name = v.city ? `${v.city}, ${v.province}` : (e.products[0] || 'Shopify event').replace(/^.* in /, '');
        const sessions = e.sessions.filter(s => s.date).map(s => ({ date: s.date, time: s.time, capacity }));
        const props = {
          name, event_code: await nextEventCode(ghl, { ...settings, id_counter: (await loadSettings(ghl)).s.id_counter }, settingIds, user),
          project_id: project.id, folder_id: folder.id, list_id: lst.id, team_id: settings.teams?.[0]?.id || '',
          status: 'live', start_date: dated ? e.first : undefined, end_date: /^\d{4}-\d{2}-\d{2}$/.test(e.last || '') ? e.last : undefined, capacity: capacity || undefined,
          sessions_json: JSON.stringify(sessions), venue_address: e.venue_address, ...v,
          shopify_event_gid: e.gids.join(','), archived: 'false',
          venue_notes: `Imported from Shopify. Products: ${e.products.join(', ')}`,
        };
        Object.keys(props).forEach(k => props[k] === undefined && delete props[k]);
        const r = await ghl.createRecord(O.events, props);
        const evId = (r.record || r).id;
        await refreshEventSales(ghl, { id: evId, properties: props });
        created.push(evId);
      } catch (err) { failed.push(`${e.venue_address || e.id}: ${err.message.slice(0, 200)}`); } }
      await saveSetting(ghl, settingIds, 'hierarchy', hierarchy, user.id);
      return json({ created: created.length, failed });
    }

    return fail('Not found', 404);
  } catch (e) {
    return fail(e.message, e.status || 500);
  }
};

export const config = { path: ['/api/hub', '/api/hub/*'] };
