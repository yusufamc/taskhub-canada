// Task Hub — Canada. Runs inside GHL (Custom Page) or directly while Netlify team login is on.
const S = { token: null, user: null, access: null, settings: {}, users: [], events: [], venues: [], locations: [], inbox: [],
  page: 'hub', view: 'list', listId: null, filters: { q: '', status: '', assignee: '', team: '', past: false }, calMonth: null, shopifyEvents: null };
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = (m, ms = 3500) => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms); };
const money = v => ({ currency: 'default', value: Number(v || 0) });
const mval = v => v == null ? '' : typeof v === 'object' ? (v.value ?? '') : v;
const day = v => { if (!v) return ''; if (typeof v === 'number') return new Date(v).toISOString().slice(0, 10); return String(v).slice(0, 10); };
const J = (s, f) => { try { return s ? JSON.parse(s) : f; } catch { return f; } };
const initials = n => String(n || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('');
const userName = id => S.users.find(u => u.id === id)?.name || id;
const fmtDate = d => d ? new Date(`${day(d)}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';

async function api(path, opts = {}) {
  const r = await fetch(`/api/hub/${path}`, { ...opts, headers: { 'content-type': 'application/json', ...(S.token ? { authorization: `Bearer ${S.token}` } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}

// ---------- sign in through GHL (Custom Page postMessage), else Netlify team login ----------
function ghlToken() {
  if (window.parent === window) return Promise.resolve(null);
  return new Promise(res => {
    const t = setTimeout(() => res(null), 3000);
    window.addEventListener('message', async function h(e) {
      if (e.data?.message !== 'REQUEST_USER_DATA_RESPONSE') return;
      clearTimeout(t); window.removeEventListener('message', h);
      try { const r = await fetch('/api/hub/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ encryptedData: e.data.payload }) }); res((await r.json()).token || null); } catch { res(null); }
    });
    window.parent.postMessage({ message: 'REQUEST_USER_DATA' }, '*');
  });
}

async function boot() {
  try {
    S.token = await ghlToken();
    const b = await api('bootstrap');
    Object.assign(S, { user: b.user, access: b.access, settings: b.settings, users: b.users });
    $('#boot-msg').textContent = 'Loading events…';
    await Promise.all([loadEvents(), loadInbox(), loadVenues()]);
    render();
  } catch (e) { $('#app').innerHTML = `<div class="boot"><p>${esc(e.message)}</p></div>`; }
}
const loadEvents = async () => { S.events = await api('events'); };
const loadInbox = async () => { S.inbox = await api('inbox').catch(() => []); };
const loadVenues = async () => { S.venues = await api('venues').catch(() => []); };

// ---------- helpers on settings ----------
const statuses = () => S.settings.statuses || [];
const statusOf = k => statuses().find(s => s.key === k) || { key: k, label: k || '—', color: '#94a3b8' };
const H = () => S.settings.hierarchy || { projects: [] };
function listInfo(id) { for (const p of H().projects) for (const f of p.folders || []) for (const l of f.lists || []) if (l.id === id) return { p, f, l }; return null; }
const canEdit = () => S.access?.canEdit;
function sessions(ev) { return J(ev.sessions_json, []); }
function capTotal(ev) { const ss = sessions(ev); const t = ss.reduce((a, s) => a + (Number(s.capacity) || Number(ev.capacity) || 0), 0); return t || 0; }
function readiness(ev) {
  const items = S.settings.readiness || []; const manual = J(ev.readiness_json, {});
  const done = items.map(it => {
    if (it.type === 'manual') return { ...it, ok: !!manual[it.key] };
    const v = ev[it.check];
    const ok = it.check === 'sessions_json' ? sessions(ev).length > 0 : it.check === 'venue_address' ? /[A-Z]\d[A-Z]\s?\d[A-Z]\d/i.test(v || '') || (v || '').length > 12 : mval(v) !== '' && mval(v) != null && Number(mval(v)) !== 0;
    return { ...it, ok };
  });
  return { items: done, n: done.filter(x => x.ok).length, of: done.length };
}
function visibleEvents() {
  const f = S.filters; const today = new Date().toISOString().slice(0, 10);
  return S.events.filter(e => (!S.listId || e.list_id === S.listId || (S.listId.startsWith('f:') && e.folder_id === S.listId.slice(2)) || (S.listId.startsWith('p:') && e.project_id === S.listId.slice(2))))
    .filter(e => !f.q || `${e.name} ${e.name_fr} ${e.city} ${e.venue_name} ${e.event_code}`.toLowerCase().includes(f.q.toLowerCase()))
    .filter(e => !f.status || e.status === f.status).filter(e => !f.team || e.team_id === f.team)
    .filter(e => !f.assignee || String(e.assignees || '').split(',').includes(f.assignee))
    .filter(e => f.past || !day(e.end_date || e.start_date) || day(e.end_date || e.start_date) >= today)
    .sort((a, b) => String(day(a.start_date)).localeCompare(String(day(b.start_date))));
}

// ---------- layout ----------
function render() {
  const unread = S.inbox.filter(i => i.unread).length;
  const counts = {}; for (const e of S.events) counts[e.list_id] = (counts[e.list_id] || 0) + 1;
  const tree = H().projects.map(p => `
    <li class="${S.listId === 'p:' + p.id ? 'on' : ''}" data-list="p:${p.id}"><span>▸ ${esc(p.name)}</span><span class="tools">${S.access.admin ? `<button data-act="add-folder" data-p="${p.id}" title="Add folder">＋</button><button data-act="rename" data-kind="p" data-id="${p.id}" title="Rename">✎</button>` : ''}</span></li>
    ${(p.folders || []).map(f => `
      <li class="l2 ${S.listId === 'f:' + f.id ? 'on' : ''}" data-list="f:${f.id}"><span>▸ ${esc(f.name)}</span><span class="tools">${S.access.admin ? `<button data-act="add-list" data-p="${p.id}" data-f="${f.id}" title="Add list">＋</button><button data-act="rename" data-kind="f" data-id="${f.id}">✎</button>` : ''}</span></li>
      ${(f.lists || []).map(l => `<li class="l3 ${S.listId === l.id ? 'on' : ''}" data-list="${l.id}"><span>● ${esc(l.name)}</span><span class="count">${counts[l.id] || ''}</span></li>`).join('')}`).join('')}`).join('');
  $('#app').innerHTML = `<div class="layout">
    <aside class="side">
      <h1>Task Hub <span class="tag">CANADA</span></h1>
      <div class="sec">Projects ${S.access.admin ? '<button data-act="add-project">+ New</button>' : ''}</div>
      <ul class="nav"><li class="${S.page === 'hub' && !S.listId ? 'on' : ''}" data-list="">All events <span class="count">${S.events.length}</span></li>${tree}</ul>
      <div class="sec">Workspace</div>
      <ul class="nav">
        <li class="${S.page === 'inbox' ? 'on' : ''}" data-page="inbox">Inbox ${unread ? `<span class="badge">${unread}</span>` : ''}</li>
        <li class="${S.page === 'venues' ? 'on' : ''}" data-page="venues">Venue archive</li>
        <li class="${S.page === 'locations' ? 'on' : ''}" data-page="locations">Recommended locations</li>
        ${S.access.admin ? `<li class="${S.page === 'import' ? 'on' : ''}" data-page="import">Import from Shopify</li><li class="${S.page === 'settings' ? 'on' : ''}" data-page="settings">Settings</li>` : ''}
      </ul>
      <div class="foot">${esc(S.user.name)}<br>${S.access.admin ? 'Admin' : esc(S.access.role || 'Member')}${canEdit() ? '' : ' · view only'}</div>
    </aside>
    <main class="main" id="main"></main></div>`;
  $('.side').onclick = sideClick;
  ({ hub: renderHub, inbox: renderInbox, venues: renderVenues, locations: renderLocations, import: renderImport, settings: renderSettings })[S.page]();
}

async function sideClick(e) {
  const btn = e.target.closest('button[data-act]');
  if (btn) {
    e.stopPropagation(); const h = structuredClone(H()); const a = btn.dataset.act;
    const name = a === 'rename' ? prompt('New name') : prompt(a === 'add-project' ? 'Project name' : a === 'add-folder' ? 'Folder name (e.g. 2027)' : 'List name (e.g. JAN 27)');
    if (!name) return;
    const id = (p) => `${p}_${Date.now().toString(36)}`;
    if (a === 'add-project') h.projects.push({ id: id('p'), name, folders: [] });
    if (a === 'add-folder') h.projects.find(p => p.id === btn.dataset.p).folders.push({ id: id('f'), name, lists: [] });
    if (a === 'add-list') h.projects.find(p => p.id === btn.dataset.p).folders.find(f => f.id === btn.dataset.f).lists.push({ id: id('l'), name });
    if (a === 'rename') for (const p of h.projects) { if (p.id === btn.dataset.id) p.name = name; for (const f of p.folders || []) { if (f.id === btn.dataset.id) f.name = name; } }
    await saveSetting('hierarchy', h); return render();
  }
  const li = e.target.closest('li'); if (!li) return;
  if (li.dataset.page) { S.page = li.dataset.page; render(); if (S.page === 'inbox') markRead(); return; }
  if ('list' in li.dataset) { S.page = 'hub'; S.listId = li.dataset.list || null; render(); }
}
async function saveSetting(key, value) { await api(`settings/${key}`, { method: 'PUT', body: { value } }); S.settings[key] = value; toast('Saved'); }

// ---------- hub views ----------
function renderHub() {
  const li = S.listId && !S.listId.includes(':') ? listInfo(S.listId) : null;
  const title = li ? li.l.name : S.listId ? (S.listId.startsWith('p:') ? H().projects.find(p => p.id === S.listId.slice(2))?.name : H().projects.flatMap(p => p.folders).find(f => f.id === S.listId.slice(2))?.name) : 'All events';
  const f = S.filters;
  $('#main').innerHTML = `
    <div class="top"><h2>${esc(title)}</h2>
      <div class="seg">${['list', 'board', 'calendar', 'weekly'].map(v => `<button data-view="${v}" class="${S.view === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div>
      <button class="btn" id="reload">↻</button>${canEdit() ? '<button class="btn primary" id="new">+ New event</button>' : ''}</div>
    <div class="filters">
      <input id="q" placeholder="Search events…" value="${esc(f.q)}">
      <select id="fs"><option value="">All statuses</option>${statuses().map(s => `<option value="${s.key}" ${f.status === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
      <select id="fa"><option value="">Everyone</option>${S.users.map(u => `<option value="${u.id}" ${f.assignee === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      <select id="ft"><option value="">All teams</option>${(S.settings.teams || []).map(t => `<option value="${t.id}" ${f.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <label class="sub"><input type="checkbox" id="fp" ${f.past ? 'checked' : ''}> Show past events</label>
    </div>
    <div class="content" id="view"></div>`;
  $('.seg').onclick = e => { const v = e.target.dataset.view; if (v) { S.view = v; renderHub(); } };
  $('#reload').onclick = async () => { await loadEvents(); renderHub(); toast('Refreshed'); };
  if ($('#new')) $('#new').onclick = () => openEvent(null);
  $('#q').oninput = e => { f.q = e.target.value; drawView(); };
  for (const [id, k] of [['#fs', 'status'], ['#fa', 'assignee'], ['#ft', 'team']]) $(id).onchange = e => { f[k] = e.target.value; drawView(); };
  $('#fp').onchange = e => { f.past = e.target.checked; drawView(); };
  drawView();
}
function drawView() { ({ list: viewList, board: viewBoard, calendar: viewCalendar, weekly: viewWeekly })[S.view]($('#view'), visibleEvents()); }

function salesCell(ev) {
  const sold = Number(ev.tickets_sold) || 0, cap = capTotal(ev);
  if (!ev.shopify_event_gid && !sold) return '<span class="sub">—</span>';
  const p = cap ? Math.round(sold / cap * 100) : null;
  return `<div><b>${sold}</b>${cap ? ` / ${cap}` : ''} pax ${p != null ? `<span class="pct ${p < 30 ? 'lo' : p < 70 ? 'mid' : 'hi'}">${p}%</span>` : ''}</div>${cap ? `<div class="bar"><i style="width:${Math.min(100, p)}%"></i></div>` : ''}`;
}
const statusPill = k => { const s = statusOf(k); return `<span class="pill"><span class="dot" style="background:${s.color}"></span>${esc(s.label)}</span>`; };
const avatars = ids => `<div class="avatars">${String(ids || '').split(',').filter(Boolean).map(id => `<span class="av" title="${esc(userName(id))}">${initials(userName(id))}</span>`).join('')}</div>`;
const dateRange = e => { const a = day(e.start_date), b = day(e.end_date); return a ? (b && b !== a ? `${fmtDate(a)} – ${fmtDate(b)}` : fmtDate(a)) : '<span class="sub">No date</span>'; };

function viewList(el, evs) {
  if (!evs.length) { el.innerHTML = `<div class="empty">No events here yet.${canEdit() ? ' Create one with “New event”' + (S.access.admin ? ' or use “Import from Shopify”.' : '.') : ''}</div>`; return; }
  const teamName = id => (S.settings.teams || []).find(t => t.id === id)?.name || '';
  const rows = statuses().map(s => { const g = evs.filter(e => e.status === s.key); if (!g.length) return ''; return `<tr class="group"><td colspan="8">${statusPill(s.key)} <span class="sub">${g.length}</span></td></tr>` + g.map(e => { const r = readiness(e); return `<tr class="click" data-id="${e.id}">
      <td><span class="code">${esc(e.event_code)}</span></td>
      <td><b>${esc(e.name)}</b>${e.name_fr ? `<div class="sub">${esc(e.name_fr)}</div>` : ''}<div class="sub">${esc(e.venue_name || '')}</div></td>
      <td>${esc(teamName(e.team_id))}</td><td>${dateRange(e)}</td><td>${salesCell(e)}</td>
      <td><span class="pct ${r.n === r.of ? 'hi' : r.n >= r.of / 2 ? 'mid' : 'lo'}">${r.n}/${r.of}</span></td>
      <td>${esc(e.listing_status || 'Not yet')}</td><td>${avatars(e.assignees)}</td></tr>`; }).join(''); }).join('');
  el.innerHTML = `<table class="grid"><thead><tr><th>Code</th><th>Event</th><th>Team</th><th>Event date</th><th>Tickets</th><th>Ready</th><th>Listing</th><th>Assignees</th></tr></thead><tbody>${rows}</tbody></table>`;
  el.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => openEvent(S.events.find(e => e.id === tr.dataset.id)));
}

function card(e) { const r = readiness(e); return `<div class="card" draggable="${canEdit()}" data-id="${e.id}"><div><b>${esc(e.name)}</b> <span class="code">${esc(e.event_code)}</span></div><div class="sub">${dateRange(e)}</div><div class="sub">${esc(e.venue_name || '')}</div>${salesCell(e)}<div style="display:flex;justify-content:space-between;align-items:center"><span class="pct ${r.n === r.of ? 'hi' : 'mid'}">${r.n}/${r.of} ready</span>${avatars(e.assignees)}</div></div>`; }
function viewBoard(el, evs) {
  el.innerHTML = `<div class="board">${statuses().map(s => { const g = evs.filter(e => e.status === s.key); return `<div class="col" data-status="${s.key}"><h4><span>${statusPill(s.key)}</span><span class="sub">${g.length}</span></h4>${g.map(card).join('')}</div>`; }).join('')}</div>`;
  el.querySelectorAll('.card').forEach(c => { c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)); c.ondragstart = ev => ev.dataTransfer.setData('text', c.dataset.id); });
  el.querySelectorAll('.col').forEach(col => {
    col.ondragover = ev => { ev.preventDefault(); col.classList.add('drop'); }; col.ondragleave = () => col.classList.remove('drop');
    col.ondrop = async ev => { ev.preventDefault(); col.classList.remove('drop'); const id = ev.dataTransfer.getData('text'); const e = S.events.find(x => x.id === id); if (!e || e.status === col.dataset.status) return;
      try { const upd = await api(`events/${id}`, { method: 'PUT', body: { status: col.dataset.status } }); Object.assign(e, upd); drawView(); toast(`Moved to ${statusOf(col.dataset.status).label}`); } catch (err) { toast(err.message, 6000); } };
  });
}

function viewCalendar(el, evs) {
  const base = S.calMonth || new Date(); const y = base.getFullYear(), m = base.getMonth();
  const first = new Date(y, m, 1); const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const byDay = {}; for (const e of evs) { const ss = sessions(e); const dates = ss.length ? [...new Set(ss.map(s => s.date))] : [day(e.start_date)].filter(Boolean); for (const d of dates) (byDay[d] ||= []).push(e); }
  const today = new Date().toISOString().slice(0, 10); let cells = '';
  for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    cells += `<div class="day ${d.getMonth() !== m ? 'out' : ''} ${k === today ? 'today' : ''}"><span class="n">${d.getDate()}</span>${(byDay[k] || []).map(e => `<span class="chip" data-id="${e.id}" style="border-left:3px solid ${statusOf(e.status).color}">${esc(e.name)}</span>`).join('')}</div>`; }
  el.innerHTML = `<div class="top" style="padding:0 0 12px;background:none;border:0"><h2>${first.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</h2><button class="btn" id="pm">‹</button><button class="btn" id="tm">Today</button><button class="btn" id="nm">›</button></div>
    <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div>`;
  $('#pm').onclick = () => { S.calMonth = new Date(y, m - 1, 1); drawView(); }; $('#nm').onclick = () => { S.calMonth = new Date(y, m + 1, 1); drawView(); }; $('#tm').onclick = () => { S.calMonth = null; drawView(); };
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)));
}

function isoWeek(dstr) { const d = new Date(`${dstr}T12:00:00`); const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { y: t.getUTCFullYear(), w: Math.ceil(((t - y0) / 864e5 + 1) / 7) }; }
function viewWeekly(el, evs) {
  const groups = {}; for (const e of evs) { const d = day(e.start_date); if (!d) continue; const { y, w } = isoWeek(d); (groups[`${y}-${String(w).padStart(2, '0')}`] ||= []).push(e); }
  const teamName = id => (S.settings.teams || []).find(t => t.id === id)?.name || 'No team';
  el.innerHTML = Object.keys(groups).sort().map(k => { const g = groups[k]; const teams = [...new Set(g.map(e => e.team_id))];
    return `<div class="week"><h4>Week ${+k.slice(5)} · ${k.slice(0, 4)} <span class="sub">${fmtDate(day(g[0].start_date))}</span></h4>${teams.map(t => `<div class="team"><div class="sub">${esc(teamName(t))} · ${g.filter(e => e.team_id === t).length}</div><div class="chips">${g.filter(e => e.team_id === t).map(e => `<span class="chip" data-id="${e.id}">${esc(e.name)}</span>`).join('')}</div></div>`).join('')}</div>`; }).join('') || '<div class="empty">No dated events.</div>';
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)));
}

// ---------- event drawer ----------
function openEvent(ev) {
  const isNew = !ev; const li = S.listId && !S.listId.includes(':') ? listInfo(S.listId) : null;
  const d = ev ? structuredClone(ev) : { status: statuses()[0]?.key, project_id: li?.p.id || H().projects[0]?.id, folder_id: li?.f.id, list_id: li?.l.id, team_id: S.settings.teams?.[0]?.id, sessions_json: '[]', readiness_json: '{}' };
  let tab = 'details', lang = 'en';
  const root = $('#drawer-root');
  const close = () => { root.innerHTML = ''; };
  const draw = () => {
    root.innerHTML = `<div class="overlay"><div class="drawer">
      <header><h3>${isNew ? 'New event' : `<span class="code">${esc(d.event_code)}</span> ${esc(d.name)}`}</h3>${!isNew && canEdit() ? '<button class="btn danger sm" id="arch">Archive</button>' : ''}<button class="btn" id="x">✕</button></header>
      <div class="body">
        <div class="chev">${statuses().map(s => `<button data-s="${s.key}" class="${d.status === s.key ? 'on' : ''}">${esc(s.label)}</button>`).join('')}</div>
        ${readyBlock()}
        <div class="tabs">${[['details', 'Details'], ['sessions', 'Sessions & sales'], ['subtasks', 'Subtasks'], ['activity', 'Activity']].map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}" ${isNew && k !== 'details' && k !== 'sessions' ? 'disabled' : ''}>${l}</button>`).join('')}</div>
        <div id="tabbody"></div>
      </div>
      <footer><span class="err" id="ferr"></span><button class="btn" id="cancel">Cancel</button>${canEdit() ? `<button class="btn primary" id="save">${isNew ? 'Create event' : 'Save'}</button>` : ''}</footer>
    </div></div>`;
    $('#x').onclick = $('#cancel').onclick = close;
    root.querySelector('.chev').onclick = e => { const k = e.target.dataset.s; if (k && canEdit()) { collect(); d.status = k; draw(); } };
    root.querySelector('.tabs').onclick = e => { const k = e.target.dataset.tab; if (k) { collect(); tab = k; draw(); } };
    root.querySelectorAll('[data-ready]').forEach(c => c.onchange = () => { const m = J(d.readiness_json, {}); m[c.dataset.ready] = c.checked; d.readiness_json = JSON.stringify(m); });
    if ($('#save')) $('#save').onclick = save;
    if ($('#arch')) $('#arch').onclick = async () => { await api(`events/${d.id}`, { method: 'DELETE' }); S.events = S.events.filter(e => e.id !== d.id); close(); drawView(); toast('Archived'); };
    ({ details: tabDetails, sessions: tabSessions, subtasks: tabSubtasks, activity: tabActivity })[tab]();
  };
  const readyBlock = () => { const r = readiness(d); const role = S.access.role; return `<div class="box" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between"><b>Readiness ${r.n}/${r.of}</b><div class="bar" style="width:160px;margin-top:6px"><i style="width:${r.of ? r.n / r.of * 100 : 0}%"></i></div></div><div class="ready" style="margin-top:8px">${r.items.map(it => it.type === 'manual'
    ? `<label><span class="${it.ok ? 'y' : ''}"><input type="checkbox" data-ready="${it.key}" ${it.ok ? 'checked' : ''} ${canEdit() && (S.access.admin || !it.owner_role || it.owner_role === role) ? '' : 'disabled'}> ${esc(it.label)} <span class="sub">${esc(it.owner_role || '')}</span></span></label>`
    : `<span class="${it.ok ? 'y' : ''}">${it.ok ? '✓' : '○'} ${esc(it.label)}</span>`).join('')}</div></div>`; };

  const F = (k, label, type = 'text', extra = '') => `<div class="f"><label>${label}</label>${type === 'textarea'
    ? `<textarea data-k="${k}" ${extra}>${esc(mval(d[k]))}</textarea>`
    : `<input data-k="${k}" type="${type}" value="${esc(type === 'date' ? day(d[k]) : mval(d[k]))}" ${extra}>`}</div>`;
  const sel = (k, label, opts) => `<div class="f"><label>${label}</label><select data-k="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(d[k] ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  function collect() {
    $('#drawer-root').querySelectorAll('[data-k]').forEach(i => { const k = i.dataset.k; d[k] = i.type === 'number' ? (i.value === '' ? '' : Number(i.value)) : i.value; });
    const as = $('#drawer-root').querySelectorAll('[data-assignee]'); if (as.length) d.assignees = [...as].filter(c => c.checked).map(c => c.dataset.assignee).join(',');
  }

  function tabDetails() {
    const projects = H().projects; const p = projects.find(x => x.id === d.project_id) || projects[0]; const folders = p?.folders || []; const fo = folders.find(x => x.id === d.folder_id) || folders[0];
    const tax = S.settings.provinces_tax || {};
    $('#tabbody').innerHTML = `<div class="cards">
      <div class="box"><h5>Event <span class="lang">${['en', 'fr'].map(l => `<button data-lang="${l}" class="${lang === l ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</span></h5>
        ${lang === 'en' ? F('name', 'Event name (English)') + F('description_en', 'Description (English)', 'textarea') : F('name_fr', 'Nom de l’événement (français)') + F('description_fr', 'Description (français)', 'textarea')}
        <div class="row">${sel('project_id', 'Project', projects.map(x => [x.id, x.name]))}${sel('folder_id', 'Folder', folders.map(x => [x.id, x.name]))}${sel('list_id', 'List', (fo?.lists || []).map(x => [x.id, x.name]))}</div>
        <div class="row">${sel('team_id', 'Team', (S.settings.teams || []).map(t => [t.id, t.name]))}${sel('priority', 'Priority', [['', '—'], ['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']])}${sel('listing_status', 'Listing', [['Not yet', 'Not yet'], ['In progress', 'In progress'], ['Listed', 'Listed']])}</div>
        <div class="f"><label>Assignees</label><div class="multi">${S.users.map(u => `<label><input type="checkbox" data-assignee="${u.id}" ${String(d.assignees || '').split(',').includes(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('')}</div></div>
      </div>
      <div class="box"><h5>When</h5><div class="row">${F('start_date', 'Start date', 'date')}${F('end_date', 'End date', 'date')}</div>${F('capacity', 'Capacity per session', 'number', 'min="0"')}<div class="hint">Sessions, times and tickets sold are on the “Sessions & sales” tab.</div></div>
      <div class="box"><h5>Where <span class="sub">sent to customers</span></h5>
        <div class="f"><label>Pick a venue from the archive</label><select id="venuepick"><option value="">— choose or type a new venue below —</option>${S.venues.map(v => `<option value="${v.id}" ${d.venue_id === v.id ? 'selected' : ''}>${esc(v.name)} · ${esc(v.city || '')}</option>`).join('')}</select></div>
        ${F('venue_name', 'Venue name')}${F('venue_address', 'Venue address')}
        <div class="row">${F('city', 'City')}${sel('province', 'Province', [['', '—'], ...Object.keys(tax).map(k => [k, k])])}${F('postal_code', 'Postal code', 'text', 'placeholder="K7P 0K1"')}</div>
        <span id="pcmsg" class="hint"></span>${F('maps_link', 'Google Maps link')}</div>
      <div class="box"><h5>Venue cost & contact</h5>
        <div class="row">${F('venue_cost', 'Venue cost (CAD, before tax)', 'number', 'min="0" step="0.01"')}${F('tax_amount', 'Tax (CAD)', 'number', 'min="0" step="0.01"')}</div>
        <div class="hint" id="taxhint"></div>${F('venue_cost_details', 'Cost details', 'textarea', 'placeholder="350 rent + 100 deposit, 2 days"')}
        <div class="row"><div class="f"><label>Venue contact name</label><input id="vc_name" value="${esc(S.venues.find(v => v.id === d.venue_id)?.contact_name || '')}"></div><div class="f"><label>Email</label><input id="vc_email" value="${esc(S.venues.find(v => v.id === d.venue_id)?.contact_email || '')}"></div><div class="f"><label>Phone</label><input id="vc_phone" value="${esc(S.venues.find(v => v.id === d.venue_id)?.contact_phone || '')}"></div></div>
        <div class="hint">Saved to the venue archive and to GHL as a contact tagged “venue contact”.</div></div>
      <div class="box"><h5>Notes & links</h5>${F('venue_notes', 'Venue notes', 'textarea')}${F('event_link', 'Event link')}${F('global_link', 'Global link')}${F('drive_folder_url', 'Google Drive folder (files)')}</div>
      <div class="box"><h5>Shopify</h5><div class="f"><label>Linked Shopify events (one per session slot)</label><textarea data-k="shopify_event_gid" placeholder="gid://shopify/Metaobject/…, gid://shopify/Metaobject/…">${esc(d.shopify_event_gid || '')}</textarea></div>
        <button class="btn sm" id="pickshop">Choose from Shopify events…</button><div id="shoplist"></div>
        <div class="hint">Linking lets the Task Hub count tickets per session from real Shopify orders.</div></div>
    </div>`;
    const tb = $('#tabbody');
    tb.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { collect(); lang = b.dataset.lang; tabDetails(); });
    tb.querySelector('[data-k="project_id"]').onchange = () => { collect(); d.folder_id = ''; d.list_id = ''; tabDetails(); };
    tb.querySelector('[data-k="folder_id"]').onchange = () => { collect(); d.list_id = ''; tabDetails(); };
    $('#venuepick').onchange = e => { const v = S.venues.find(x => x.id === e.target.value); if (!v) return; collect(); Object.assign(d, { venue_id: v.id, venue_name: v.name, venue_address: v.address, city: v.city, province: v.province, postal_code: v.postal_code, maps_link: v.maps_link }); if (!d.capacity && v.capacity) d.capacity = v.capacity; tabDetails(); };
    const taxCalc = () => { const prov = tb.querySelector('[data-k="province"]').value; const t = tax[prov]; const cost = Number(tb.querySelector('[data-k="venue_cost"]').value || 0);
      $('#taxhint').textContent = t ? `${prov}: ${t.type} ${t.rate}% → $${(cost * t.rate / 100).toFixed(2)}` : 'Pick a province to calculate tax.';
      if (t) { const ti = tb.querySelector('[data-k="tax_amount"]'); if (!ti.dataset.touched) ti.value = (cost * t.rate / 100).toFixed(2); d.tax_type = t.type; } };
    tb.querySelector('[data-k="venue_cost"]').oninput = taxCalc; tb.querySelector('[data-k="province"]').onchange = taxCalc; tb.querySelector('[data-k="tax_amount"]').oninput = e => e.target.dataset.touched = 1; taxCalc();
    const pcCheck = () => { const v = tb.querySelector('[data-k="postal_code"]').value.trim(); $('#pcmsg').innerHTML = !v ? '' : /^[A-Z]\d[A-Z]\s?\d[A-Z]\d$/i.test(v) ? '<span class="okt">✓ Postal code format looks good</span>' : '<span class="err">Postal code should look like A1A 1A1</span>'; };
    tb.querySelector('[data-k="postal_code"]').oninput = pcCheck; pcCheck();
    $('#pickshop').onclick = async () => { $('#shoplist').innerHTML = '<p class="sub">Loading Shopify events…</p>'; S.shopifyEvents ||= await api('shopify-events');
      $('#shoplist').innerHTML = `<select id="shopsel" class="f" style="width:100%;margin-top:6px"><option value="">— choose —</option>${S.shopifyEvents.map(e => `<option value="${e.gids.join(',')}">${esc(e.venue_address?.split(',').slice(0, 2).join(','))} · ${e.first}${e.last !== e.first ? ' → ' + e.last : ''} · ${e.sessions.length} sessions · ${e.sold} sold${e.linked ? ' (linked)' : ''}</option>`).join('')}</select>`;
      $('#shopsel').onchange = ev => { tb.querySelector('[data-k="shopify_event_gid"]').value = ev.target.value; }; };
  }

  async function tabSessions() {
    const ss = sessions(d);
    $('#tabbody').innerHTML = `<div class="box"><h5 style="display:flex;justify-content:space-between">Sessions ${!isNew && d.shopify_event_gid ? '<button class="btn sm" id="rs">↻ Refresh sales from Shopify</button>' : ''}</h5>
      <table class="grid"><thead><tr><th>Date</th><th>Time</th><th>Capacity</th><th>Sold</th><th>%</th><th></th></tr></thead><tbody>${ss.map((s, i) => { const cap = Number(s.capacity) || Number(d.capacity) || 0; const p = cap ? Math.round((s.sold || 0) / cap * 100) : null; return `<tr>
        <td><input type="date" data-s="${i}" data-f="date" value="${esc(s.date)}"></td><td><input data-s="${i}" data-f="time" value="${esc(s.time)}" placeholder="10:00 AM"></td>
        <td><input type="number" min="0" data-s="${i}" data-f="capacity" value="${esc(s.capacity ?? '')}" placeholder="${esc(d.capacity || '')}" style="width:80px"></td>
        <td><b>${s.sold || 0}</b>${s.from_shopify ? ' <span class="sub">from Shopify</span>' : ''}</td><td>${p != null ? `<span class="pct ${p < 30 ? 'lo' : p < 70 ? 'mid' : 'hi'}">${p}%</span>` : ''}</td>
        <td>${canEdit() ? `<button class="btn sm danger" data-del="${i}">✕</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="6" class="sub">No sessions yet.</td></tr>'}</tbody></table>
      ${canEdit() ? '<button class="btn sm" id="addsess" style="margin-top:8px">+ Add session</button>' : ''}
      <p class="sub">Total sold: <b>${Number(d.tickets_sold) || 0}</b>${capTotal(d) ? ` of ${capTotal(d)}` : ''}. Counts come from paid Shopify orders; refunds and cancellations are taken off automatically.</p></div>
      <div class="box" style="margin-top:12px"><h5>Bookings</h5><div id="bk" class="sub">${!isNew && d.shopify_event_gid ? 'Loading…' : 'Link a Shopify event on the Details tab to see bookings.'}</div></div>`;
    const tb = $('#tabbody'); const write = () => { d.sessions_json = JSON.stringify(ss); };
    tb.querySelectorAll('[data-s]').forEach(i => i.onchange = () => { const s = ss[i.dataset.s]; s[i.dataset.f] = i.dataset.f === 'capacity' ? (i.value === '' ? null : Number(i.value)) : i.value; write(); });
    tb.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { ss.splice(+b.dataset.del, 1); write(); tabSessions(); });
    if ($('#addsess')) $('#addsess').onclick = () => { ss.push({ date: day(d.start_date) || '', time: '', capacity: null, sold: 0 }); write(); tabSessions(); };
    if ($('#rs')) $('#rs').onclick = async () => { $('#rs').textContent = 'Refreshing…'; const upd = await api(`events/${d.id}/refresh-sales`, { method: 'POST' }); Object.assign(d, upd); Object.assign(S.events.find(e => e.id === d.id) || {}, upd); tabSessions(); toast('Sales refreshed'); };
    if (!isNew && d.shopify_event_gid) { const b = await api(`events/${d.id}/bookings`); $('#bk').innerHTML = b.length ? `<table class="grid"><thead><tr><th>Order</th><th>Customer</th><th>Session</th><th>Tickets</th><th>Option</th><th>Paid</th><th>Status</th></tr></thead><tbody>${b.sort((x, y) => String(x.date_key + x.time_label).localeCompare(y.date_key + y.time_label)).map(x => `<tr><td>${esc(x.order_name)}</td><td>${esc(x.customer_name)}<div class="sub">${esc(x.customer_email)}</div></td><td>${esc(x.date_key)} ${esc(x.time_label)}</td><td>${x.qty}${x.refunded_qty ? ` <span class="sub">(${x.refunded_qty} refunded)</span>` : ''}</td><td>${esc(x.lamp_type)}</td><td>$${Number(mval(x.amount) || 0).toFixed(2)}</td><td>${esc(x.status)}</td></tr>`).join('')}</tbody></table>` : 'No bookings yet.'; }
  }

  async function tabSubtasks() {
    $('#tabbody').innerHTML = '<p class="sub">Loading…</p>';
    const list = await api(`subtasks?event_id=${d.id}`);
    const drawS = () => { $('#tabbody').innerHTML = `<div class="box">${list.map(t => `<div style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #f1f5f9">
        <input type="checkbox" data-done="${t.id}" ${t.done === 'true' ? 'checked' : ''} ${canEdit() ? '' : 'disabled'}><span style="flex:1;${t.done === 'true' ? 'text-decoration:line-through;color:#94a3b8' : ''}">${esc(t.title)}</span>
        <span class="sub">${t.assignee ? esc(userName(t.assignee)) : ''} ${t.due_date ? '· due ' + esc(day(t.due_date)) : ''}</span>${canEdit() ? `<button class="btn sm danger" data-rm="${t.id}">✕</button>` : ''}</div>`).join('') || '<p class="sub">No subtasks yet.</p>'}
      ${canEdit() ? `<div class="row" style="margin-top:10px"><input id="st_t" placeholder="Add a subtask…" class="f" style="flex:3;border:1px solid var(--line);border-radius:8px;padding:7px"><select id="st_a" style="border:1px solid var(--line);border-radius:8px"><option value="">Assignee</option>${S.users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><input id="st_d" type="date" style="border:1px solid var(--line);border-radius:8px"><button class="btn primary" id="st_add">Add</button></div>` : ''}</div>`;
      const tb = $('#tabbody');
      tb.querySelectorAll('[data-done]').forEach(c => c.onchange = async () => { const t = list.find(x => x.id === c.dataset.done); t.done = String(c.checked); await api(`subtasks/${t.id}`, { method: 'PUT', body: { done: t.done } }); drawS(); });
      tb.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { await api(`subtasks/${b.dataset.rm}`, { method: 'DELETE' }); list.splice(list.findIndex(x => x.id === b.dataset.rm), 1); drawS(); });
      if ($('#st_add')) $('#st_add').onclick = async () => { const title = $('#st_t').value.trim(); if (!title) return; const t = await api('subtasks', { method: 'POST', body: { title, event_id: d.id, assignee: $('#st_a').value, due_date: $('#st_d').value || undefined, sort_order: list.length } }); list.push(t); drawS(); }; };
    drawS();
  }

  async function tabActivity() {
    $('#tabbody').innerHTML = '<p class="sub">Loading…</p>';
    const items = await api(`activity?event_id=${d.id}`);
    $('#tabbody').innerHTML = `<div class="box"><div class="f"><label>Comment</label><textarea id="cm" placeholder="Write an update… use the Mention list to notify someone"></textarea></div>
      <div class="row"><select id="mention"><option value="">@ Mention someone</option>${S.users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button class="btn primary" id="post">Post</button></div><div class="multi" id="mlist" style="margin-top:6px"></div></div>
      <div style="margin-top:14px">${items.map(a => `<div class="act"><b>${esc(a.author_name)}</b> <span class="t">${new Date(a.created_at).toLocaleString('en-CA')}</span><p>${esc(a.type === 'comment' ? a.body : a.summary)}</p></div>`).join('') || '<p class="sub">No activity yet.</p>'}</div>`;
    const mentions = new Set();
    $('#mention').onchange = e => { if (e.target.value) { mentions.add(e.target.value); $('#cm').value += ` @${userName(e.target.value)} `; $('#mlist').innerHTML = [...mentions].map(id => `<label>@${esc(userName(id))}</label>`).join(''); e.target.value = ''; } };
    $('#post').onclick = async () => { const body = $('#cm').value.trim(); if (!body) return; await api('activity', { method: 'POST', body: { event_id: d.id, body, mentions: [...mentions] } }); toast('Posted'); tabActivity(); };
  }

  async function save() {
    collect(); $('#ferr').textContent = '';
    const out = { ...d };
    for (const k of ['venue_cost', 'tax_amount']) out[k] = money(mval(out[k]));
    for (const k of ['capacity']) out[k] = out[k] === '' ? undefined : Number(out[k]);
    for (const k of ['start_date', 'end_date']) out[k] = day(out[k]) || undefined;
    delete out._updated; delete out.id;
    Object.keys(out).forEach(k => (out[k] === undefined) && delete out[k]);
    try {
      $('#save').disabled = true;
      const vc = { name: out.venue_name, address: out.venue_address, city: out.city, province: out.province, postal_code: out.postal_code, maps_link: out.maps_link, capacity: out.capacity, contact_name: $('#vc_name')?.value, contact_email: $('#vc_email')?.value, contact_phone: $('#vc_phone')?.value };
      if (out.venue_name && $('#vc_name')) {
        const v = out.venue_id ? await api(`venues/${out.venue_id}`, { method: 'PUT', body: vc }) : await api('venues', { method: 'POST', body: { ...vc, times_used: 1 } });
        out.venue_id = v.id; if (v.ghl_contact_id) out.venue_contact_id = v.ghl_contact_id; await loadVenues();
      }
      const saved = isNew ? await api('events', { method: 'POST', body: out }) : await api(`events/${d.id}`, { method: 'PUT', body: out });
      const i = S.events.findIndex(e => e.id === saved.id); if (i >= 0) S.events[i] = saved; else S.events.push(saved);
      toast(isNew ? `Created ${saved.event_code}` : 'Saved'); close(); render();
    } catch (e) { $('#ferr').textContent = e.message; $('#save').disabled = false; }
  }
  draw();
}

// ---------- inbox ----------
function renderInbox() {
  $('#main').innerHTML = `<div class="top"><h2>Inbox</h2><button class="btn" id="ir">↻</button></div><div class="content page">${S.inbox.map(a => `<div class="act" data-ev="${a.event_id}" style="cursor:pointer;background:${a.unread ? '#eef2ff' : 'transparent'};padding:8px 12px;border-radius:8px;margin-bottom:6px"><b>${esc(a.summary)}</b> <span class="t">${new Date(a.created_at).toLocaleString('en-CA')}</span>${a.type === 'comment' ? `<p>${esc(a.body)}</p>` : ''}</div>`).join('') || '<div class="empty">Nothing yet. Mentions, assignments and status changes on your events show up here.</div>'}</div>`;
  $('#ir').onclick = async () => { await loadInbox(); renderInbox(); };
  $('#main').querySelectorAll('[data-ev]').forEach(x => x.onclick = () => { const e = S.events.find(ev => ev.id === x.dataset.ev); if (e) openEvent(e); });
}
async function markRead() { const ids = S.inbox.filter(i => i.unread).map(i => i.id); if (!ids.length) return; await api('inbox', { method: 'POST', body: { ids } }).catch(() => {}); S.inbox.forEach(i => i.unread = false); }

// ---------- generic record pages ----------
function recordPage({ title, rows, cols, fields, endpoint, reload, empty }) {
  $('#main').innerHTML = `<div class="top"><h2>${title}</h2>${canEdit() ? '<button class="btn primary" id="add">+ Add</button>' : ''}</div><div class="content page">
    ${rows.length ? `<table class="grid"><thead><tr>${cols.map(c => `<th>${c[1]}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="click" data-id="${r.id}">${cols.map(c => `<td>${c[2] ? c[2](r) : esc(mval(r[c[0]]))}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<div class="empty">${empty}</div>`}</div>`;
  const edit = r => { const d = r ? { ...r } : {}; $('#drawer-root').innerHTML = `<div class="overlay"><div class="drawer" style="width:min(560px,100%)"><header><h3>${r ? 'Edit' : 'Add'}</h3><button class="btn" id="x">✕</button></header><div class="body">${fields.map(([k, l, t, opts]) => `<div class="f"><label>${l}</label>${t === 'select' ? `<select data-k="${k}">${opts.map(o => `<option ${String(d[k] ?? '') === o ? 'selected' : ''}>${o}</option>`).join('')}</select>` : t === 'textarea' ? `<textarea data-k="${k}">${esc(mval(d[k]))}</textarea>` : `<input data-k="${k}" type="${t || 'text'}" value="${esc(t === 'date' ? day(d[k]) : mval(d[k]))}">`}</div>`).join('')}</div>
    <footer><span class="err" id="ferr"></span>${r && canEdit() ? '<button class="btn danger" id="del">Delete</button>' : ''}<button class="btn" id="c">Cancel</button>${canEdit() ? '<button class="btn primary" id="s">Save</button>' : ''}</footer></div></div>`;
    const close = () => $('#drawer-root').innerHTML = ''; $('#x').onclick = $('#c').onclick = close;
    if ($('#del')) $('#del').onclick = async () => { await api(`${endpoint}/${r.id}`, { method: 'DELETE' }); close(); await reload(); };
    if ($('#s')) $('#s').onclick = async () => { const body = {}; $('#drawer-root').querySelectorAll('[data-k]').forEach(i => { const f = fields.find(x => x[0] === i.dataset.k); body[i.dataset.k] = f[2] === 'number' ? (i.value === '' ? undefined : Number(i.value)) : f[2] === 'money' ? money(i.value) : i.value || undefined; });
      Object.keys(body).forEach(k => body[k] === undefined && delete body[k]);
      try { await api(r ? `${endpoint}/${r.id}` : endpoint, { method: r ? 'PUT' : 'POST', body }); close(); await reload(); toast('Saved'); } catch (e) { $('#ferr').textContent = e.message; } }; };
  if ($('#add')) $('#add').onclick = () => edit(null);
  $('#main').querySelectorAll('tr.click').forEach(tr => tr.onclick = () => edit(rows.find(r => r.id === tr.dataset.id)));
}
const PROV = ['', 'AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
function renderVenues() {
  recordPage({ title: 'Venue archive', rows: S.venues.sort((a, b) => String(a.city).localeCompare(String(b.city))), endpoint: 'venues', empty: 'Venues are added here automatically when you save an event with a venue.',
    reload: async () => { await loadVenues(); renderVenues(); },
    cols: [['name', 'Venue'], ['city', 'City'], ['province', 'Prov.'], ['capacity', 'Capacity'], ['typical_cost', 'Typical cost', r => mval(r.typical_cost) ? `$${mval(r.typical_cost)}` : ''], ['contact_name', 'Contact', r => `${esc(r.contact_name || '')}<div class="sub">${esc(r.contact_email || '')} ${esc(r.contact_phone || '')}</div>`], ['ghl_contact_id', 'In GHL', r => r.ghl_contact_id ? '✓' : '']],
    fields: [['name', 'Venue name'], ['address', 'Address'], ['city', 'City'], ['province', 'Province', 'select', PROV], ['postal_code', 'Postal code'], ['maps_link', 'Google Maps link'], ['capacity', 'Room capacity', 'number'], ['typical_cost', 'Typical cost (CAD)', 'money'], ['contact_name', 'Contact name'], ['contact_email', 'Contact email', 'email'], ['contact_phone', 'Contact phone'], ['notes', 'Notes', 'textarea']] });
}
async function renderLocations() {
  S.locations = await api('locations').catch(() => []);
  recordPage({ title: 'Recommended locations', rows: S.locations.sort((a, b) => (b.score || 0) - (a.score || 0)), endpoint: 'locations', empty: 'Suggest cities for future pop-ups here.',
    reload: renderLocations,
    cols: [['city', 'City'], ['province', 'Prov.'], ['status', 'Status'], ['score', 'Score'], ['notes', 'Notes'], ['suggested_by', 'Suggested by', r => esc(userName(r.suggested_by))]],
    fields: [['city', 'City'], ['province', 'Province', 'select', PROV], ['status', 'Status', 'select', ['suggested', 'approved', 'scheduled', 'rejected']], ['score', 'Score (1–10)', 'number'], ['notes', 'Notes', 'textarea'], ['suggested_by', 'Suggested by (user ID)']] });
}

// ---------- import from Shopify ----------
async function renderImport() {
  $('#main').innerHTML = '<div class="top"><h2>Import from Shopify</h2></div><div class="content page"><p class="sub">Loading Shopify events from bookings…</p></div>';
  S.shopifyEvents = await api('shopify-events');
  const today = new Date().toISOString().slice(0, 10);
  const list = S.shopifyEvents.filter(e => !e.linked && (e.last || '') >= today);
  $('#main').innerHTML = `<div class="top"><h2>Import from Shopify</h2><button class="btn primary" id="imp">Import selected</button></div><div class="content page">
    <p class="sub">Upcoming pop-ups from Shopify that aren't in the Task Hub yet. Shopify sessions at the same venue within 3 days are grouped into one pop-up. Importing creates an event in Events → year → month, linked to all its Shopify sessions so tickets are counted per session.</p>
    <table class="grid"><thead><tr><th><input type="checkbox" id="all"></th><th>Venue</th><th>Dates</th><th>Sessions</th><th>Sold</th><th>Products</th></tr></thead><tbody>${list.map(e => `<tr><td><input type="checkbox" data-gid="${e.id}"></td><td>${esc(e.venue_address || e.products[0])}</td><td>${e.first}${e.last !== e.first ? ' → ' + e.last : ''}</td><td>${e.sessions.map(s => `${s.date} ${s.time} <b>${s.sold}</b>`).join('<br>')}</td><td><b>${e.sold}</b></td><td class="sub">${e.products.map(esc).join('<br>')}</td></tr>`).join('') || '<tr><td colspan="6" class="sub">Everything upcoming is already imported.</td></tr>'}</tbody></table></div>`;
  $('#all').onchange = e => $('#main').querySelectorAll('[data-gid]').forEach(c => c.checked = e.target.checked);
  $('#imp').onclick = async () => { const gids = [...$('#main').querySelectorAll('[data-gid]:checked')].map(c => c.dataset.gid); if (!gids.length) return toast('Select events first');
    $('#imp').textContent = `Importing ${gids.length}…`; $('#imp').disabled = true;
    let done = 0; for (let i = 0; i < gids.length; i += 5) { const r = await api('shopify-import', { method: 'POST', body: { ids: gids.slice(i, i + 5) } }); done += r.created; $('#imp').textContent = `Imported ${done}/${gids.length}…`; }
    const b = await api('bootstrap'); S.settings = b.settings; await loadEvents(); S.shopifyEvents = null; toast(`Imported ${done} events`); S.page = 'hub'; S.listId = null; render(); };
}

// ---------- settings ----------
function renderSettings() {
  const st = S.settings; const tableEditor = (key, title, cols, hint = '') => {
    const rows = structuredClone(st[key] || []);
    return { key, rows, html: () => `<div class="settings-sec"><h3>${title}</h3>${hint ? `<p class="sub">${hint}</p>` : ''}<table><thead><tr>${cols.map(c => `<th class="sub" style="text-align:left">${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map((r, i) => `<tr>${cols.map(c => `<td>${c[2] ? `<select data-t="${key}" data-i="${i}" data-c="${c[0]}">${c[2].map(o => `<option ${String(r[c[0]] ?? '') === String(o) ? 'selected' : ''}>${o}</option>`).join('')}</select>` : `<input data-t="${key}" data-i="${i}" data-c="${c[0]}" value="${esc(r[c[0]] ?? '')}" ${c[0] === 'color' ? 'type="color"' : ''}>`}</td>`).join('')}<td style="white-space:nowrap"><button class="btn sm" data-up="${key}:${i}">↑</button><button class="btn sm danger" data-rm="${key}:${i}">✕</button></td></tr>`).join('')}</tbody></table>
      <button class="btn sm" data-add="${key}">+ Add row</button> <button class="btn sm primary" data-save="${key}">Save ${title.toLowerCase()}</button></div>` };
  };
  const fieldKeys = ['start_date', 'end_date', 'sessions_json', 'capacity', 'venue_name', 'venue_address', 'postal_code', 'venue_cost', 'venue_contact_id', 'event_link', 'global_link', 'description_en', 'description_fr', 'name_fr'];
  const statusKeys = statuses().map(s => s.key); const roleKeys = ['', ...(st.roles || []).map(r => r.key)];
  const eds = [
    tableEditor('statuses', 'Stages', [['key', 'Key'], ['label', 'Label (EN)'], ['label_fr', 'Label (FR)'], ['color', 'Colour']], 'Order here is the order on the board. Keep keys stable once events use them.'),
    tableEditor('readiness', 'Readiness checklist', [['key', 'Key'], ['label', 'Label'], ['type', 'Type', ['auto', 'manual']], ['check', 'Auto: field', ['', ...fieldKeys]], ['owner_role', 'Manual: owner role', roleKeys]]),
    tableEditor('required_from', 'Required fields by stage', [['field', 'Field', fieldKeys], ['status', 'Required from stage', statusKeys]]),
    tableEditor('teams', 'Teams', [['id', 'ID'], ['name', 'Name']], 'Add teams later to split boards (e.g. Ontario, Quebec).'),
    tableEditor('roles', 'Roles', [['key', 'Key'], ['label', 'Label']]),
  ];
  const perms = structuredClone(st.permissions || { users: {} }); const projects = H().projects;
  const taxes = structuredClone(st.provinces_tax || {});
  const draw = () => {
    $('#main').innerHTML = `<div class="top"><h2>Settings</h2></div><div class="content page">${eds.map(e => e.html()).join('')}
      <div class="settings-sec"><h3>Permissions</h3><p class="sub">GHL admins always have full access. Everyone else needs a row here. ${S.users.length <= 1 ? '<br><b>Tip:</b> to list your GHL users here, add the “View Users” permission to the Playground token in GHL → Settings → Private Integrations.' : ''}</p>
        <table><thead><tr><th class="sub" style="text-align:left">User</th><th class="sub">Access</th><th class="sub">Role</th><th class="sub">Projects</th><th class="sub">Can edit</th></tr></thead><tbody>${S.users.map(u => { const p = perms.users[u.id]; return `<tr><td>${esc(u.name)}<div class="sub">${esc(u.email || '')}</div></td>
          <td><select data-p="${u.id}" data-c="on"><option value="">No access</option><option value="1" ${p ? 'selected' : ''}>Has access</option></select></td>
          <td><select data-p="${u.id}" data-c="role">${roleKeys.map(r => `<option ${p?.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
          <td><div class="multi"><label><input type="checkbox" data-p="${u.id}" data-proj="*" ${p?.projects?.includes('*') ? 'checked' : ''}> All</label>${projects.map(pr => `<label><input type="checkbox" data-p="${u.id}" data-proj="${pr.id}" ${p?.projects?.includes(pr.id) ? 'checked' : ''}> ${esc(pr.name)}</label>`).join('')}</div></td>
          <td><input type="checkbox" data-p="${u.id}" data-c="can_edit" ${p?.can_edit ? 'checked' : ''}></td></tr>`; }).join('')}</tbody></table>
        <button class="btn sm primary" id="savep">Save permissions</button></div>
      <div class="settings-sec"><h3>Sales tax by province</h3><table><tbody>${Object.entries(taxes).map(([k, v]) => `<tr><td><b>${k}</b></td><td><input data-tax="${k}" data-c="type" value="${esc(v.type)}"></td><td><input type="number" step="0.001" data-tax="${k}" data-c="rate" value="${v.rate}"> %</td></tr>`).join('')}</tbody></table><button class="btn sm primary" id="savetax">Save tax rates</button></div></div>`;
    const m = $('#main');
    m.querySelectorAll('[data-t]').forEach(i => i.onchange = () => { const e = eds.find(x => x.key === i.dataset.t); e.rows[+i.dataset.i][i.dataset.c] = i.value; });
    m.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { eds.find(x => x.key === b.dataset.add).rows.push({}); draw(); });
    m.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.rm.split(':'); eds.find(x => x.key === k).rows.splice(+i, 1); draw(); });
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.up.split(':'); const r = eds.find(x => x.key === k).rows; if (+i > 0) [r[i - 1], r[i]] = [r[i], r[i - 1]]; draw(); });
    m.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => { const e = eds.find(x => x.key === b.dataset.save); await saveSetting(e.key, e.rows.filter(r => Object.values(r).some(Boolean))); });
    $('#savep').onclick = async () => { const users = {};
      for (const u of S.users) { if (!m.querySelector(`[data-p="${u.id}"][data-c="on"]`).value) continue;
        users[u.id] = { name: u.name, email: u.email, role: m.querySelector(`[data-p="${u.id}"][data-c="role"]`).value, can_edit: m.querySelector(`[data-p="${u.id}"][data-c="can_edit"]`).checked, projects: [...m.querySelectorAll(`[data-p="${u.id}"][data-proj]:checked`)].map(c => c.dataset.proj) }; }
      await saveSetting('permissions', { users }); };
    $('#savetax').onclick = async () => { m.querySelectorAll('[data-tax]').forEach(i => { taxes[i.dataset.tax][i.dataset.c] = i.dataset.c === 'rate' ? Number(i.value) : i.value; }); await saveSetting('provinces_tax', taxes); };
  };
  draw();
}

boot();
