// Receives Shopify order webhooks (create, updated, cancelled, refund).
// Verifies Shopify's signature, then re-reads the full order from Shopify so every
// change (new booking, edit, refund, cancellation) goes through the same parser.
import { GHL } from '../../lib/ghl.mjs';
import { env } from '../../lib/env.mjs';
import { verifyWebhook, shopifyGql, ORDER_QUERY, orderToBookings } from '../../lib/shopify.mjs';
import { saveBookings } from '../../lib/bookings.mjs';
import { refreshByGids } from '../../lib/sales.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const raw = await req.text();
  if (!verifyWebhook(raw, req.headers.get('x-shopify-hmac-sha256'))) {
    return new Response('invalid signature', { status: 401 });
  }
  const topic = req.headers.get('x-shopify-topic') || '';
  let payload; try { payload = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
  // refunds/create carries order_id; order topics carry the order itself (admin_graphql_api_id)
  const orderGid = payload.admin_graphql_api_id && topic.startsWith('orders/')
    ? payload.admin_graphql_api_id
    : payload.order_id ? `gid://shopify/Order/${payload.order_id}` : null;
  if (!orderGid) return new Response('ignored', { status: 200 });

  const work = (async () => {
    try {
      const data = await shopifyGql(ORDER_QUERY, { id: orderGid });
      const bookings = orderToBookings(data.order);
      if (!bookings.length) return;
      const ghl = new GHL({ token: env('GHL_TOKEN'), locationId: env('GHL_LOCATION_ID') });
      const r = await saveBookings(ghl, bookings);
      await refreshByGids(ghl, bookings.map(b => b.event_gid), bookings); // keep event ticket counts current
      console.log(`[taskhub] ${topic} ${orderGid}`, JSON.stringify(r));
    } catch (e) {
      console.error(`[taskhub] ${topic} ${orderGid} failed: ${e.message}`);
    }
  })();
  // Shopify wants a fast 200; finish the work after responding.
  if (context?.waitUntil) context.waitUntil(work); else await work;
  return new Response('ok', { status: 200 });
};

export const config = { path: '/api/shopify-webhook' };
