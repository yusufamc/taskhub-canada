// Admin actions for the Shopify sync. All need header x-setup-secret.
//   POST /api/shopify/check                       → app permissions + store info
//   POST /api/shopify/backfill?since=YYYY-MM-DD&cursor=…  → imports one page (25 orders); call again with nextCursor
//   POST /api/shopify/webhooks                    → registers order webhooks pointing at this site
//   POST /api/shopify/webhooks?list=1             → lists current webhooks
import { GHL } from '../../lib/ghl.mjs';
import { env } from '../../lib/env.mjs';
import { shopifyGql, SCOPES_QUERY, ORDERS_PAGE_QUERY, orderToBookings } from '../../lib/shopify.mjs';
import { saveBookings } from '../../lib/bookings.mjs';

const json = (d, status = 200) => new Response(JSON.stringify(d, null, 2), { status, headers: { 'content-type': 'application/json' } });
const TOPICS = ['ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_CANCELLED', 'REFUNDS_CREATE'];

export default async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!env('SETUP_SECRET') || req.headers.get('x-setup-secret') !== env('SETUP_SECRET')) return json({ error: 'unauthorized' }, 401);
  const url = new URL(req.url);
  const action = context?.params?.action || url.pathname.split('/').pop();

  try {
    if (action === 'check') {
      const d = await shopifyGql(SCOPES_QUERY);
      const scopes = d.currentAppInstallation.accessScopes.map(s => s.handle);
      const need = ['read_orders', 'read_metaobjects'];
      return json({
        shop: d.shop,
        scopes,
        missing: need.filter(s => !scopes.includes(s)),
        can_read_orders_older_than_60_days: scopes.includes('read_all_orders'),
      });
    }

    if (action === 'backfill') {
      const since = url.searchParams.get('since') || new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
      const cursor = url.searchParams.get('cursor') || null;
      const d = await shopifyGql(ORDERS_PAGE_QUERY, { first: 25, after: cursor, q: `created_at:>=${since}` });
      const orders = d.orders.nodes;
      const bookings = orders.flatMap(orderToBookings);
      const ghl = new GHL({ token: env('GHL_TOKEN'), locationId: env('GHL_LOCATION_ID') });
      const saved = await saveBookings(ghl, bookings);
      return json({
        since, orders: orders.length, bookings: bookings.length, ...saved,
        lastOrderDate: orders.at(-1)?.createdAt || null,
        nextCursor: d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null,
      });
    }

    if (action === 'webhooks') {
      const list = await shopifyGql(`{ webhookSubscriptions(first: 50) { nodes { id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } } } }`);
      const current = list.webhookSubscriptions.nodes;
      if (url.searchParams.get('list') === '1') return json({ current });
      const callbackUrl = `${url.origin}/api/shopify-webhook`;
      const results = [];
      for (const topic of TOPICS) {
        if (current.some(w => w.topic === topic && w.endpoint?.callbackUrl === callbackUrl)) { results.push(`${topic}: exists`); continue; }
        const r = await shopifyGql(`mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { field message } }
        }`, { topic, sub: { callbackUrl, format: 'JSON' } });
        const errs = r.webhookSubscriptionCreate.userErrors;
        results.push(`${topic}: ${errs.length ? 'FAILED ' + JSON.stringify(errs) : 'created'}`);
      }
      return json({ callbackUrl, results });
    }

    return json({ error: `unknown action ${action}` }, 404);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
};

export const config = { path: '/api/shopify/:action' };
