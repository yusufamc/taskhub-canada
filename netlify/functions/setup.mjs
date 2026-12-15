// One-time (re-runnable) setup: creates the Task Hub objects, fields, contact links
// and default settings in the GHL sub-account named by GHL_LOCATION_ID.
// Creates only what is missing; never deletes or overwrites.
//
// Call:  POST /api/setup            header x-setup-secret: <SETUP_SECRET>
//        POST /api/setup?dry=1      shows what would be created, changes nothing
import { GHL, objKey, fieldKey } from '../../lib/ghl.mjs';
import { OBJECTS, ASSOCIATIONS, DEFAULT_SETTINGS } from '../../lib/schema.mjs';
import { env } from '../../lib/env.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!env('SETUP_SECRET') || req.headers.get('x-setup-secret') !== env('SETUP_SECRET')) {
    return json({ error: 'unauthorized' }, 401);
  }
  const dry = new URL(req.url).searchParams.get('dry') === '1';
  const ghl = new GHL({ token: env('GHL_TOKEN'), locationId: env('GHL_LOCATION_ID') });
  const log = [];
  const act = async (desc, fn) => {
    if (dry) { log.push(`would ${desc}`); return null; }
    try { const r = await fn(); log.push(`created ${desc}`); return r; }
    catch (e) { log.push(`FAILED ${desc}: ${e.message}`); return null; }
  };

  // 1. objects
  const existing = await ghl.listObjects();
  const have = new Set((existing.objects || []).map(o => o.key));
  for (const o of OBJECTS) {
    const key = objKey(o.key);
    if (!have.has(key)) {
      await act(`object ${key}`, () => ghl.createObject({
        labels: { singular: o.singular, plural: o.plural },
        key,
        description: o.description,
        primaryDisplayPropertyDetails: { key: fieldKey(o.key, o.primary.key), name: o.primary.name, dataType: 'TEXT' },
      }));
    } else log.push(`exists object ${key}`);
  }

  // 2. fields (needs the object to exist, so skipped on a dry run of a fresh account)
  for (const o of OBJECTS) {
    const key = objKey(o.key);
    let info;
    try { info = await ghl.getFields(key); } catch (e) { log.push(`skip fields for ${key}: ${dry ? 'object not created yet' : e.message}`); continue; }
    const haveFields = new Set((info.fields || []).map(f => f.fieldKey));
    let folderId = (info.folders || [])[0]?.id;
    if (!folderId) {
      const f = await act(`field folder for ${key}`, () => ghl.createFolder(key, 'Task Hub'));
      folderId = f?.id || f?.folder?.id;
    }
    for (const [fk, name, dataType] of o.fields) {
      const full = fieldKey(o.key, fk);
      if (haveFields.has(full)) continue;
      await act(`field ${full}`, () => ghl.createField({
        name, dataType, fieldKey: full, objectKey: key, parentId: folderId, showInForms: true,
      }));
    }
    // make the lookup fields searchable (needed for fast filtering)
    await act(`searchable fields on ${key}`, () => ghl.updateObject(key, {
      labels: { singular: o.singular, plural: o.plural },
      searchableProperties: o.searchable.map(s => fieldKey(o.key, s)),
    }));
  }

  // 3. links to GHL contacts
  let assoc = [];
  try { const a = await ghl.listAssociations(); assoc = a.associations || a || []; } catch (e) { log.push(`could not list associations: ${e.message}`); }
  const haveAssoc = new Set((Array.isArray(assoc) ? assoc : []).map(a => a.key));
  for (const a of ASSOCIATIONS) {
    if (haveAssoc.has(a.key)) { log.push(`exists association ${a.key}`); continue; }
    await act(`association ${a.key}`, () => ghl.createAssociation({
      key: a.key,
      firstObjectKey: objKey(a.first), firstObjectLabel: a.firstLabel,
      secondObjectKey: a.second, secondObjectLabel: a.secondLabel,
    }));
  }

  // 4. default settings (only keys that are missing)
  try {
    const rows = dry ? [] : await ghl.allRecords(objKey('hub_settings'));
    const haveKeys = new Set(rows.map(r => r.properties?.setting_key));
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      if (haveKeys.has(k)) continue;
      await act(`setting ${k}`, () => ghl.createRecord(objKey('hub_settings'), {
        setting_key: k, value_json: JSON.stringify(v), updated_by: 'setup', updated_at: new Date().toISOString(),
      }));
    }
  } catch (e) { log.push(`settings: ${e.message}`); }

  const failed = log.filter(l => l.startsWith('FAILED')).length;
  return json({ location: env('GHL_LOCATION_ID'), dry, failed, log });
};

const json = (d, status = 200) => new Response(JSON.stringify(d, null, 2), { status, headers: { 'content-type': 'application/json' } });

export const config = { path: '/api/setup' };
