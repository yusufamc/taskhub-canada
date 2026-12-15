// Save bookings into GHL (create or update by booking_key), optionally linking the GHL contact.
import { objKey } from './ghl.mjs';
import { env } from './env.mjs';

const BOOKINGS = objKey('bookings');
let assocIdCache;

async function findBooking(ghl, key) {
  const r = await ghl.searchRecords(BOOKINGS, { query: key, pageLimit: 20 });
  return (r.records || []).find(rec => rec.properties?.booking_key === key);
}

async function bookingAssociationId(ghl) {
  if (assocIdCache !== undefined) return assocIdCache;
  try {
    const r = await ghl.req('GET', '/associations/key/taskhub_booking_contact', { query: { locationId: ghl.locationId } });
    assocIdCache = r.id || r.association?.id || null;
  } catch { assocIdCache = null; }
  return assocIdCache;
}

async function linkContact(ghl, recordId, b) {
  if (!b.customer_email) return null;
  const [firstName, ...rest] = (b.customer_name || '').split(' ');
  const c = await ghl.upsertContact({ email: b.customer_email, firstName: firstName || undefined, lastName: rest.join(' ') || undefined, tags: ['taskhub booking'] });
  const contactId = c.contact?.id || c.id;
  const assocId = await bookingAssociationId(ghl);
  if (contactId && assocId) {
    try { await ghl.createRelation({ associationId: assocId, firstRecordId: recordId, secondRecordId: contactId }); } catch { /* already linked */ }
  }
  return contactId || null;
}

// Returns a summary of what happened, for logs and the backfill progress screen.
export async function saveBookings(ghl, bookings) {
  const result = { created: 0, updated: 0, unchanged: 0, errors: [] };
  const linkContacts = env('LINK_CONTACTS') === 'true';
  for (const b of bookings) {
    try {
      const existing = await findBooking(ghl, b.booking_key);
      if (!existing) {
        const created = await ghl.createRecord(BOOKINGS, b);
        const id = created.record?.id || created.id;
        result.created++;
        if (linkContacts && id) {
          const contactId = await linkContact(ghl, id, b);
          if (contactId) await ghl.updateRecord(BOOKINGS, id, { ghl_contact_id: contactId });
        }
      } else {
        const p = existing.properties || {};
        const changed = ['qty', 'refunded_qty', 'status', 'date_key', 'time_label', 'event_gid']
          .some(k => String(p[k] ?? '') !== String(b[k] ?? ''))
          || Number(p.amount?.value ?? p.amount ?? 0) !== Number(b.amount?.value ?? 0);
        if (changed) { await ghl.updateRecord(BOOKINGS, existing.id, b); result.updated++; }
        else result.unchanged++;
      }
    } catch (e) {
      result.errors.push(`${b.booking_key}: ${e.message.slice(0, 300)}`);
    }
  }
  return result;
}
