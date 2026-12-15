// Who is calling, and what may they do.
// 1) Inside GHL: the page sends GHL's encrypted user blob to /api/hub/session; we decrypt it with
//    the Marketplace app's Shared Secret and hand back a signed session token (12 h).
// 2) Outside GHL while Netlify team login protection is on: Netlify tells us which team member is
//    calling (context.user). Team members are treated as admins (today that's only the owner).
import crypto from 'node:crypto';
import CryptoJS from 'crypto-js';
import { env } from './env.mjs';

const key = () => crypto.createHash('sha256').update(`${env('SETUP_SECRET')}:session`).digest();
const b64 = s => Buffer.from(s).toString('base64url');

export function signSession(user) {
  const body = b64(JSON.stringify({ ...user, exp: Date.now() + 12 * 3600e3 }));
  const sig = crypto.createHmac('sha256', key()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readSession(token) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const expect = crypto.createHmac('sha256', key()).update(body).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  const u = JSON.parse(Buffer.from(body, 'base64url').toString());
  return u.exp > Date.now() ? u : null;
}

export function decryptGhlUser(encryptedData) {
  const secret = env('GHL_APP_SHARED_SECRET');
  if (!secret) throw new Error('GHL_APP_SHARED_SECRET is not set');
  const text = CryptoJS.AES.decrypt(encryptedData, secret).toString(CryptoJS.enc.Utf8);
  const d = JSON.parse(text);
  const locationId = d.activeLocation || null;
  if (locationId && locationId !== env('GHL_LOCATION_ID')) throw new Error('This Task Hub belongs to a different sub-account');
  return {
    id: d.userId, name: d.userName || d.email, email: d.email,
    ghlRole: d.role, isAgencyOwner: !!d.isAgencyOwner, source: 'ghl',
  };
}

export function currentUser(req, context) {
  const auth = req.headers.get('authorization') || '';
  const s = auth.startsWith('Bearer ') ? readSession(auth.slice(7)) : null;
  if (s) return s;
  if (context?.user?.id) {
    return { id: `netlify:${context.user.id}`, name: context.user.email || 'Owner', email: context.user.email || '', ghlRole: 'admin', isAgencyOwner: true, source: 'netlify' };
  }
  return null;
}

// GHL admins / agency owner see and edit everything. Others get what Settings → Permissions grants.
export function access(user, settings) {
  const admin = user.ghlRole === 'admin' || user.isAgencyOwner;
  if (admin) return { admin: true, canEdit: true, projects: ['*'], teams: ['*'], role: 'admin' };
  const p = settings.permissions?.users?.[user.id];
  if (!p) return null;
  return { admin: false, canEdit: !!p.can_edit, projects: p.projects || [], teams: p.teams || ['*'], role: p.role || '' };
}

export const canSeeEvent = (acc, ev) =>
  (acc.projects.includes('*') || acc.projects.includes(ev.project_id)) &&
  (acc.teams.includes('*') || !ev.team_id || acc.teams.includes(ev.team_id));
