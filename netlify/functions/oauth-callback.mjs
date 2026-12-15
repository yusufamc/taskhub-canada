// GHL Marketplace install: GHL redirects here with ?code=… after "Allow & install".
// Exchanging the code is what completes the install in GHL. The token itself isn't needed
// (the Task Hub uses GHL_TOKEN), so it is not stored.
import { env } from '../../lib/env.mjs';

const page = (title, body, ok) => new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:15px/1.5 system-ui,sans-serif;background:#f6f7fb;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="background:#fff;border-radius:16px;box-shadow:0 10px 30px rgba(15,23,42,.08);padding:32px 36px;max-width:460px;text-align:center">
<div style="font-size:40px">${ok ? '✅' : '⚠️'}</div><h2 style="margin:8px 0">${title}</h2><p style="color:#475569">${body}</p></div></body>`,
  { status: ok ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

export default async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  if (!code) return page('Nothing to do', 'This page finishes installing the Task Hub app in GHL. Start the install from GHL.', false);
  const id = env('GHL_APP_CLIENT_ID'), secret = env('GHL_APP_CLIENT_SECRET');
  if (!id || !secret) return page('Almost there', 'The app’s Client ID and Client Secret aren’t in Netlify yet (GHL_APP_CLIENT_ID, GHL_APP_CLIENT_SECRET). Add them, then install again from GHL.', false);
  const r = await fetch('https://services.leadconnectorhq.com/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'authorization_code', code, user_type: 'Location', redirect_uri: `${url.origin}${url.pathname}` }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('[oauth] exchange failed', r.status, d.error || d.message); return page('Install didn’t finish', `GHL said: ${String(d.error_description || d.message || d.error || r.status).replace(/[<>]/g, '')}. Try installing again from GHL.`, false); }
  const loc = d.locationId || '';
  return page('Task Hub installed', `It’s now in the left menu of ${loc === env('GHL_LOCATION_ID') ? 'Playground' : 'the sub-account'}. Go back to GHL and refresh the page.`, true);
};

export const config = { path: '/oauth/callback' };
