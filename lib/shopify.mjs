// Shopify Admin GraphQL client + order → booking parsing.
import crypto from 'node:crypto';
import { env } from './env.mjs';

const apiVersion = () => env('SHOPIFY_API_VERSION') || '2026-10';

export async function shopifyGql(query, variables = {}, attempt = 0) {
  const domain = env('SHOPIFY_STORE_DOMAIN');
  const token = env('SHOPIFY_ADMIN_TOKEN');
  if (!domain || !token) throw new Error('SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_TOKEN are required');
  const res = await fetch(`https://${domain}/admin/api/${apiVersion()}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json().catch(() => ({}));
  const throttled = res.status === 429 || (data.errors || []).some(e => e.extensions?.code === 'THROTTLED');
  if (throttled && attempt < 4) {
    await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
    return shopifyGql(query, variables, attempt + 1);
  }
  if (!res.ok || data.errors) throw new Error(`Shopify ${res.status}: ${JSON.stringify(data.errors || data).slice(0, 500)}`);
  return data.data;
}

// Shopify signs every webhook with the app's API secret (HMAC-SHA256 of the raw body, base64).
export function verifyWebhook(rawBody, hmacHeader) {
  const secret = env('SHOPIFY_API_SECRET');
  if (!secret || !hmacHeader) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
  const a = Buffer.from(digest), b = Buffer.from(hmacHeader);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const ORDER_FIELDS = `
  id name createdAt cancelledAt displayFinancialStatus email
  customer { firstName lastName email }
  lineItems(first: 100) {
    nodes {
      id title quantity currentQuantity variantTitle
      product { handle }
      customAttributes { key value }
      discountedTotalSet { shopMoney { amount } }
      discountAllocations { allocatedAmountSet { shopMoney { amount } } }
    }
  }`;

export const ORDER_QUERY = `query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`;

export const ORDERS_PAGE_QUERY = `query($first: Int!, $after: String, $q: String) {
  orders(first: $first, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes { ${ORDER_FIELDS} }
  }
}`;

export const SCOPES_QUERY = `{ currentAppInstallation { accessScopes { handle } } shop { name currencyCode ianaTimezone } }`;

// GHL money fields need a currency; 'default' = the sub-account currency (CAD).
export const money = v => ({ currency: 'default', value: Number(v || 0) });

const numericId = gid => String(gid || '').split('/').pop();

// Turn one Shopify order into zero or more bookings (one per workshop line item).
// A line item is a workshop booking when the aogen adapter attached an event id or session date.
export function orderToBookings(order) {
  if (!order) return [];
  const out = [];
  for (const li of order.lineItems?.nodes || []) {
    const attrs = Object.fromEntries((li.customAttributes || []).map(a => [a.key, a.value]));
    const eventGid = attrs._event_id || attrs._event_metaobject_gid || '';
    if (!eventGid && !attrs._date_key) continue;
    const qty = Number(li.quantity) || 0;
    const current = li.currentQuantity == null ? qty : Number(li.currentQuantity);
    const status = order.cancelledAt ? 'cancelled' : current === 0 ? 'refunded' : 'paid';
    const name = [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ');
    out.push({
      booking_key: `LI-${numericId(li.id)}`,
      shopify_order_id: numericId(order.id),
      order_name: order.name || '',
      event_gid: eventGid,
      product_handle: attrs._product_handle || li.product?.handle || '',
      product_title: li.title || '',
      date_key: attrs._date_key || '',
      time_label: attrs._time_label || '',
      session_start: attrs._schema_start || '',
      venue_address: (attrs._venue_address || '').trim(),
      lamp_type: li.variantTitle || '',
      qty: status === 'cancelled' ? 0 : current,      // tickets that still count
      refunded_qty: Math.max(0, qty - current),
      // line total after line discounts, minus its share of order-level codes (e.g. XMAS30)
      amount: money(Math.max(0, Math.round((Number(li.discountedTotalSet?.shopMoney?.amount || 0)
        - (li.discountAllocations || []).reduce((t, d) => t + Number(d.allocatedAmountSet?.shopMoney?.amount || 0), 0)) * 100) / 100)),
      status,
      customer_name: name,
      customer_email: order.customer?.email || order.email || '',
      ordered_at: order.createdAt || '',
    });
  }
  return out;
}
