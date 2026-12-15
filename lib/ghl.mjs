// Minimal HighLevel API client used by the Netlify functions.
const BASE = 'https://services.leadconnectorhq.com';
const VERSION = '2021-07-28';

export class GHL {
  constructor({ token, locationId }) {
    if (!token || !locationId) throw new Error('GHL token and locationId are required');
    this.token = token;
    this.locationId = locationId;
  }

  async req(method, path, { query, body } = {}, attempt = 0) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, v);
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Version: VERSION,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    // GHL rate limit: back off and retry a few times
    if (res.status === 429 && attempt < 4) {
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
      return this.req(method, path, { query, body }, attempt + 1);
    }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) {
      const err = new Error(`GHL ${method} ${path} → ${res.status}: ${JSON.stringify(data).slice(0, 500)}`);
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  }

  // ---- schema ----
  listObjects() { return this.req('GET', '/objects/', { query: { locationId: this.locationId } }); }
  createObject(body) { return this.req('POST', '/objects/', { body: { ...body, locationId: this.locationId } }); }
  updateObject(key, body) { return this.req('PUT', `/objects/${key}`, { body: { ...body, locationId: this.locationId } }); }
  getFields(objectKey) { return this.req('GET', `/custom-fields/object-key/${objectKey}`, { query: { locationId: this.locationId } }); }
  createFolder(objectKey, name) { return this.req('POST', '/custom-fields/folder', { body: { objectKey, name, locationId: this.locationId } }); }
  createField(body) { return this.req('POST', '/custom-fields/', { body: { ...body, locationId: this.locationId } }); }
  listAssociations() { return this.req('GET', '/associations/', { query: { locationId: this.locationId, skip: 0, limit: 100 } }); }
  createAssociation(body) { return this.req('POST', '/associations/', { body: { ...body, locationId: this.locationId } }); }

  // ---- records ----
  createRecord(objectKey, properties) {
    return this.req('POST', `/objects/${objectKey}/records`, { body: { locationId: this.locationId, properties } });
  }
  updateRecord(objectKey, id, properties) {
    return this.req('PUT', `/objects/${objectKey}/records/${id}`, { query: { locationId: this.locationId }, body: { properties } });
  }
  getRecord(objectKey, id) {
    return this.req('GET', `/objects/${objectKey}/records/${id}`, { query: { locationId: this.locationId } });
  }
  deleteRecord(objectKey, id) {
    return this.req('DELETE', `/objects/${objectKey}/records/${id}`, { query: { locationId: this.locationId } });
  }
  searchRecords(objectKey, { query = '', page = 1, pageLimit = 100, filters } = {}) {
    return this.req('POST', `/objects/${objectKey}/records/search`, {
      body: { locationId: this.locationId, page, pageLimit, query, ...(filters ? { filters } : {}) },
    });
  }
  async allRecords(objectKey, opts = {}) {
    const out = [];
    for (let page = 1; page < 200; page++) {
      const r = await this.searchRecords(objectKey, { ...opts, page, pageLimit: 100 });
      const recs = r.records || [];
      out.push(...recs);
      if (recs.length < 100) break;
    }
    return out;
  }

  // ---- contacts ----
  upsertContact(body) { return this.req('POST', '/contacts/upsert', { body: { ...body, locationId: this.locationId } }); }
  createRelation(body) { return this.req('POST', '/associations/relations', { body: { ...body, locationId: this.locationId } }); }
}

export const objKey = k => (k.startsWith('custom_objects.') ? k : `custom_objects.${k}`);
export const fieldKey = (obj, f) => `${objKey(obj)}.${f}`;
