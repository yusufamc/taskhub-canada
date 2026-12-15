// Google Drive (Shared Drive) through a service account.
// Env: GOOGLE_SA_EMAIL, GOOGLE_SA_KEY (the private_key from the JSON key; \n allowed), DRIVE_ROOT_FOLDER_ID
import crypto from 'node:crypto';
import { env } from './env.mjs';

let cached = { token: null, exp: 0 };
export const driveConfigured = () => !!(env('GOOGLE_SA_EMAIL') && env('GOOGLE_SA_KEY') && env('DRIVE_ROOT_FOLDER_ID'));

async function token() {
  if (cached.token && cached.exp > Date.now() + 60e3) return cached.token;
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: env('GOOGLE_SA_EMAIL'), scope: 'https://www.googleapis.com/auth/drive', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const key = env('GOOGLE_SA_KEY').replace(/\\n/g, '\n');
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }) });
  const d = await r.json();
  if (!r.ok) throw new Error(`Google sign-in failed: ${d.error_description || d.error}`);
  cached = { token: d.access_token, exp: Date.now() + d.expires_in * 1000 };
  return cached.token;
}

async function g(method, path, { query = {}, body, headers = {}, raw } = {}) {
  const url = new URL(path.startsWith('http') ? path : `https://www.googleapis.com/drive/v3${path}`);
  for (const [k, v] of Object.entries({ supportsAllDrives: 'true', ...query })) url.searchParams.set(k, v);
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${await token()}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  if (raw) return r;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Drive ${r.status}: ${d.error?.message || JSON.stringify(d).slice(0, 200)}`);
  return d;
}

const q = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
export async function ensureFolder(parentId, name) {
  const found = await g('GET', '/files', { query: { q: `'${parentId}' in parents and name='${q(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`, includeItemsFromAllDrives: 'true', corpora: 'allDrives', fields: 'files(id,name)' } });
  if (found.files?.[0]) return found.files[0].id;
  const c = await g('POST', '/files', { body: { name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }, query: { fields: 'id' } });
  return c.id;
}
export async function ensurePath(parts) {
  let id = env('DRIVE_ROOT_FOLDER_ID');
  for (const p of parts.filter(Boolean)) id = await ensureFolder(id, p);
  return id;
}
export async function listFolder(folderId) {
  const d = await g('GET', '/files', { query: { q: `'${folderId}' in parents and trashed=false`, includeItemsFromAllDrives: 'true', corpora: 'allDrives', orderBy: 'modifiedTime desc', pageSize: '200', fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,thumbnailLink)' } });
  return (d.files || []).filter(f => f.mimeType !== 'application/vnd.google-apps.folder');
}
// Resumable upload session; the browser then PUTs the file straight to Google (no size limit on our side).
export async function uploadSession(folderId, name, mimeType, origin) {
  const r = await g('POST', 'https://www.googleapis.com/upload/drive/v3/files', { query: { uploadType: 'resumable', fields: 'id,name,webViewLink' }, body: { name, parents: [folderId] }, headers: { 'X-Upload-Content-Type': mimeType || 'application/octet-stream', Origin: origin }, raw: true });
  if (!r.ok) throw new Error(`Drive upload ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.headers.get('location');
}
export const trashFile = id => g('PATCH', `/files/${id}`, { body: { trashed: true } });

export const ALLOWED = /\.(pdf|docx?|xlsx?|csv|pptx?|jpe?g|png|gif|webp|heic|svg|mp4|mov|zip|txt)$/i;
