// Task Hub — Canada (ClickUp-style, matching the US Task Hub). Runs inside GHL or behind Netlify team login.
const S = { token: null, user: null, access: null, settings: {}, users: [], events: [], venues: [], inbox: [], open: {},
  alerts: [], drive: false, page: 'hub', view: 'list', listId: null, collapsed: false, calMonth: null, shopifyEvents: null,
  f: { q: '', assignee: '', priority: '', team: '', from: '', to: '', past: false } };
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = (m, ms = 3500) => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms); };
const money = v => ({ currency: 'default', value: Number(v || 0) });
const mval = v => v == null ? '' : typeof v === 'object' ? (v.value ?? '') : v;
const day = v => !v ? '' : typeof v === 'number' ? new Date(v).toISOString().slice(0, 10) : String(v).slice(0, 10);
const J = (s, f) => { try { return s ? JSON.parse(s) : f; } catch { return f; } };
const initials = n => String(n || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('');
const userName = id => S.users.find(u => u.id === id)?.name || id;
const dt = d => new Date(`${day(d)}T12:00:00`);
const fmt = (d, o) => d ? dt(d).toLocaleDateString('en-CA', o) : '';
const today = () => new Date().toISOString().slice(0, 10);
const uid = p => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const LIST_COLORS = ['#ef4444', '#8b5cf6', '#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#64748b'];

async function api(path, opts = {}) {
  const r = await fetch(`/api/hub/${path}`, { ...opts, headers: { 'content-type': 'application/json', ...(S.token ? { authorization: `Bearer ${S.token}` } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}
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
    Object.assign(S, { user: b.user, access: b.access, settings: b.settings, users: b.users, alerts: b.alerts || [], drive: !!b.drive });
    $('#boot-msg').textContent = 'Loading events…';
    await Promise.all([loadEvents(), loadInbox(), loadVenues()]);
    for (const p of H().projects) S.open[p.id] = true;
    render();
  } catch (e) { $('#app').innerHTML = `<div class="boot"><b>Task Hub</b><p>${esc(e.message)}</p></div>`; }
}
const loadEvents = async () => { S.events = await api('events'); };
const loadInbox = async () => { S.inbox = await api('inbox').catch(() => []); };
const loadVenues = async () => { S.venues = await api('venues').catch(() => []); };
const loadAlerts = async () => { S.alerts = await api('alerts').catch(() => S.alerts); };
const alertsOf = e => S.alerts.filter(a => a.status === 'open' && (a.event_id === e.id || a.other_event_id === e.id || (e.parent_id && a.event_id === e.parent_id)));

// ---------- settings helpers ----------
const statuses = () => S.settings.statuses || [];
const statusOf = k => statuses().find(s => s.key === k) || { key: k, label: k || '—', color: '#94a3b8' };
const H = () => S.settings.hierarchy || { projects: [] };
const teamName = id => (S.settings.teams || []).find(t => t.id === id)?.name || '';
const canEdit = () => S.access?.canEdit;
function findNode(id) {
  for (const p of H().projects) { if (p.id === id) return { type: 'project', node: p };
    for (const f of p.folders || []) { if (f.id === id) return { type: 'folder', node: f, p };
      for (const l of f.lists || []) if (l.id === id) return { type: 'list', node: l, p, f }; } }
  return null;
}
const sessions = ev => J(ev.sessions_json, []);
const kids = e => S.events.filter(x => x.parent_id === e.id);
const wtype = k => (S.settings.workshop_types || []).find(t => t.key === k) || { key: k, label: k, color: '#64748b' };
const capTotal = ev => sessions(ev).reduce((a, s) => a + (Number(s.capacity) || Number(ev.capacity) || 0), 0);
function readiness(ev) {
  const manual = J(ev.readiness_json, {});
  const items = (S.settings.readiness || []).map(it => {
    if (it.type === 'manual') return { ...it, ok: !!manual[it.key] };
    const v = ev[it.check];
    const ok = it.check === 'sessions_json' ? sessions(ev).length > 0 : it.check === 'venue_address' ? String(v || '').length > 10 : mval(v) !== '' && mval(v) != null && Number(mval(v)) !== 0;
    return { ...it, ok };
  });
  return { items, n: items.filter(x => x.ok).length, of: items.length };
}
function scopeMatch(e) {
  const id = S.listId; if (!id) return true; const n = findNode(id); if (!n) return true;
  return n.type === 'list' ? e.list_id === id : n.type === 'folder' ? e.folder_id === id : e.project_id === id;
}
function visibleEvents() {
  const f = S.f;
  return S.events.filter(e => !e.parent_id).filter(scopeMatch)
    .filter(e => !f.q || `${e.name} ${e.name_fr} ${e.city} ${e.venue_name} ${e.event_code}`.toLowerCase().includes(f.q.toLowerCase()))
    .filter(e => !f.team || e.team_id === f.team).filter(e => !f.priority || e.priority === f.priority)
    .filter(e => !f.assignee || String(e.assignees || '').split(',').includes(f.assignee))
    .filter(e => !f.from || day(e.end_date || e.start_date) >= f.from).filter(e => !f.to || day(e.start_date) <= f.to)
    .filter(e => f.past || f.from || !day(e.end_date || e.start_date) || day(e.end_date || e.start_date) >= today())
    .sort((a, b) => String(day(a.start_date) || '9').localeCompare(String(day(b.start_date) || '9')));
}

// ---------- shell ----------
const IC = { tasks: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/></svg>',
  inbox: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 13h4l2 3h4l2-3h4"/><path d="M5 5h14l1 8v6H4v-6z"/></svg>',
  venue: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V8l7-4 7 4v13M9 21v-6h6v6"/></svg>',
  pin: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s7-6 7-12a7 7 0 1 0-14 0c0 6 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/></svg>',
  shop: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 7h12l-1 13H7zM9 7a3 3 0 0 1 6 0"/></svg>',
  alert: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17v.5"/></svg>',
  image: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
  gear: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>' };

function render() {
  const unread = S.inbox.filter(i => i.unread).length; const nAlerts = S.alerts.filter(a => a.status === 'open').length;
  const cnt = {}; for (const e of S.events.filter(x => !x.parent_id)) { cnt[e.list_id] = (cnt[e.list_id] || 0) + 1; cnt[e.folder_id] = (cnt[e.folder_id] || 0) + 1; cnt[e.project_id] = (cnt[e.project_id] || 0) + 1; }
  const more = id => S.access.admin ? `<button class="more" data-menu="${id}" title="Options">⋯</button>` : '';
  const tree = H().projects.map(p => `
    <li class="${S.page === 'hub' && S.listId === p.id ? 'on' : ''}" data-go="${p.id}"><span class="car ${S.open[p.id] ? 'open' : ''}" data-tog="${p.id}">▶</span><span class="nm">${esc(p.name)}</span><span class="ct">${cnt[p.id] || ''}</span>${more(p.id)}</li>
    ${S.open[p.id] ? (p.folders || []).map(f => `
      <li style="padding-left:24px" class="${S.listId === f.id ? 'on' : ''}" data-go="${f.id}"><span class="car ${S.open[f.id] ? 'open' : ''}" data-tog="${f.id}">▶</span><span class="nm">${esc(f.name)}</span><span class="ct">${cnt[f.id] || ''}</span>${more(f.id)}</li>
      ${S.open[f.id] ? (f.lists || []).map(l => `<li style="padding-left:44px" class="${S.listId === l.id ? 'on' : ''}" data-go="${l.id}"><span class="ldot" style="background:${l.color || '#8b5cf6'}"></span><span class="nm">${esc(l.name)}</span><span class="ct">${cnt[l.id] || ''}</span>${more(l.id)}</li>`).join('') : ''}`).join('') : ''}`).join('');
  $('#app').innerHTML = `<div class="shell ${S.collapsed ? 'collapsed' : ''}">
    <nav class="rail"><div class="logo">A</div>
      <button class="${S.page === 'hub' ? 'on' : ''}" data-page="hub" title="Task Hub">${IC.tasks}</button>
      <button class="${S.page === 'inbox' ? 'on' : ''}" data-page="inbox" title="Inbox">${IC.inbox}${unread ? `<span class="dotc">${unread}</span>` : ''}</button>
      <button class="${S.page === 'alerts' ? 'on' : ''}" data-page="alerts" title="Alerts">${IC.alert}${nAlerts ? `<span class="dotc red">${nAlerts}</span>` : ''}</button>
      <button class="${S.page === 'creatives' ? 'on' : ''}" data-page="creatives" title="Creatives">${IC.image}</button>
      <button class="${S.page === 'venues' ? 'on' : ''}" data-page="venues" title="Venue archive">${IC.venue}</button>
      <button class="${S.page === 'locations' ? 'on' : ''}" data-page="locations" title="Recommended locations">${IC.pin}</button>
      ${S.access.admin ? `<button class="${S.page === 'import' ? 'on' : ''}" data-page="import" title="Import from Shopify">${IC.shop}</button><button class="${S.page === 'settings' ? 'on' : ''}" data-page="settings" title="Settings">${IC.gear}</button>` : ''}
      <div class="me" title="${esc(S.user.name)}">${initials(S.user.name)}</div></nav>
    <aside class="side"><div class="head"><span class="ic"></span><b>Task Hub</b><span class="chipg">CANADA</span></div>
      <div class="scroll"><div class="sec">Projects</div>
        <ul class="tree"><li class="${S.page === 'hub' && !S.listId ? 'on' : ''}" data-go=""><span class="car"></span><span class="nm">All events</span><span class="ct">${S.events.filter(x => !x.parent_id).length}</span></li>${tree}
          ${S.access.admin ? '<li class="add" data-new="project"><span class="car">＋</span><span class="nm">New project, folder or list</span></li>' : ''}</ul>
        <div class="sec">Team</div><ul class="tree">${(S.settings.teams || []).map(t => `<li class="${S.f.team === t.id ? 'on' : ''}" data-team="${t.id}"><span class="car">👥</span><span class="nm">${esc(t.name)}</span></li>`).join('')}</ul></div>
      <ul class="tree bottom">
        <li class="${S.page === 'inbox' ? 'on' : ''}" data-page="inbox">${IC.inbox}<span class="nm">Inbox</span>${unread ? `<span class="pinkb">${unread}</span>` : ''}</li>
        <li class="${S.page === 'creatives' ? 'on' : ''}" data-page="creatives">${IC.image}<span class="nm">Creatives</span></li>
        <li class="${S.page === 'alerts' ? 'on' : ''}" data-page="alerts">${IC.alert}<span class="nm">Alerts</span>${nAlerts ? `<span class="pinkb red">${nAlerts}</span>` : ''}</li>
        <li class="${S.page === 'venues' ? 'on' : ''}" data-page="venues">${IC.venue}<span class="nm">Venue Archive</span></li>
        <li class="${S.page === 'locations' ? 'on' : ''}" data-page="locations">${IC.pin}<span class="nm">Recommended Locations</span></li></ul>
      <div class="usercard"><span class="av">${initials(S.user.name)}</span><div class="t"><b>${esc(S.user.name)}</b><span>${esc(S.user.email || '')}</span></div>${S.access.admin ? '<span class="adm">ADMIN</span>' : canEdit() ? '' : '<span class="adm" style="background:#e2e8f0;color:#475569">VIEW</span>'}</div>
    </aside><main class="main" id="main"></main></div>`;
  $('.shell').addEventListener('click', shellClick);
  ({ hub: renderHub, inbox: renderInbox, alerts: renderAlerts, creatives: renderCreatives, venues: renderVenues, locations: renderLocations, import: renderImport, settings: renderSettings })[S.page]();
}
function shellClick(e) {
  if (e.target.closest('#main')) return;
  const m = e.target.closest('[data-menu]'); if (m) { e.stopPropagation(); return nodeMenu(m.dataset.menu, m); }
  const tg = e.target.closest('[data-tog]'); if (tg) { e.stopPropagation(); S.open[tg.dataset.tog] = !S.open[tg.dataset.tog]; return render(); }
  const nw = e.target.closest('[data-new]'); if (nw) return nodeModal({ mode: 'new' });
  const pg = e.target.closest('[data-page]'); if (pg) { S.page = pg.dataset.page; render(); if (S.page === 'inbox') markRead(); return; }
  const tm = e.target.closest('[data-team]'); if (tm) { S.f.team = S.f.team === tm.dataset.team ? '' : tm.dataset.team; S.page = 'hub'; return render(); }
  const go = e.target.closest('[data-go]'); if (go) { S.page = 'hub'; S.listId = go.dataset.go || null; if (S.listId) S.open[S.listId] = true; render(); }
}

// ---------- projects / folders / lists: create, rename, move, delete ----------
async function saveHierarchy(h) { await api('settings/hierarchy', { method: 'PUT', body: { value: h } }); S.settings.hierarchy = h; }
function nodeMenu(id, anchor) {
  document.querySelector('.menu')?.remove();
  const n = findNode(id); const r = anchor.getBoundingClientRect();
  const el = document.createElement('div'); el.className = 'menu'; el.style.left = `${r.right + 4}px`; el.style.top = `${r.top}px`;
  el.innerHTML = `${n.type !== 'list' ? `<button data-a="child">＋ Add ${n.type === 'project' ? 'folder' : 'list'} inside</button>` : ''}
    <button data-a="edit">✎ Rename / move</button>${n.type === 'list' ? '<button data-a="event">＋ New event in this list</button>' : ''}<button data-a="del" class="danger">🗑 Delete ${n.type}</button>`;
  document.body.appendChild(el);
  const off = ev => { if (!el.contains(ev.target)) { el.remove(); document.removeEventListener('mousedown', off); } }; setTimeout(() => document.addEventListener('mousedown', off));
  el.onclick = async ev => { const a = ev.target.dataset.a; if (!a) return; el.remove();
    if (a === 'child') nodeModal({ mode: 'new', type: n.type === 'project' ? 'folder' : 'list', parent: id });
    if (a === 'edit') nodeModal({ mode: 'edit', id });
    if (a === 'event') { S.listId = id; openEvent(null); }
    if (a === 'del') deleteNode(id); };
}
function nodeModal({ mode, type = 'project', parent = '', id = null }) {
  const ex = id ? findNode(id) : null; if (ex) { type = ex.type; parent = ex.type === 'folder' ? ex.p.id : ex.type === 'list' ? ex.f.id : ''; }
  const projects = H().projects; const folders = projects.flatMap(p => (p.folders || []).map(f => ({ ...f, pname: p.name })));
  const draw = () => {
    $('#drawer-root').innerHTML = `<div class="overlay"><div class="modal small"><div class="mleft"><div class="mhead"><div class="kick">${mode === 'new' ? 'Create' : 'Edit'}</div><h3 style="margin:4px 0 14px;font-family:ui-serif,Georgia,serif;font-size:22px">${mode === 'new' ? 'New project, folder or list' : `Rename or move ${type}`}</h3></div>
      <div class="mbody">
        ${mode === 'new' ? `<div class="f"><label>What are you creating?</label><div class="seg" style="width:max-content">${[['project', 'Project'], ['folder', 'Folder'], ['list', 'List']].map(([k, l]) => `<button data-type="${k}" class="${type === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          <div class="hint" style="margin-top:6px">Project = a category (e.g. Events, Marketing). Folder = a group inside a project (e.g. 2027). List = where events live (e.g. JAN 27).</div></div>` : ''}
        <div class="f"><label>Name</label><input id="nm" value="${esc(ex?.node.name || '')}" placeholder="${type === 'project' ? 'e.g. Corporate events' : type === 'folder' ? 'e.g. 2028' : 'e.g. FEB 27'}"></div>
        ${type === 'folder' ? `<div class="f"><label>Parent project</label><select id="par">${projects.map(p => `<option value="${p.id}" ${parent === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}
        ${type === 'list' ? `<div class="f"><label>Parent folder</label><select id="par">${folders.map(f => `<option value="${f.id}" ${parent === f.id ? 'selected' : ''}>${esc(f.pname)} › ${esc(f.name)}</option>`).join('')}</select>${folders.length ? '' : '<div class="err">Create a folder first.</div>'}</div>
          <div class="f"><label>Colour</label><div class="multi">${LIST_COLORS.map(c => `<label class="${(ex?.node.color || LIST_COLORS[1]) === c ? 'on' : ''}"><input type="radio" name="col" value="${c}" ${(ex?.node.color || LIST_COLORS[1]) === c ? 'checked' : ''} hidden><span style="width:12px;height:12px;border-radius:50%;background:${c};display:inline-block"></span></label>`).join('')}</div></div>` : ''}
        <div class="err" id="ferr"></div></div>
      <div class="mfoot"><span class="sp"></span><button class="btn" id="c">Cancel</button><button class="btn primary" id="s">${mode === 'new' ? 'Create' : 'Save'}</button></div></div></div></div>`;
    const root = $('#drawer-root'); root.querySelectorAll('[data-type]').forEach(b => b.onclick = () => { type = b.dataset.type; parent = ''; draw(); });
    root.querySelectorAll('[name=col]').forEach(r => r.onchange = () => root.querySelectorAll('.multi label').forEach(l => l.classList.toggle('on', l.contains(r) && r.checked)));
    $('#c').onclick = () => root.innerHTML = '';
    $('#s').onclick = async () => {
      const name = $('#nm').value.trim(); if (!name) return $('#ferr').textContent = 'Give it a name.';
      const par = $('#par')?.value; const color = root.querySelector('[name=col]:checked')?.value;
      const h = structuredClone(H());
      const fNode = idx => { for (const p of h.projects) { if (p.id === idx) return { n: p }; for (const f of p.folders || []) { if (f.id === idx) return { n: f, p }; for (const l of f.lists || []) if (l.id === idx) return { n: l, f }; } } };
      let moved = false;
      if (mode === 'new') {
        if (type === 'project') h.projects.push({ id: uid('p'), name, folders: [] });
        if (type === 'folder') fNode(par).n.folders.push({ id: uid('f'), name, lists: [] });
        if (type === 'list') { if (!par) return $('#ferr').textContent = 'Pick a parent folder.'; fNode(par).n.lists.push({ id: uid('l'), name, color }); }
      } else {
        const cur = fNode(id); cur.n.name = name; if (color) cur.n.color = color;
        if (type === 'folder' && par !== cur.p.id) { cur.p.folders = cur.p.folders.filter(x => x.id !== id); fNode(par).n.folders.push(cur.n); moved = true; }
        if (type === 'list' && par !== cur.f.id) { cur.f.lists = cur.f.lists.filter(x => x.id !== id); fNode(par).n.lists.push(cur.n); moved = true; }
      }
      try {
        $('#s').disabled = true; await saveHierarchy(h);
        if (moved) { // keep events in step with their list/folder's new place
          const n = findNode(id); const evs = S.events.filter(e => type === 'list' ? e.list_id === id : e.folder_id === id);
          for (const e of evs) { const body = type === 'list' ? { folder_id: n.f.id, project_id: n.p.id } : { project_id: n.p.id }; Object.assign(e, await api(`events/${e.id}`, { method: 'PUT', body })); }
        }
        root.innerHTML = ''; toast(mode === 'new' ? `${type[0].toUpperCase() + type.slice(1)} created` : 'Saved'); render();
      } catch (e) { $('#ferr').textContent = e.message; $('#s').disabled = false; }
    };
    setTimeout(() => $('#nm')?.focus());
  };
  draw();
}
async function deleteNode(id) {
  const n = findNode(id); const inside = S.events.filter(e => (n.type === 'list' ? e.list_id : n.type === 'folder' ? e.folder_id : e.project_id) === id);
  if (inside.length) return toast(`“${n.node.name}” still has ${inside.length} event(s). Move or delete them first.`, 6000);
  const h = structuredClone(H());
  if (n.type === 'project') h.projects = h.projects.filter(p => p.id !== id);
  for (const p of h.projects) { p.folders = (p.folders || []).filter(f => f.id !== id); for (const f of p.folders) f.lists = (f.lists || []).filter(l => l.id !== id); }
  await saveHierarchy(h); if (S.listId === id) S.listId = null; toast(`${n.node.name} deleted`); render();
}

// ---------- hub views ----------
function renderHub() {
  const n = S.listId ? findNode(S.listId) : null; const title = n ? n.node.name : 'All events'; const f = S.f;
  $('#main').innerHTML = `
    <div class="top"><button class="tog" id="tog" title="Toggle sidebar">☰</button><h2>${esc(title)}</h2>
      <div class="seg">${['list', 'board', 'calendar', 'weekly'].map(v => `<button data-view="${v}" class="${S.view === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div>
      ${S.access.admin ? '<button class="btn" id="stbtn">☰ Statuses</button>' : ''}<button class="btn" id="exp">⇩ Export</button><button class="btn" id="reload" title="Refresh">↻</button>
      ${canEdit() ? '<button class="btn go" id="new">✦ New Event</button>' : ''}</div>
    <div class="filters">
      <input class="search" id="q" placeholder="Search events in all projects…" value="${esc(f.q)}">
      <select id="fa"><option value="">Everyone</option>${S.users.map(u => `<option value="${u.id}" ${f.assignee === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      <select id="fpr"><option value="">All Priorities</option>${['urgent', 'high', 'normal', 'low'].map(p => `<option ${f.priority === p ? 'selected' : ''} value="${p}">${p[0].toUpperCase() + p.slice(1)}</option>`).join('')}</select>
      <select id="ft"><option value="">All teams</option>${(S.settings.teams || []).map(t => `<option value="${t.id}" ${f.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <span class="lbl">Date:</span><input type="date" id="ffrom" value="${f.from}"><span class="lbl">–</span><input type="date" id="fto" value="${f.to}">
      <label class="lbl"><input type="checkbox" id="fp" ${f.past ? 'checked' : ''}> Past</label><button class="btn sm" id="clr">✕ Clear</button></div>
    <div class="content" id="view"></div>`;
  $('.seg').onclick = e => { const v = e.target.dataset.view; if (v) { S.view = v; if (v === 'calendar') S.calMonth = null; renderHub(); } };
  $('#tog').onclick = () => { S.collapsed = !S.collapsed; $('.shell').classList.toggle('collapsed', S.collapsed); };
  $('#reload').onclick = async () => { await Promise.all([loadEvents(), loadAlerts()]); render(); toast('Refreshed'); };
  $('#exp').onclick = exportCsv; if ($('#stbtn')) $('#stbtn').onclick = () => { S.page = 'settings'; render(); };
  if ($('#new')) $('#new').onclick = () => openEvent(null);
  $('#q').oninput = e => { f.q = e.target.value; drawView(); };
  for (const [id, k] of [['#fa', 'assignee'], ['#fpr', 'priority'], ['#ft', 'team'], ['#ffrom', 'from'], ['#fto', 'to']]) $(id).onchange = e => { f[k] = e.target.value; drawView(); };
  $('#fp').onchange = e => { f.past = e.target.checked; drawView(); };
  $('#clr').onclick = () => { S.f = { q: '', assignee: '', priority: '', team: '', from: '', to: '', past: false }; render(); };
  drawView();
}
function drawView() { ({ list: viewList, board: viewBoard, calendar: viewCalendar, weekly: viewWeekly })[S.view]($('#view'), visibleEvents()); }
function exportCsv() {
  const rows = [['Code', 'Event', 'Event (FR)', 'Status', 'Start', 'End', 'City', 'Province', 'Venue', 'Tickets sold', 'Capacity', 'Ready', 'Listing']].concat(visibleEvents().map(e => { const r = readiness(e); return [e.event_code, e.name, e.name_fr, statusOf(e.status).label, day(e.start_date), day(e.end_date), e.city, e.province, e.venue_name, e.tickets_sold || 0, capTotal(e), `${r.n}/${r.of}`, e.listing_status || 'Not yet']; }));
  const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `task-hub-${today()}.csv`; a.click();
}
const pctCls = p => p < 30 ? 'lo' : p < 70 ? 'mid' : 'hi';
function paxCell(e) { const sold = Number(e.tickets_sold) || 0, cap = capTotal(e); if (!e.shopify_event_gid && !sold) return '<span class="lpill">—</span>'; const p = cap ? Math.round(sold / cap * 100) : null; return `<div class="pax"><span class="n">${sold} pax</span>${p != null ? `<span class="pct ${pctCls(p)}">${p}%</span>` : ''}</div>`; }
const statusChip = k => { const s = statusOf(k); return `<span class="stat"><span class="dotc2" style="background:${s.color}"></span>${esc(s.label)} <i>▾</i></span>`; };
const avatars = ids => `<div class="avatars">${String(ids || '').split(',').filter(Boolean).map(id => `<span class="av" title="${esc(userName(id))}">${initials(userName(id))}</span>`).join('')}</div>`;
function dateCell(e) { const a = day(e.start_date), b = day(e.end_date); if (!a) return '<span class="lpill">No date</span>';
  const o = { weekday: 'short', day: 'numeric', month: 'short' }; return `<div class="date">${b && b !== a ? `${fmt(a, o)} – ${fmt(b, o)}` : fmt(a, o)}<br>${dt(a).getFullYear()}</div>`; }
const warnIcon = e => { const a = alertsOf(e); return a.length ? `<span class="warn" data-alert="${a[0].id}" title="${esc(a.map(x => x.title).join('\n'))}">▲${a.length > 1 ? `<sup>${a.length}</sup>` : ''}</span>` : ''; };
document.addEventListener('click', e => { const w = e.target.closest('[data-alert]'); if (!w) return; e.stopPropagation(); e.preventDefault(); const a = S.alerts.find(x => x.id === w.dataset.alert); if (a) openAlert(a); }, true);
function emptyState(el) { el.innerHTML = `<div class="empty"><b>No events here yet</b>${canEdit() ? 'Create one with “New Event”' + (S.access.admin ? ', or bring pop-ups in from Shopify (shopping-bag icon on the left).' : '.') : ''}</div>`; }

function viewList(el, evs) {
  if (!evs.length) return emptyState(el);
  const body = statuses().map(s => { const g = evs.filter(e => e.status === s.key); if (!g.length) return '';
    return `<tr class="grp"><td colspan="8" style="border-left-color:${s.color}"><span class="dotc2" style="background:${s.color}"></span>&nbsp; ${esc(s.label)} &nbsp;<span style="color:var(--faint)">${g.length}</span></td></tr>` + g.map(e => `<tr class="trow" data-id="${e.id}">
      <td><span class="code">${esc(e.event_code)}</span></td><td class="nm"><b>${esc(e.name)}</b>${warnIcon(e)}${kids(e).length ? `<span class="wkcount">${kids(e).length} workshop${kids(e).length > 1 ? 's' : ''}</span>` : ''}</td>
      <td>${teamName(e.team_id) ? `<span class="teamp">${esc(teamName(e.team_id))}</span>` : ''}</td><td>${dateCell(e)}</td><td>${paxCell(e)}</td>
      <td>${statusChip(e.status)}</td><td><span class="lpill ${e.listing_status === 'Listed' ? 'yes' : ''}">${esc(e.listing_status || 'Not yet')}</span></td><td>${avatars(e.assignees)}</td></tr>` + kids(e).map(c => `<tr class="trow child" data-id="${c.id}"><td><span class="code">${esc(c.event_code)}</span></td><td class="nm"><span class="branch">└</span><span class="wt" style="background:${wtype(c.workshop_type).color}">${esc(wtype(c.workshop_type).label)}</span></td><td></td><td></td><td>${paxCell({ ...c, shopify_event_gid: e.shopify_event_gid, capacity: e.capacity, sessions_json: e.sessions_json })}</td><td></td><td><span class="lpill ${c.listing_status === 'Listed' ? 'yes' : ''}">${esc(c.listing_status || 'Not yet')}</span></td><td>${avatars(c.assignees)}</td></tr>`).join('')).join(''); }).join('');
  el.innerHTML = `<div class="tablewrap"><table class="grid"><thead><tr><th style="width:110px">Name</th><th></th><th>Team</th><th>Event date</th><th>Pax (tower)</th><th>Status</th><th>Listing</th><th>Assignee</th></tr></thead><tbody>${body}</tbody></table></div>`;
  el.querySelectorAll('tr.trow').forEach(tr => tr.onclick = () => openEvent(S.events.find(e => e.id === tr.dataset.id)));
}
function card(e) {
  const manual = (S.settings.readiness || []).filter(i => i.type === 'manual'); const m = J(e.readiness_json, {});
  const ss = sessions(e); const byDay = {}; for (const s of ss) (byDay[s.date] ||= []).push(String(s.time || '').replace(/:00|\s/g, '').replace(/AM|PM/i, x => x.toLowerCase()));
  return `<div class="card" draggable="${canEdit()}" data-id="${e.id}" style="border-left-color:${statusOf(e.status).color}">
    <div class="t"><b>${esc(e.name)}</b>${kids(e).map(c => `<span class="wt" style="background:${wtype(c.workshop_type).color}">${esc(wtype(c.workshop_type).label)}</span>`).join('')}${teamName(e.team_id) ? `<span class="teamp">${esc(teamName(e.team_id))}</span>` : ''}</div>
    <div class="tags">${manual.map(i => `<span class="${m[i.key] ? 'y' : ''}">${esc(i.label)}</span>`).join('')}${warnIcon(e)}</div>
    ${day(e.start_date) ? `<div class="date">${fmt(e.start_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</div>` : ''}
    ${e.venue_name ? `<div class="venue">${esc(e.venue_name)}</div>` : ''}
    <div class="sess">${Object.entries(byDay).slice(0, 4).map(([d, t]) => `<span>${fmt(d, { weekday: 'short', day: 'numeric' })} · ${t.join(' ')}</span>`).join('')}</div>
    <div style="display:flex;justify-content:space-between;align-items:center">${paxCell(e)}${avatars(e.assignees)}</div></div>`;
}
function viewBoard(el, evs) {
  el.innerHTML = `<div class="board">${statuses().map(s => { const g = evs.filter(e => e.status === s.key); return `<div class="col" data-status="${s.key}" style="border-top-color:${s.color}"><h4><span><span class="dotc2" style="background:${s.color}"></span> ${esc(s.label)}</span><span class="c">${g.length}</span></h4>${g.map(card).join('')}</div>`; }).join('')}</div>`;
  el.querySelectorAll('.card').forEach(c => { c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)); c.ondragstart = ev => ev.dataTransfer.setData('text', c.dataset.id); });
  el.querySelectorAll('.col').forEach(col => {
    col.ondragover = ev => { ev.preventDefault(); col.classList.add('drop'); }; col.ondragleave = () => col.classList.remove('drop');
    col.ondrop = async ev => { ev.preventDefault(); col.classList.remove('drop'); const e = S.events.find(x => x.id === ev.dataTransfer.getData('text')); if (!e || e.status === col.dataset.status) return;
      try { Object.assign(e, await api(`events/${e.id}`, { method: 'PUT', body: { status: col.dataset.status } })); drawView(); toast(`Moved to ${statusOf(col.dataset.status).label}`); } catch (err) { toast(err.message, 7000); } };
  });
}
function viewCalendar(el, evs) {
  if (!S.calMonth) { const ds = evs.flatMap(e => [day(e.start_date), ...sessions(e).map(s => s.date)]).filter(Boolean).sort(); const up = ds.find(x => x >= today()) || ds[0]; if (up) S.calMonth = new Date(+up.slice(0, 4), +up.slice(5, 7) - 1, 1); }
  const base = S.calMonth || new Date(); const y = base.getFullYear(), m = base.getMonth(); const first = new Date(y, m, 1); const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const byDay = {}; for (const e of evs) { const ss = sessions(e); const dates = ss.length ? [...new Set(ss.map(s => s.date))] : [day(e.start_date)].filter(Boolean); for (const d of dates) (byDay[d] ||= []).push(e); }
  let cells = ''; for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    cells += `<div class="day ${d.getMonth() !== m ? 'out' : ''} ${k === today() ? 'today' : ''}"><span class="n">${d.getDate()}</span>${(byDay[k] || []).map(e => `<span class="chip" data-id="${e.id}" style="border-left:3px solid ${statusOf(e.status).color}">${esc(e.name)}</span>`).join('')}</div>`; }
  el.innerHTML = `<div class="calhead"><h3>${first.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</h3><button class="btn" id="pm">‹</button><button class="btn" id="tm">Today</button><button class="btn" id="nm">›</button></div>
    <div class="cal">${['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div>`;
  $('#pm').onclick = () => { S.calMonth = new Date(y, m - 1, 1); drawView(); }; $('#nm').onclick = () => { S.calMonth = new Date(y, m + 1, 1); drawView(); }; $('#tm').onclick = () => { S.calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1); drawView(); };
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)));
}
function isoWeek(dstr) { const t = new Date(`${dstr}T12:00:00Z`); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { y: t.getUTCFullYear(), w: Math.ceil(((t - y0) / 864e5 + 1) / 7) }; }
function viewWeekly(el, evs) {
  const groups = {}; for (const e of evs) { const d = day(e.start_date); if (!d) continue; const { y, w } = isoWeek(d); (groups[`${y}-${String(w).padStart(2, '0')}`] ||= []).push(e); }
  el.innerHTML = Object.keys(groups).sort().map(k => { const g = groups[k]; const teams = [...new Set(g.map(e => e.team_id))];
    return `<div class="wk"><div class="bar">WEEK ${+k.slice(5)} <span>${fmt(day(g[0].start_date), { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>${teams.map(t => `<div class="tm"><span class="dotc2" style="background:#8b5cf6"></span>${esc(teamName(t) || 'No team')} <span style="color:var(--faint)">${g.filter(e => e.team_id === t).length}</span></div><div class="chips">${g.filter(e => e.team_id === t).map(e => `<span class="chip" data-id="${e.id}">${esc(e.name)}</span>`).join('')}</div>`).join('')}</div>`; }).join('') || '<div class="empty"><b>No dated events</b></div>';
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)));
}

// ---------- validation (every value is used for counting/display, so wrong formats are blocked with a fix) ----------
const PROVS = 'AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT';
const TIME_RE = /^(1[0-2]|0?[1-9]):[0-5]\d (AM|PM)$/;
function normTime(v) {
  const m = String(v || '').trim().toUpperCase().replace(/\./g, '').match(/^(\d{1,2})(?::?(\d{2}))?\s*(AM|PM|A|P)?$/); if (!m) return null;
  let h = +m[1], mi = m[2] ? +m[2] : 0, ap = m[3] ? (m[3][0] === 'P' ? 'PM' : 'AM') : null;
  if (mi > 59 || h > 23) return null; if (!ap) { if (h === 0) { h = 12; ap = 'AM'; } else if (h >= 12) { ap = 'PM'; if (h > 12) h -= 12; } else ap = h >= 8 ? 'AM' : 'PM'; } else if (h > 12 || h === 0) return null;
  return `${h}:${String(mi).padStart(2, '0')} ${ap}`;
}
const RULES = {
  name: { warn: true, child: false, ok: v => !v || new RegExp(`^[^,]+, ?(${PROVS})$`).test(v), fix: 'Name pop-ups “City, PROV” — e.g. Kingston, ON — so they sort and match Shopify.' },
  postal_code: { ok: v => !v || /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i.test(v), fix: 'Canadian postal code: letter-number-letter space number-letter-number, e.g. K7P 0K1.', norm: v => v.toUpperCase().replace(/^(...)\s*(...)$/, '$1 $2') },
  capacity: { ok: v => v === '' || /^\d+$/.test(String(v)), fix: 'Seats as a whole number, e.g. 40 (no text or decimals).' },
  venue_cost: { ok: v => v === '' || /^\d+(\.\d{1,2})?$/.test(String(v).replace(/,/g, '')), fix: 'Dollars as a plain number, e.g. 450 or 450.50 (no $ sign). Put notes in “Details”.', norm: v => String(v).replace(/[$,\s]/g, '') },
  tax_amount: { ok: v => v === '' || /^\d+(\.\d{1,2})?$/.test(String(v)), fix: 'Tax in dollars, e.g. 58.50.', norm: v => String(v).replace(/[$,\s]/g, '') },
  event_link: { ok: v => !v || /^https:\/\/\S+$/.test(v), fix: 'Full link starting with https:// — e.g. https://artmastersclass.ca/products/…' },
  maps_link: { ok: v => !v || /^https:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.|maps\.app\.goo\.gl|goo\.gl\/maps)\S*$/.test(v), fix: 'Use Google Maps → Share → Copy link, e.g. https://maps.app.goo.gl/…' },
  shopify_event_gid: { ok: v => !v || String(v).split(',').map(x => x.trim()).filter(Boolean).every(x => /^gid:\/\/shopify\/Metaobject\/\d+$/.test(x)), fix: 'Shopify session ids look like gid://shopify/Metaobject/123456, separated by commas. Use “Choose from Shopify…”.' },
  vc_email: { ok: v => !v || /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v), fix: 'Email like name@venue.ca' },
  vc_phone: { ok: v => !v || String(v).replace(/\D/g, '').replace(/^1/, '').length === 10, fix: '10-digit phone, e.g. (705) 555-0123' },
};
function validateForm(root, d) {
  const errs = [], warns = [];
  root.querySelectorAll('.fixhint').forEach(x => x.remove()); root.querySelectorAll('.bad,.warnf').forEach(x => x.classList.remove('bad', 'warnf'));
  const mark = (el, msg, warn) => { if (!el) return; el.classList.add(warn ? 'warnf' : 'bad'); el.insertAdjacentHTML('afterend', `<div class="fixhint ${warn ? 'w' : ''}">${warn ? '💡' : '⚠'} ${esc(msg)}</div>`); };
  for (const [k, r] of Object.entries(RULES)) {
    if (d.parent_id && r.child === false) continue;
    const el = root.querySelector(`[data-k="${k}"]`) || root.querySelector(`#${k}`); const v = el ? el.value.trim() : (k in d ? String(mval(d[k]) ?? '') : '');
    if (!r.ok(v)) { (r.warn ? warns : errs).push(r.fix); mark(el, r.fix, r.warn); }
  }
  const sd = day(d.start_date), ed = day(d.end_date);
  if (sd && ed && ed < sd) { errs.push('End date is before the start date.'); mark(root.querySelector('[data-k="end_date"]'), 'End date must be on or after the start date.'); }
  for (const s of sessions(d)) if (!s.sold && !TIME_RE.test(String(s.time || ''))) { errs.push(`Session time “${s.time}” should look like 10:00 AM.`); }
  if (sd && sessions(d).some(s => s.date < sd || (ed && s.date > ed))) warns.push('Some sessions fall outside the start/end dates.');
  return { errs, warns };
}

// ---------- event modal ----------
function openEvent(ev, startTab) {
  const isNew = !ev; const n = S.listId ? findNode(S.listId) : null; const L = n?.type === 'list' ? n : null;
  const d = ev ? structuredClone(ev) : { status: statuses()[0]?.key, project_id: n?.p?.id || n?.node?.id || H().projects[0]?.id, folder_id: L?.f.id || (n?.type === 'folder' ? n.node.id : ''), list_id: L?.node.id || '', team_id: S.settings.teams?.[0]?.id, sessions_json: '[]', readiness_json: '{}', listing_status: 'Not yet', _workshops: [] };
  const parent = d.parent_id ? S.events.find(e => e.id === d.parent_id) : null;
  const isChild = !!parent;
  if (!isChild && ev) d.sessions_json = JSON.stringify(sessions(d).map(s => ({ ...s, time: normTime(s.time) || s.time })));
  let tab = startTab || 'details', lang = 'en', readyOpen = false, armed = false, addingWk = false;
  const root = $('#drawer-root'); const close = () => root.innerHTML = '';
  const F = (k, label, type = 'text', extra = '') => `<div class="f"><label>${label}</label>${type === 'textarea' ? `<textarea data-k="${k}" ${extra}>${esc(mval(d[k]))}</textarea>` : `<input data-k="${k}" type="${type}" value="${esc(type === 'date' ? day(d[k]) : mval(d[k]))}" ${extra}>`}</div>`;
  const sel = (k, label, opts) => `<div class="f"><label>${label}</label><select data-k="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(d[k] ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  const collect = () => { root.querySelectorAll('[data-k]').forEach(i => { const r = RULES[i.dataset.k]; let v = i.value; if (r?.norm && v && r.ok(r.norm(v))) { v = r.norm(v); i.value = v; } d[i.dataset.k] = v; }); const as = root.querySelectorAll('[data-assignee]'); if (as.length) d.assignees = [...as].filter(c => c.checked).map(c => c.dataset.assignee).join(','); };
  const myAlerts = () => alertsOf(d);
  const draw = () => {
    const r = readiness(d); const at = statuses().findIndex(s => s.key === d.status); const nA = isNew ? 0 : myAlerts().length;
    const types = S.settings.workshop_types || []; const mine = isNew ? [] : kids(d);
    const tabs = [['details', '📄 Details'], ['sales', '🎟 Sales'], ['files', '📎 Files'], ['alerts', `⚠ Alerts${nA ? ` <span class="tabn">${nA}</span>` : ''}`], ['subtasks', '☑ Subtasks'], ['move', '⇄ Move / Copy']].filter(([k]) => !(isChild && k === 'move'));
    root.innerHTML = `<div class="overlay"><div class="modal"><div class="mleft">
      <div class="mhead"><div class="kick">${isNew ? 'New event' : `${isChild ? `${esc(wtype(d.workshop_type).label)} workshop` : 'Edit event'} · ${esc(d.event_code)}`}</div>
        <div class="mtabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}" ${isNew && k !== 'details' ? 'disabled style="opacity:.4" title="Create the event first"' : ''}>${l}</button>`).join('')}</div></div>
      <div class="mbody">
        ${nA && tab !== 'alerts' ? `<div class="alertbar" data-goalerts>▲ ${nA} open alert${nA > 1 ? 's' : ''}: ${esc(myAlerts()[0].title)} <u>View</u></div>` : ''}
        ${isChild ? `<div class="childbar"><span class="wt" style="background:${wtype(d.workshop_type).color}">${esc(wtype(d.workshop_type).label)}</span> Part of <a href="#" id="openparent"><b>${esc(parent.name)}</b></a> — dates, sessions, capacity and venue are shared with the location.</div>` : ''}
        <div class="titlerow"><input class="big" data-k="${lang === 'fr' ? 'name_fr' : 'name'}" value="${esc(lang === 'fr' ? d.name_fr || '' : d.name || '')}" placeholder="${lang === 'fr' ? 'Nom de l’événement' : 'Event name (e.g. Kingston, ON)'}">
          <span class="lang">${['en', 'fr'].map(l => `<button data-lang="${l}" class="${lang === l ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</span>
          ${d.city ? `<span class="locchip">📍 ${esc(d.city)}${d.province ? ', ' + esc(d.province) : ''}</span>` : ''}
          <select data-k="team_id">${(S.settings.teams || []).map(t => `<option value="${t.id}" ${d.team_id === t.id ? 'selected' : ''}>👥 ${esc(t.name)}</option>`).join('')}</select></div>
        ${isChild ? '' : `<div class="wkrow"><span class="lbl">Workshops</span>
          ${mine.map(c => `<button class="wkchip on" data-openchild="${c.id}" style="--c:${wtype(c.workshop_type).color}">${esc(wtype(c.workshop_type).label)} <small>${Number(c.tickets_sold) || 0} pax</small></button>`).join('')}
          ${types.filter(t => !mine.some(c => c.workshop_type === t.key)).map(t => { const on = isNew && d._workshops.includes(t.key); return `<button class="wkchip ${on ? 'on' : ''}" data-wk="${t.key}" style="--c:${t.color || '#64748b'}" ${canEdit() ? '' : 'disabled'}>${on ? '✓' : '＋'} ${esc(t.label)}</button>`; }).join('')}
          ${S.access.admin ? (addingWk ? `<input id="wkname" placeholder="e.g. Candle" style="width:120px"><button class="btn sm primary" id="wkok">Add</button>` : '<button class="wkchip add" id="wknew">＋ Workshop</button>') : ''}
          <span class="hint">${isNew ? 'Pick the workshops this location offers.' : 'Each workshop has its own page; capacity, dates and sessions are shared.'}</span></div>`}
        <div class="chev">${statuses().map((s, i) => `<button data-s="${s.key}" class="${d.status === s.key ? 'on' : i < at ? 'past' : ''}">${esc(s.label)}</button>`).join('')}</div>
        ${isChild ? '' : `<div class="ready"><div class="h" id="rh">${readyOpen ? '▾' : '▸'} Readiness ${r.n}/${r.of} <span class="pb"><i style="width:${r.of ? r.n / r.of * 100 : 0}%"></i></span>${r.n === r.of ? '<span class="ok">All set ✓</span>' : `<span class="hint">${r.of - r.n} to go</span>`}</div>
          ${readyOpen ? `<div class="items">${r.items.map(it => it.type === 'manual' ? `<label class="${it.ok ? '' : 'no'}"><input type="checkbox" data-ready="${it.key}" ${it.ok ? 'checked' : ''} ${canEdit() && (S.access.admin || !it.owner_role || it.owner_role === S.access.role) ? '' : 'disabled'} hidden>${it.ok ? '✓' : '○'} ${esc(it.label)}<small>${esc(it.owner_role || '')}</small></label>` : `<span class="${it.ok ? '' : 'no'}">${it.ok ? '✓' : '○'} ${esc(it.label)}</span>`).join('')}</div>` : ''}</div>`}
        <div id="tabbody"></div></div>
      <div class="mfoot">${!isNew && canEdit() ? `<button class="btn danger ${armed ? 'arm' : ''}" id="del">🗑 ${armed ? (mine.length ? `Click again — also deletes ${mine.length} workshop page${mine.length > 1 ? 's' : ''}` : 'Click again to delete') : 'Delete'}</button>` : ''}<span class="err" id="ferr"></span><span class="sp"></span><button class="btn" id="cancel">Cancel</button>${canEdit() ? `<button class="btn primary" id="save">${isNew ? 'Create event' : 'Update'}</button>` : ''}</div></div>
      <div class="mright"><div class="ah"><b>ACTIVITY</b><button class="x" id="x">✕</button></div><div class="feed" id="feed">${isNew ? '<p class="hint">Activity appears once the event is created.</p>' : '<p class="hint">Loading…</p>'}</div>
        ${isNew ? '' : `<div class="compose"><textarea id="cm" placeholder="Write a comment… (@ to mention)"></textarea><div class="rowc"><select id="mention"><option value="">@ Mention</option>${S.users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button class="btn primary" id="post">➤</button></div></div>`}</div></div></div>`;
    $('#x').onclick = $('#cancel').onclick = close;
    root.querySelector('.chev').onclick = e => { const k = e.target.dataset.s; if (k && canEdit()) { collect(); d.status = k; draw(); } };
    root.querySelector('.mtabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b && !b.disabled) { collect(); tab = b.dataset.tab; draw(); } };
    root.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { collect(); lang = b.dataset.lang; draw(); });
    if ($('#rh')) $('#rh').onclick = () => { collect(); readyOpen = !readyOpen; draw(); };
    root.querySelectorAll('[data-ready]').forEach(c => c.onchange = () => { collect(); const m = J(d.readiness_json, {}); m[c.dataset.ready] = c.checked; d.readiness_json = JSON.stringify(m); draw(); });
    root.querySelector('[data-goalerts]')?.addEventListener('click', () => { collect(); tab = 'alerts'; draw(); });
    $('#openparent')?.addEventListener('click', e => { e.preventDefault(); openEvent(parent); });
    root.querySelectorAll('[data-openchild]').forEach(b => b.onclick = () => openEvent(S.events.find(x => x.id === b.dataset.openchild)));
    root.querySelectorAll('[data-wk]').forEach(b => b.onclick = async () => {
      collect(); const k = b.dataset.wk;
      if (isNew) { d._workshops = d._workshops.includes(k) ? d._workshops.filter(x => x !== k) : [...d._workshops, k]; return draw(); }
      b.disabled = true; b.textContent = 'Adding…';
      try { const c = await api(`events/${d.id}/workshops`, { method: 'POST', body: { type: k } }); S.events.push(c); await loadEvents(); toast(`${wtype(k).label} workshop page created`); draw(); } catch (err) { toast(err.message, 6000); draw(); }
    });
    $('#wknew')?.addEventListener('click', () => { collect(); addingWk = true; draw(); $('#wkname').focus(); });
    $('#wkok')?.addEventListener('click', async () => {
      const label = $('#wkname').value.trim(); if (!label) return; const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const list = [...(S.settings.workshop_types || [])]; if (!list.some(t => t.key === key)) list.push({ key, label, match: label.toLowerCase(), color: LIST_COLORS[list.length % LIST_COLORS.length] });
      await saveSetting('workshop_types', list); addingWk = false; draw();
    });
    if ($('#save')) $('#save').onclick = save;
    if ($('#del')) $('#del').onclick = async () => { if (!armed) { collect(); armed = true; return draw(); } await api(`events/${d.id}`, { method: 'DELETE' }); S.events = S.events.filter(e => e.id !== d.id && e.parent_id !== d.id); await loadAlerts(); close(); render(); toast(`${d.name} deleted`); };
    if (!isNew) loadFeed();
    ({ details: tabDetails, sales: tabSales, files: tabFiles, alerts: tabAlerts, subtasks: tabSubtasks, move: tabMove })[tab]();
  };

  // ----- When: days & session chips (click a time to open/close it; click a day to toggle the whole day) -----
  function whenBox() {
    const src = isChild ? parent : d; const ss = sessions(src); const ro = isChild || !canEdit();
    const byDay = {}; ss.forEach((s, i) => (byDay[s.date] ||= []).push({ ...s, i }));
    const days = Object.keys(byDay).sort();
    return `<div class="box"><h5><span class="em">📅</span>When</h5>${isChild ? '' : `<div class="row">${F('start_date', 'Start date', 'date')}${F('end_date', 'End date', 'date')}</div>`}
      <div class="f"><label>Days & sessions <span>— ${ro ? 'shared with the location' : 'click a day, then the times customers can book. Grey = closed.'}</span></label>
      <div class="slots2">${days.map(dd => { const anyOpen = byDay[dd].some(s => s.open !== false); return `<div class="dayline"><button class="d ${anyOpen ? 'on' : 'off'}" data-day="${dd}" ${ro ? 'disabled' : ''}>${anyOpen ? '✓' : '○'} ${fmt(dd, { weekday: 'short', day: 'numeric', month: 'short' })}</button>
        ${byDay[dd].sort((a, b) => tmin(a.time) - tmin(b.time)).map(s => `<button class="tm ${s.open !== false ? 'on' : 'off'}" data-ses="${s.i}" ${ro ? 'disabled' : ''} title="${s.open !== false ? 'Open — click to close' : 'Closed — click to open'}">${esc(s.time)}${s.sold ? ` <small>${s.sold}${capOf(s, src) ? '/' + capOf(s, src) : ''}</small>` : ''}${!ro && !s.sold ? `<i data-rmt="${s.i}" title="Remove">✕</i>` : ''}</button>`).join('')}
        ${ro ? '' : `<span class="addt" data-addt="${dd}"><input placeholder="2:00 PM" data-newt="${dd}"><button class="btn sm" data-addtb="${dd}">＋</button></span>`}</div>`; }).join('') || '<span class="hint">No sessions yet.</span>'}</div>
      ${ro ? '' : `<div class="adddays"><input type="date" id="newday" value=""><input id="newdaytime" placeholder="10:00 AM" value="10:00 AM"><button class="btn sm" id="addday">＋ Add day</button></div>`}
      <div id="sesmsg"></div></div></div>`;
  }
  const tmin = t => { const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i); if (!m) return 9999; let h = +m[1] % 12; if ((m[3] || '').toUpperCase() === 'PM') h += 12; return h * 60 + +m[2]; };
  const capOf = (s, src) => Number(s.capacity) || Number(src.capacity) || 0;
  function wireWhen(tb) {
    if (isChild) return;
    const ss = sessions(d); const write = () => { d.sessions_json = JSON.stringify(ss); collect(); tabDetails(); };
    const msg = t => { $('#sesmsg').innerHTML = t ? `<div class="fixhint">⚠ ${t}</div>` : ''; };
    tb.querySelectorAll('[data-ses]').forEach(b => b.onclick = e => { if (e.target.dataset.rmt) return; const s = ss[+b.dataset.ses]; s.open = s.open === false; write(); });
    tb.querySelectorAll('[data-rmt]').forEach(x => x.onclick = e => { e.stopPropagation(); ss.splice(+x.dataset.rmt, 1); write(); });
    tb.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { const list = ss.filter(s => s.date === b.dataset.day); const anyOpen = list.some(s => s.open !== false); list.forEach(s => s.open = !anyOpen); write(); });
    const addTime = (date, raw) => { const t = normTime(raw); if (!t) return msg(`“${esc(raw)}” isn't a time. Type it like 10:00 AM or 2:00 PM.`);
      if (ss.some(s => s.date === date && tmin(s.time) === tmin(t))) return msg(`${t} already exists on that day.`);
      ss.push({ date, time: t, capacity: null, open: true }); write(); };
    tb.querySelectorAll('[data-addtb]').forEach(b => b.onclick = () => addTime(b.dataset.addtb, tb.querySelector(`[data-newt="${b.dataset.addtb}"]`).value));
    tb.querySelectorAll('[data-newt]').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') addTime(i.dataset.newt, i.value); });
    $('#addday')?.addEventListener('click', () => { const dd = $('#newday').value; if (!dd) return msg('Pick a date first.'); addTime(dd, $('#newdaytime').value || '10:00 AM'); });
  }
  const mapQuery = () => [d.venue_name, d.venue_address, d.city, d.province, d.postal_code].filter(Boolean).join(', ');

  function tabDetails() {
    const tax = S.settings.provinces_tax || {}; const vn = S.venues.find(v => v.id === d.venue_id) || {};
    const q = mapQuery();
    const venueBoxes = isChild ? '' : `
      <div class="box"><h5><span class="em">🏛</span>Venue details</h5><div class="row">${F('venue_cost', 'Venue cost <span>— total $, approximate is OK</span>', 'text', 'inputmode="decimal" placeholder="450"')}${F('capacity', 'Capacity <span>— seats per session</span>', 'text', 'inputmode="numeric" placeholder="40"')}</div>
        <div class="row">${sel('province', 'Province', [['', '—'], ...Object.keys(tax).map(k => [k, k])])}${F('tax_amount', 'Tax (CAD)', 'text', 'inputmode="decimal"')}</div><div class="hint" id="taxhint"></div>
        ${F('venue_cost_details', 'Details <span>— optional</span>', 'textarea', 'placeholder="350 rent + 100 deposit, 2 days"')}</div>
      <div class="box"><h5><span class="em">📍</span>Where <span class="r lpill" style="background:#fef3c7;color:#92400e">sent to customers</span></h5>
        <div class="f"><label>From the venue archive</label><select id="venuepick"><option value="">— pick a saved venue, or fill in below —</option>${S.venues.map(v => `<option value="${v.id}" ${d.venue_id === v.id ? 'selected' : ''}>${esc(v.name)} · ${esc(v.city || '')}</option>`).join('')}</select></div>
        ${F('venue_name', 'Venue name')}${F('venue_address', 'Venue address <span>— required from Venue Secured on</span>', 'text', 'placeholder="205 Resource Rd"')}
        <div class="row">${F('city', 'City')}${F('postal_code', 'Postal code', 'text', 'placeholder="K7P 0K1"')}</div>${F('maps_link', 'Google Maps link <span>— optional</span>', 'text', 'placeholder="https://maps.app.goo.gl/…"')}
        <div class="mapbox" id="mapbox">${q.length > 6 ? `<iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${encodeURIComponent(q)}&output=embed"></iframe><a target="_blank" rel="noopener" href="${esc(d.maps_link || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`)}">Open in Google Maps ↗</a>` : '<span class="hint">Enter the address to see it on the map — check the pin is the right place.</span>'}</div></div>
      <div class="box"><h5><span class="em">☎️</span>Venue contact</h5><div class="f"><label>Name</label><input id="vc_name" value="${esc(vn.contact_name || '')}"></div><div class="row"><div class="f"><label>Email</label><input id="vc_email" value="${esc(vn.contact_email || '')}" placeholder="events@venue.ca"></div><div class="f"><label>Phone</label><input id="vc_phone" value="${esc(vn.contact_phone || '')}" placeholder="(705) 555-0123"></div></div><div class="hint">Saved to the venue archive and to GHL as a contact tagged “venue contact”.</div></div>`;
    $('#tabbody').innerHTML = `<div class="cards">${whenBox()}${venueBoxes}
      <div class="box"><h5><span class="em">🙋</span>People</h5><div class="f"><label>Assignees</label><div class="multi">${S.users.map(u => `<label class="${String(d.assignees || '').split(',').includes(u.id) ? 'on' : ''}"><input type="checkbox" data-assignee="${u.id}" ${String(d.assignees || '').split(',').includes(u.id) ? 'checked' : ''} hidden>${esc(u.name)}</label>`).join('')}</div></div>
        <div class="row">${sel('priority', 'Priority', [['', '—'], ['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']])}${sel('listing_status', 'Listing', [['Not yet', 'Not yet'], ['In progress', 'In progress'], ['Listed', 'Listed']])}</div></div>
      <div class="box"><h5><span class="em">📝</span>Notes</h5>${lang === 'fr' ? F('description_fr', 'Description (français)', 'textarea') : F('description_en', 'Description', 'textarea', 'placeholder="What is this about?"')}${F('venue_notes', 'Venue notes', 'textarea')}</div>
      <div class="box full"><h5><span class="em">🔗</span>Links & Shopify</h5><div class="row">${F('event_link', 'Event link <span>— product page</span>', 'text', 'placeholder="https://artmastersclass.ca/products/…"')}${F('shopify_product_handle', 'Shopify product handle(s) <span>— checked every 4 h</span>', 'text', 'placeholder="mosaic-lamp-workshop-kingston"')}</div>
        ${isChild ? '<p class="hint">Tickets for this workshop are counted from the location’s Shopify sessions, using orders whose product name contains “' + esc(wtype(d.workshop_type).match || d.workshop_type) + '”.</p>' : `<div class="f"><label>Linked Shopify sessions <span>— tickets are counted from these; new sessions in the same city & dates are picked up automatically</span></label><textarea data-k="shopify_event_gid" placeholder="Use “Choose from Shopify” or paste gid://shopify/Metaobject/… (comma separated)">${esc(d.shopify_event_gid || '')}</textarea></div>
        <button class="btn sm" id="pickshop">🛍 Choose from Shopify…</button><div id="shoplist"></div>`}</div></div>`;
    const tb = $('#tabbody');
    wireWhen(tb);
    tb.querySelectorAll('[data-assignee]').forEach(c => c.onchange = () => c.parentElement.classList.toggle('on', c.checked));
    tb.querySelectorAll('[data-k],#vc_email,#vc_phone').forEach(i => i.addEventListener('blur', () => { collect(); validateForm(root, d); }));
    if (isChild) return;
    $('#venuepick').onchange = e => { const v = S.venues.find(x => x.id === e.target.value); if (!v) return; collect(); Object.assign(d, { venue_id: v.id, venue_name: v.name, venue_address: v.address, city: v.city, province: v.province, postal_code: v.postal_code, maps_link: v.maps_link }); if (!d.capacity && v.capacity) d.capacity = v.capacity; tabDetails(); };
    const taxCalc = () => { const prov = tb.querySelector('[data-k="province"]').value; const t = tax[prov]; const cost = Number(String(tb.querySelector('[data-k="venue_cost"]').value).replace(/[$,]/g, '') || 0);
      $('#taxhint').textContent = t ? `${prov}: ${t.type} ${t.rate}% → $${(cost * t.rate / 100).toFixed(2)} tax` : 'Pick a province to calculate tax.';
      if (t) { const ti = tb.querySelector('[data-k="tax_amount"]'); if (!ti.dataset.touched && cost) ti.value = (cost * t.rate / 100).toFixed(2); d.tax_type = t.type; } };
    tb.querySelector('[data-k="venue_cost"]').oninput = taxCalc; tb.querySelector('[data-k="province"]').onchange = taxCalc; tb.querySelector('[data-k="tax_amount"]').oninput = e => e.target.dataset.touched = 1; taxCalc();
    const remap = () => { collect(); const q2 = mapQuery(); if (q2.length > 6) $('#mapbox').innerHTML = `<iframe loading="lazy" src="https://www.google.com/maps?q=${encodeURIComponent(q2)}&output=embed"></iframe><a target="_blank" rel="noopener" href="${esc(d.maps_link || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q2)}`)}">Open in Google Maps ↗</a>`; };
    for (const k of ['venue_name', 'venue_address', 'city', 'postal_code', 'maps_link']) tb.querySelector(`[data-k="${k}"]`).addEventListener('change', remap);
    $('#pickshop').onclick = async () => { $('#shoplist').innerHTML = '<p class="hint">Loading Shopify pop-ups…</p>'; S.shopifyEvents ||= await api('shopify-events');
      $('#shoplist').innerHTML = `<div class="f" style="margin-top:8px"><select id="shopsel"><option value="">— choose a pop-up —</option>${S.shopifyEvents.map(e => `<option value="${e.gids.join(',')}">${esc(e.city ? e.city.replace(/\b\w/g, x => x.toUpperCase()) : (e.venue_address || e.products[0] || '').split(',').slice(0, 3).join(','))} · ${e.first}${e.last !== e.first ? ' → ' + e.last : ''} · ${e.sessions.length} sessions · ${e.sold} sold${e.linked ? ' (linked)' : ''}</option>`).join('')}</select></div>`;
      $('#shopsel').onchange = ev => { tb.querySelector('[data-k="shopify_event_gid"]').value = ev.target.value; }; };
  }

  // ----- Sales (read-only numbers) -----
  async function tabSales() {
    const loc = isChild ? parent : d; const ss = sessions(loc); const ws = kids(loc);
    const soldIn = (c, s) => sessions(c).find(x => x.date === s.date && tmin(x.time) === tmin(s.time))?.sold || 0;
    const own = isChild ? sessions(d) : ss;
    $('#tabbody').innerHTML = `<div class="box"><h5><span class="em">🎟</span>Sales by session ${loc.shopify_event_gid ? '<button class="btn sm r" id="rs">↻ Refresh from Shopify</button>' : ''}</h5>
      <div class="tablewrap"><table class="grid"><thead><tr><th>Day</th><th>Time</th><th>Booking</th>${!isChild ? ws.map(c => `<th>${esc(wtype(c.workshop_type).label)}</th>`).join('') : ''}<th>${isChild ? esc(wtype(d.workshop_type).label) : 'Total'}</th><th>Capacity</th><th>Full</th></tr></thead><tbody>${own.map(s => { const cap = capOf(s, loc); const tot = isChild ? (s.sold || 0) : (s.sold || 0); const locS = ss.find(x => x.date === s.date && tmin(x.time) === tmin(s.time)) || s; const p = cap ? Math.round((locS.sold || 0) / cap * 100) : null; return `<tr>
        <td>${fmt(s.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>${esc(s.time)}</td><td><span class="lpill ${locS.open !== false ? 'yes' : ''}">${locS.open !== false ? 'Open' : 'Closed'}</span></td>
        ${!isChild ? ws.map(c => `<td>${soldIn(c, s)}</td>`).join('') : ''}<td><b>${tot}</b>${s.from_shopify ? ' <span class="hint">added from Shopify</span>' : ''}</td><td>${cap || '—'}</td><td>${p != null ? `<span class="pct ${pctCls(p)}">${p}%</span>` : ''}</td></tr>`; }).join('') || `<tr><td colspan="7" class="hint">No sessions yet — add them in Details → When.</td></tr>`}</tbody></table></div>
      <p class="hint">${isChild ? `${esc(wtype(d.workshop_type).label)} sold: <b>${Number(d.tickets_sold) || 0}</b> · whole location: <b>${Number(loc.tickets_sold) || 0}</b>${capTotal(loc) ? ` of ${capTotal(loc)}` : ''}` : `Total sold: <b>${Number(loc.tickets_sold) || 0}</b>${capTotal(loc) ? ` of ${capTotal(loc)}` : ''}${ws.length ? ' — all workshops share the same seats.' : ''}`}. From paid Shopify orders; refunds and cancellations come off automatically.</p></div>
      <div class="box" style="margin-top:14px"><h5><span class="em">🧾</span>Bookings</h5><div id="bk" class="hint">${loc.shopify_event_gid ? 'Loading…' : 'Link Shopify sessions on the Details tab to see bookings.'}</div></div>`;
    if ($('#rs')) $('#rs').onclick = async () => { $('#rs').textContent = 'Refreshing…'; await api(`events/${loc.id}/refresh-sales`, { method: 'POST' }); await loadEvents(); const fresh = S.events.find(e => e.id === d.id); if (fresh) Object.assign(d, fresh, { sessions_json: isChild ? fresh.sessions_json : d.sessions_json === loc.sessions_json ? fresh.sessions_json : d.sessions_json }); if (isChild) Object.assign(parent, S.events.find(e => e.id === parent.id)); tabSales(); toast('Sales refreshed'); };
    if (loc.shopify_event_gid) { const b = await api(`events/${d.id}/bookings`); if (!$('#bk')) return; const wOf = t => (S.settings.workshop_types || []).find(w => String(t || '').toLowerCase().includes(String(w.match || w.key).toLowerCase()));
      $('#bk').innerHTML = b.length ? `<div class="tablewrap"><table class="grid"><thead><tr><th>Order</th><th>Customer</th><th>Workshop</th><th>Session</th><th>Tickets</th><th>Option</th><th>Paid</th><th>Status</th></tr></thead><tbody>${b.sort((x, y) => String(x.date_key + x.time_label).localeCompare(y.date_key + y.time_label)).map(x => { const w = wOf(x.product_title); return `<tr><td><span class="code">${esc(x.order_name)}</span></td><td>${esc(x.customer_name)}<div class="hint">${esc(x.customer_email)}</div></td><td>${w ? `<span class="wt" style="background:${w.color || '#64748b'}">${esc(w.label)}</span>` : `<span class="hint">${esc(x.product_title)}</span>`}</td><td>${esc(x.date_key)} ${esc(x.time_label)}</td><td>${x.qty}${x.refunded_qty ? ` <span class="hint">(${x.refunded_qty} refunded)</span>` : ''}</td><td>${esc(x.lamp_type)}</td><td>$${Number(mval(x.amount) || 0).toFixed(2)}</td><td><span class="lpill ${x.status === 'paid' ? 'yes' : ''}">${esc(x.status)}</span></td></tr>`; }).join('')}</tbody></table></div>` : 'No bookings yet.'; }
  }

  // ----- Files (Google Drive: Events › list › event) + creatives attached from the pool -----
  async function tabFiles() {
    const loc = isChild ? parent : d; const attached = J(d.creatives_json, []);
    if (!S.drive) { $('#tabbody').innerHTML = driveNotice(); return; }
    $('#tabbody').innerHTML = '<p class="hint">Loading files…</p>';
    let r; try { r = await api(`files?event_id=${loc.id}`); } catch (e) { $('#tabbody').innerHTML = `<div class="fixhint">⚠ ${esc(e.message)}</div>`; return; }
    if (!$('#tabbody')) return;
    $('#tabbody').innerHTML = `<div class="box"><h5><span class="em">📎</span>Files ${isChild ? '<span class="hint">(shared with the location)</span>' : ''}<a class="r btn sm" target="_blank" rel="noopener" href="${esc(r.url)}">Open in Drive ↗</a></h5>
      ${canEdit() ? `<label class="drop" id="drop"><input type="file" id="fu" multiple accept="${ACCEPT}" hidden><b>＋ Upload files</b><span class="hint">Contracts, invoices, floor plans… PDF, Word, Excel, PowerPoint, JPG, PNG, HEIC, MP4 — drag here or click</span></label><div id="upmsg"></div>` : ''}
      <div class="files">${r.files.map(f => fileRow(f)).join('') || '<p class="hint">No files yet.</p>'}</div></div>
      <div class="box" style="margin-top:14px"><h5><span class="em">🎨</span>Creatives used for this event ${canEdit() ? '<button class="btn sm r" id="addcr">＋ Add from Creatives</button>' : ''}</h5>
      <div class="crgrid">${attached.map(c => crTile(c, true)).join('') || '<p class="hint">Pick images or files from the Creatives pool.</p>'}</div><div id="crpick"></div></div>`;
    wireFileRows($('#tabbody'), () => tabFiles());
    if ($('#fu')) wireUpload($('#drop'), $('#fu'), 'files', { event_id: loc.id }, () => tabFiles());
    const saveCr = async list => { d.creatives_json = JSON.stringify(list); const upd = await api(`events/${d.id}`, { method: 'PUT', body: { creatives_json: d.creatives_json } }); Object.assign(S.events.find(e => e.id === d.id) || {}, upd); tabFiles(); };
    $('#tabbody').querySelectorAll('[data-uncr]').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); saveCr(attached.filter(c => c.id !== b.dataset.uncr)); });
    $('#addcr')?.addEventListener('click', async () => { $('#crpick').innerHTML = '<p class="hint">Loading creatives…</p>'; const pool = (await api('creatives')).files.filter(f => !attached.some(a => a.id === f.id));
      $('#crpick').innerHTML = pool.length ? `<p class="hint">Click to attach:</p><div class="crgrid">${pool.map(f => `<div class="crtile pick" data-pick="${f.id}">${crInner(f)}</div>`).join('')}</div>` : '<p class="hint">Nothing new in the Creatives pool — upload on the Creatives page.</p>';
      $('#crpick').querySelectorAll('[data-pick]').forEach(t => t.onclick = () => { const f = pool.find(x => x.id === t.dataset.pick); saveCr([...attached, { id: f.id, name: f.name, mimeType: f.mimeType, thumbnailLink: f.thumbnailLink, webViewLink: f.webViewLink }]); }); });
  }

  // ----- Alerts for this event -----
  async function tabAlerts() {
    const loc = isChild ? parent : d;
    $('#tabbody').innerHTML = '<p class="hint">Loading alerts…</p>';
    const list = await api(`alerts?event_id=${loc.id}`).catch(() => []); if (!$('#tabbody')) return;
    const open = list.filter(a => a.status === 'open'), done = list.filter(a => a.status !== 'open');
    $('#tabbody').innerHTML = `<div class="box"><h5><span class="em">⚠</span>Alerts <button class="btn sm r" id="chk">🔎 Check website now</button></h5>
      <p class="hint" style="margin-top:0">Checked automatically every 4 hours from “${esc(statusOf(S.settings.alert_rules?.check_from_status || 'ready_for_sale').label)}” on: every open session here must be live on artmastersclass.ca (Shopify event data), and closed sessions must not be bookable. Nearby-event alerts appear when two locations are under ${S.settings.alert_rules?.distance_km || 50} km and ${S.settings.alert_rules?.weeks || 8} weeks apart.${loc.last_site_check ? ` Last check: ${new Date(loc.last_site_check).toLocaleString('en-CA')}.` : ''}</p>
      <div id="chkmsg"></div>
      ${open.map(a => alertRow(a)).join('') || '<p class="okt">✓ No open alerts.</p>'}
      ${done.length ? `<details style="margin-top:10px"><summary class="hint">History (${done.length})</summary>${done.map(a => alertRow(a)).join('')}</details>` : ''}</div>`;
    $('#tabbody').querySelectorAll('[data-arow]').forEach(x => x.onclick = () => openAlert(list.find(a => a.id === x.dataset.arow), () => { loadAlerts().then(() => { if ($('#tabbody')) draw(); }); }));
    $('#chk').onclick = async () => { $('#chk').disabled = true; $('#chk').textContent = 'Checking…';
      try { const r = await api(`events/${loc.id}/check`, { method: 'POST' }); await loadAlerts(); $('#chkmsg').innerHTML = r.skipped ? '' : `<div class="${r.problems ? 'fixhint' : 'okt'}">${r.problems ? `⚠ ${r.problems} of ${r.checked} sessions have a problem.` : `✓ All ${r.checked} sessions match the website.`}</div>`; setTimeout(() => $('#tabbody') && draw(), 1200); }
      catch (e) { $('#chkmsg').innerHTML = `<div class="fixhint">⚠ ${esc(e.message)}</div>`; $('#chk').disabled = false; $('#chk').textContent = '🔎 Check website now'; } };
  }

  async function tabSubtasks() {
    $('#tabbody').innerHTML = '<p class="hint">Loading…</p>'; const list = await api(`subtasks?event_id=${d.id}`);
    const drawS = () => { $('#tabbody').innerHTML = `<div class="box"><h5><span class="em">☑</span>Subtasks <span class="r hint">${list.filter(t => t.done === 'true').length}/${list.length} done</span></h5>${list.map(t => `<div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line2)">
        <input type="checkbox" data-done="${t.id}" ${t.done === 'true' ? 'checked' : ''} ${canEdit() ? '' : 'disabled'}><span style="flex:1;${t.done === 'true' ? 'text-decoration:line-through;color:#94a3b8' : ''}">${esc(t.title)}</span>
        <span class="hint">${t.assignee ? esc(userName(t.assignee)) : ''} ${t.due_date ? '· due ' + esc(day(t.due_date)) : ''}</span>${canEdit() ? `<button class="btn sm danger" data-rm="${t.id}">✕</button>` : ''}</div>`).join('') || '<p class="hint">No subtasks yet.</p>'}
      ${canEdit() ? `<div class="row" style="margin-top:12px"><div class="f" style="flex:3"><input id="st_t" placeholder="Add a new subtask…"></div><div class="f"><select id="st_a"><option value="">Assignee</option>${S.users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></div><div class="f"><input id="st_d" type="date"></div><div><button class="btn primary" id="st_add">Add</button></div></div>` : ''}</div>`;
      const tb = $('#tabbody');
      tb.querySelectorAll('[data-done]').forEach(c => c.onchange = async () => { const t = list.find(x => x.id === c.dataset.done); t.done = String(c.checked); await api(`subtasks/${t.id}`, { method: 'PUT', body: { done: t.done } }); drawS(); });
      tb.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { await api(`subtasks/${b.dataset.rm}`, { method: 'DELETE' }); list.splice(list.findIndex(x => x.id === b.dataset.rm), 1); drawS(); });
      if ($('#st_add')) $('#st_add').onclick = async () => { const title = $('#st_t').value.trim(); if (!title) return; const t = await api('subtasks', { method: 'POST', body: { title, event_id: d.id, assignee: $('#st_a').value || undefined, due_date: $('#st_d').value || undefined, sort_order: list.length } }); list.push(t); drawS(); }; };
    drawS();
  }

  function tabMove() {
    const lists = H().projects.flatMap(p => (p.folders || []).flatMap(f => (f.lists || []).map(l => ({ id: l.id, label: `${p.name} › ${f.name} › ${l.name}`, p: p.id, f: f.id }))));
    $('#tabbody').innerHTML = `<div class="box"><h5><span class="em">⇄</span>Move or copy this event</h5><div class="f"><label>Destination list</label><select id="dest">${lists.map(l => `<option value="${l.id}" ${d.list_id === l.id ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select></div>
      <div class="row" style="max-width:420px"><button class="btn primary" id="mv">Move here</button><button class="btn" id="cp">Copy to this list</button></div>
      <p class="hint">Workshop pages move with the location. Copy duplicates the event's details, venue and session times (without Shopify links or sales) — handy for repeating a city.</p></div>`;
    const target = () => lists.find(l => l.id === $('#dest').value);
    $('#mv').onclick = async () => { const t = target(); if (!t) return; const upd = await api(`events/${d.id}`, { method: 'PUT', body: { list_id: t.id, folder_id: t.f, project_id: t.p } }); Object.assign(S.events.find(e => e.id === d.id), upd); await loadEvents(); close(); render(); toast('Moved'); };
    $('#cp').onclick = async () => { const t = target(); if (!t) return; collect(); const copy = { ...d, list_id: t.id, folder_id: t.f, project_id: t.p, name: `${d.name} (copy)`, status: statuses()[0]?.key, shopify_event_gid: '', tickets_sold: 0, readiness_json: '{}', drive_folder_id: '', creatives_json: '', lat: '', lng: '', sessions_json: JSON.stringify(sessions(d).map(s => ({ date: s.date, time: s.time, capacity: s.capacity, open: s.open }))) };
      delete copy.event_code; delete copy._workshops; const c = await api('events', { method: 'POST', body: clean(copy) }); S.events.push(c); close(); render(); toast(`Copied as ${c.event_code}`); };
  }

  async function loadFeed() {
    const items = await api(`activity?event_id=${d.id}`).catch(() => []);
    if (!$('#feed')) return;
    $('#feed').innerHTML = items.map(a => `<div class="it"><b>${esc(a.author_name)}</b>${a.type === 'comment' ? '' : ` <span>${esc(String(a.summary || '').replace(a.author_name, '').trim())}</span>`}<span class="t">${new Date(a.created_at).toLocaleString('en-CA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>${a.type === 'comment' ? `<p>${esc(a.body)}</p>` : ''}</div>`).join('') || '<p class="hint">No activity yet.</p>';
    const mentions = new Set();
    $('#mention').onchange = e => { if (e.target.value) { mentions.add(e.target.value); $('#cm').value += `@${userName(e.target.value)} `; e.target.value = ''; } };
    $('#post').onclick = async () => { const body = $('#cm').value.trim(); if (!body) return; await api('activity', { method: 'POST', body: { event_id: d.id, body, mentions: [...mentions] } }); $('#cm').value = ''; toast('Posted'); loadFeed(); };
  }

  function clean(o) {
    const out = { ...o };
    for (const k of ['venue_cost', 'tax_amount']) if (k in out) out[k] = money(String(mval(out[k]) || 0).replace(/[$,]/g, ''));
    if ('capacity' in out) out.capacity = out.capacity === '' || out.capacity == null ? undefined : Number(out.capacity);
    for (const k of ['start_date', 'end_date']) out[k] = day(out[k]) || undefined;
    delete out._updated; delete out.id; delete out._workshops; delete out.global_link;
    if (isChild) for (const k of ['sessions_json', 'capacity', 'start_date', 'end_date', 'venue_cost', 'tax_amount', 'shopify_event_gid']) delete out[k];
    Object.keys(out).forEach(k => out[k] === undefined && delete out[k]);
    return out;
  }
  async function save() {
    collect(); $('#ferr').textContent = '';
    if (tab !== 'details') { tab = 'details'; draw(); collect(); }
    const v = validateForm(root, d);
    if (v.errs.length) { $('#ferr').textContent = `Fix ${v.errs.length} field${v.errs.length > 1 ? 's' : ''} first: ${v.errs[0]}`; root.querySelector('.bad')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (v.warns.length && !$('#save').dataset.warned) { $('#save').dataset.warned = 1; $('#ferr').innerHTML = `<span style="color:#b45309">💡 ${esc(v.warns[0])} — click ${isNew ? 'Create' : 'Update'} again to save anyway.</span>`; return; }
    const out = clean(d);
    try {
      $('#save').disabled = true;
      if (!isChild && out.venue_name && $('#vc_name')) {
        const vc = { name: out.venue_name, address: out.venue_address, city: out.city, province: out.province, postal_code: out.postal_code, maps_link: out.maps_link, capacity: out.capacity, contact_name: $('#vc_name').value, contact_email: $('#vc_email').value, contact_phone: $('#vc_phone').value };
        Object.keys(vc).forEach(k => (vc[k] === '' || vc[k] === undefined) && delete vc[k]);
        const v2 = out.venue_id ? await api(`venues/${out.venue_id}`, { method: 'PUT', body: vc }) : await api('venues', { method: 'POST', body: { ...vc, times_used: 1 } });
        out.venue_id = v2.id; if (v2.ghl_contact_id) out.venue_contact_id = v2.ghl_contact_id; await loadVenues();
      }
      const saved = isNew ? await api('events', { method: 'POST', body: out }) : await api(`events/${d.id}`, { method: 'PUT', body: out });
      if (isNew) for (const k of d._workshops || []) await api(`events/${saved.id}/workshops`, { method: 'POST', body: { type: k } }).catch(e => toast(e.message, 6000));
      await Promise.all([loadEvents(), loadAlerts()]);
      const na = alertsOf(saved).length;
      toast(isNew ? `Created ${saved.event_code}${na ? ` — ▲ ${na} alert${na > 1 ? 's' : ''} to check` : ''}` : `Saved${na ? ` — ▲ ${na} open alert${na > 1 ? 's' : ''}` : ''}`, na ? 6000 : 3500); close(); render();
    } catch (e) { $('#ferr').textContent = e.message; $('#save').disabled = false; }
  }
  draw();
}

// ---------- shared: Drive files, creatives tiles, alerts ----------
const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.jpg,.jpeg,.png,.gif,.webp,.heic,.svg,.mp4,.mov,.zip,.txt';
const OKFILE = /\.(pdf|docx?|xlsx?|csv|pptx?|jpe?g|png|gif|webp|heic|svg|mp4|mov|zip|txt)$/i;
const fsize = b => !b ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const ficon = m => /pdf/.test(m) ? '📕' : /word|document/.test(m) ? '📘' : /sheet|excel|csv/.test(m) ? '📗' : /presentation|powerpoint/.test(m) ? '📙' : /image/.test(m) ? '🖼' : /video/.test(m) ? '🎬' : '📄';
const fileRow = f => `<div class="frow"><span class="fi">${ficon(f.mimeType)}</span><a target="_blank" rel="noopener" href="${esc(f.webViewLink)}">${esc(f.name)}</a><span class="hint">${fsize(+f.size)} · ${new Date(f.modifiedTime).toLocaleDateString('en-CA')}</span>${canEdit() ? `<button class="btn sm danger" data-trash="${f.id}" title="Move to Drive trash">✕</button>` : ''}</div>`;
const crInner = f => `${/image/.test(f.mimeType) && f.thumbnailLink ? `<img src="${esc(f.thumbnailLink)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'big',textContent:'🖼'}))">` : `<span class="big">${ficon(f.mimeType)}</span>`}<span class="cn">${esc(f.name)}</span>`;
const crTile = (f, removable) => `<a class="crtile" target="_blank" rel="noopener" href="${esc(f.webViewLink)}">${crInner(f)}${removable && canEdit() ? `<i data-uncr="${f.id}" title="Remove from this event">✕</i>` : ''}</a>`;
function wireFileRows(el, after) { el.querySelectorAll('[data-trash]').forEach(b => b.onclick = async () => { if (b.dataset.armed) { await api(`files/${b.dataset.trash}`, { method: 'DELETE' }); toast('Moved to Drive trash'); after(); } else { b.dataset.armed = 1; b.textContent = 'Delete?'; } }); }
function wireUpload(drop, input, endpoint, extra, after) {
  const go = async files => {
    const bad = [...files].filter(f => !OKFILE.test(f.name)); if (bad.length) { $('#upmsg').innerHTML = `<div class="fixhint">⚠ ${esc(bad.map(f => f.name).join(', '))}: file type not accepted. Use PDF, Word, Excel, PowerPoint, images (JPG, PNG, HEIC…) or MP4/MOV.</div>`; }
    const okf = [...files].filter(f => OKFILE.test(f.name)); let i = 0;
    for (const f of okf) { i++; $('#upmsg').innerHTML = `<p class="hint">Uploading ${i}/${okf.length}: ${esc(f.name)}…</p>`;
      try { const { uploadUrl } = await api(`${endpoint}/upload-url`, { method: 'POST', body: { ...extra, name: f.name, mimeType: f.type || 'application/octet-stream' } });
        const r = await fetch(uploadUrl, { method: 'PUT', body: f }); if (!r.ok) throw new Error(`Google Drive said ${r.status}`); }
      catch (e) { $('#upmsg').innerHTML = `<div class="fixhint">⚠ ${esc(f.name)}: ${esc(e.message)}</div>`; return; } }
    if (okf.length) { toast(`Uploaded ${okf.length} file${okf.length > 1 ? 's' : ''}`); after(); }
  };
  input.onchange = () => go(input.files);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); go(e.dataTransfer.files); };
}
const driveNotice = () => `<div class="box"><h5><span class="em">🔌</span>Connect Google Drive</h5><p>Files and creatives are stored in your Google Shared Drive. ${S.access.admin ? 'To switch this on, add the Google service account to Netlify (GOOGLE_SA_EMAIL, GOOGLE_SA_KEY, DRIVE_ROOT_FOLDER_ID) — see Settings → Google Drive.' : 'Ask an admin to connect it.'}</p></div>`;
const ATYPE = { website: ['Website', '#dc2626'], proximity: ['Nearby event', '#d97706'] };
const alertRow = a => `<div class="arow ${a.status}" data-arow="${a.id}"><span class="atype" style="background:${(ATYPE[a.type] || ['', '#64748b'])[1]}">${(ATYPE[a.type] || [a.type])[0]}</span><b>${esc(a.title)}</b><span class="hint">${a.status === 'open' ? `since ${new Date(a.first_seen).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' })}${+a.attempts ? ` · ${a.attempts} fix attempt${+a.attempts > 1 ? 's' : ''}` : ''}` : `${esc(a.status.replace('_', ' '))}${a.resolved_by ? ' by ' + esc(a.resolved_by) : ''}`}</span><span class="go">›</span></div>`;
function openAlert(a, after) {
  const holder = document.createElement('div'); holder.id = 'alert-root'; document.body.appendChild(holder);
  const close = () => holder.remove(); const ev = S.events.find(e => e.id === a.event_id), other = S.events.find(e => e.id === a.other_event_id);
  let msg = '';
  const drawA = () => {
    const forceable = a.status === 'open' && (+a.attempts >= 1);
    holder.innerHTML = `<div class="overlay" style="z-index:60"><div class="modal small"><div class="mleft"><div class="mhead"><div class="kick"><span class="atype" style="background:${(ATYPE[a.type] || ['', '#64748b'])[1]}">${(ATYPE[a.type] || [a.type])[0]} alert</span> · ${esc(a.status.replace('_', ' '))}</div><h3 style="margin:6px 0 4px;font-size:19px">${esc(a.title)}</h3></div>
      <div class="mbody"><div class="adetail">${esc(a.details || '')}</div>
        <p class="hint">First seen ${a.first_seen ? new Date(a.first_seen).toLocaleString('en-CA') : '—'} · last checked ${a.last_checked ? new Date(a.last_checked).toLocaleString('en-CA') : '—'}${+a.attempts ? ` · ${a.attempts} fix attempt${+a.attempts > 1 ? 's' : ''}` : ''}</p>
        <div class="row" style="gap:8px;flex-wrap:wrap">${ev ? `<button class="btn" data-open="${ev.id}">Open ${esc(ev.name)}</button>` : ''}${other ? `<button class="btn" data-open="${other.id}">Open ${esc(other.name)}</button>` : ''}</div>
        <div id="amsg">${msg}</div></div>
      <div class="mfoot"><button class="btn" id="ac">Close</button><span class="sp"></span>${a.status === 'open' && canEdit() ? `${a.type === 'proximity' ? '<button class="btn" id="aclear">Clear — this is intended</button>' : ''}${forceable ? '<button class="btn danger" id="aforce" title="Only if the alert itself is wrong">Force fix alert</button>' : ''}<button class="btn primary" id="afix">${a.type === 'website' ? 'Fix alert (re-check website)' : 'Fix alert (re-check)'}</button>` : ''}</div></div></div></div>`;
    holder.querySelector('#ac').onclick = close; holder.querySelector('.overlay').onclick = e => { if (e.target.classList.contains('overlay')) close(); };
    holder.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { close(); openEvent(S.events.find(e => e.id === b.dataset.open), 'alerts'); });
    const done = async t => { await loadAlerts(); toast(t); close(); if (after) after(); else render(); };
    holder.querySelector('#afix')?.addEventListener('click', async e => { e.target.disabled = true; e.target.textContent = 'Checking…';
      try { const r = await api(`alerts/${a.id}/fix`, { method: 'POST' }); if (r.ok) return done('✓ Fixed — the re-check passed'); a.attempts = r.attempts; msg = `<div class="fixhint">⚠ ${esc(r.message)} If you're sure it's fixed and the alert is wrong, use “Force fix alert”.</div>`; drawA(); }
      catch (err) { msg = `<div class="fixhint">⚠ ${esc(err.message)}</div>`; drawA(); } });
    holder.querySelector('#aclear')?.addEventListener('click', async () => { await api(`alerts/${a.id}/clear`, { method: 'POST' }); done('Alert cleared'); });
    holder.querySelector('#aforce')?.addEventListener('click', async e => { if (!e.target.dataset.armed) { e.target.dataset.armed = 1; e.target.textContent = 'Click again to force-close'; return; }
      try { await api(`alerts/${a.id}/force`, { method: 'POST', body: { reason: 'Force fixed from alert window' } }); done('Alert force-closed (logged)'); } catch (err) { msg = `<div class="fixhint">⚠ ${esc(err.message)}</div>`; drawA(); } });
  };
  drawA();
}

// ---------- alerts page ----------
async function renderAlerts() {
  await loadAlerts();
  const open = S.alerts.filter(a => a.status === 'open').sort((a, b) => String(b.first_seen).localeCompare(String(a.first_seen)));
  $('#main').innerHTML = `<div class="top"><button class="tog" id="tog" title="Toggle sidebar">☰</button><h2>Alerts</h2><span class="hint">${open.length} open</span><span style="flex:1"></span><button class="btn" id="ar">↻</button></div><div class="content page">
    <p class="hint" style="margin-top:0">Website alerts come from the 4-hourly check of artmastersclass.ca (Shopify event data). Nearby-event alerts appear when two locations are under ${S.settings.alert_rules?.distance_km || 50} km and ${S.settings.alert_rules?.weeks || 8} weeks apart. Click an alert for details and to fix it.</p>
    ${['website', 'proximity'].map(t => { const g = open.filter(a => a.type === t); return g.length ? `<div class="settings-sec"><h3>${ATYPE[t][0]} <span class="hint">${g.length}</span></h3>${g.map(alertRow).join('')}</div>` : ''; }).join('') || '<div class="empty"><b>✓ No open alerts</b>Everything on the Task Hub matches the website, and no locations are too close together.</div>'}</div>`;
  wireTog(); $('#ar').onclick = () => renderAlerts();
  $('#main').querySelectorAll('[data-arow]').forEach(x => x.onclick = () => openAlert(open.find(a => a.id === x.dataset.arow), () => render()));
}

// ---------- creatives page (pool of images/files in Drive › Creatives) ----------
async function renderCreatives() {
  $('#main').innerHTML = `<div class="top"><button class="tog" id="tog" title="Toggle sidebar">☰</button><h2>Creatives</h2><span style="flex:1"></span>${S.drive ? '<button class="btn" id="cro">Open in Drive ↗</button>' : ''}</div><div class="content page" id="crpage">${S.drive ? '<p class="hint">Loading…</p>' : driveNotice()}</div>`;
  wireTog(); if (!S.drive) return;
  let r; try { r = await api('creatives'); } catch (e) { $('#crpage').innerHTML = `<div class="fixhint">⚠ ${esc(e.message)}</div>`; return; }
  const used = id => S.events.filter(e => J(e.creatives_json, []).some(c => c.id === id));
  $('#cro').onclick = () => window.open(r.url, '_blank', 'noopener');
  $('#crpage').innerHTML = `${canEdit() ? `<label class="drop" id="drop"><input type="file" id="fu" multiple accept="${ACCEPT}" hidden><b>＋ Upload creatives</b><span class="hint">Images, PDFs, videos and design files — drag here or click. Then attach them to events from the event’s Files tab.</span></label><div id="upmsg"></div>` : ''}
    <div class="crgrid big">${r.files.map(f => `<div class="crwrap"><a class="crtile" target="_blank" rel="noopener" href="${esc(f.webViewLink)}">${crInner(f)}</a><div class="hint">${used(f.id).map(e => esc(e.name)).join(', ') || 'Not used yet'}${canEdit() ? ` · <a href="#" data-trash="${f.id}">delete</a>` : ''}</div></div>`).join('') || '<div class="empty"><b>No creatives yet</b>Upload the first ones above.</div>'}</div>`;
  if ($('#fu')) wireUpload($('#drop'), $('#fu'), 'creatives', {}, () => renderCreatives());
  $('#crpage').querySelectorAll('[data-trash]').forEach(b => b.onclick = async e => { e.preventDefault(); if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'click again to delete'; return; } await api(`creatives/${b.dataset.trash}`, { method: 'DELETE' }); toast('Moved to Drive trash'); renderCreatives(); });
}
function wireTog() { $('#tog')?.addEventListener('click', () => { S.collapsed = !S.collapsed; $('.shell').classList.toggle('collapsed', S.collapsed); }); }

// ---------- inbox ----------
function renderInbox() {
  $('#main').innerHTML = `<div class="top"><button class="tog" id="tog" title="Toggle sidebar">☰</button><h2>Inbox</h2><button class="btn" id="ir">↻</button></div><div class="content page">${S.inbox.map(a => `<div class="settings-sec" data-ev="${a.event_id}" style="cursor:pointer;${a.unread ? 'border-left:4px solid #ec4899' : ''}"><b>${esc(a.summary)}</b> <span class="hint">· ${new Date(a.created_at).toLocaleString('en-CA')}</span>${a.type === 'comment' ? `<p style="margin:6px 0 0">${esc(a.body)}</p>` : ''}</div>`).join('') || '<div class="empty"><b>Nothing yet</b>Mentions, assignments and status changes on your events show up here.</div>'}</div>`;
  wireTog(); $('#ir').onclick = async () => { await loadInbox(); render(); };
  $('#main').querySelectorAll('[data-ev]').forEach(x => x.onclick = () => { const e = S.events.find(ev => ev.id === x.dataset.ev); if (e) openEvent(e); });
}
async function markRead() { const ids = S.inbox.filter(i => i.unread).map(i => i.id); if (!ids.length) return; await api('inbox', { method: 'POST', body: { ids } }).catch(() => {}); S.inbox.forEach(i => i.unread = false); }

// ---------- record pages ----------
function recordPage({ title, rows, cols, fields, endpoint, reload, empty }) {
  $('#main').innerHTML = `<div class="top"><button class="tog" id="tog" title="Toggle sidebar">☰</button><h2>${title}</h2>${canEdit() ? '<button class="btn go" id="add">✦ Add</button>' : ''}</div><div class="content page">
    ${rows.length ? `<div class="tablewrap"><table class="grid"><thead><tr>${cols.map(c => `<th>${c[1]}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="trow" data-id="${r.id}">${cols.map(c => `<td>${c[2] ? c[2](r) : esc(mval(r[c[0]]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<div class="empty"><b>Nothing here yet</b>${empty}</div>`}</div>`;
  const edit = r => { const d = r ? { ...r } : {}; let armed = false;
    const drawE = () => { $('#drawer-root').innerHTML = `<div class="overlay"><div class="modal small"><div class="mleft"><div class="mhead"><div class="kick">${title}</div><h3 style="margin:4px 0 12px;font-family:ui-serif,Georgia,serif;font-size:22px">${r ? esc(r[fields[0][0]]) : 'Add new'}</h3></div><div class="mbody">${fields.map(([k, l, t, opts]) => `<div class="f"><label>${l}</label>${t === 'select' ? `<select data-k="${k}">${opts.map(o => `<option ${String(d[k] ?? '') === o ? 'selected' : ''}>${o}</option>`).join('')}</select>` : t === 'textarea' ? `<textarea data-k="${k}">${esc(mval(d[k]))}</textarea>` : `<input data-k="${k}" type="${t === 'money' ? 'number' : t || 'text'}" value="${esc(t === 'date' ? day(d[k]) : mval(d[k]))}">`}</div>`).join('')}</div>
      <div class="mfoot">${r && canEdit() ? `<button class="btn danger ${armed ? 'arm' : ''}" id="del">🗑 ${armed ? 'Click again to delete' : 'Delete'}</button>` : ''}<span class="err" id="ferr"></span><span class="sp"></span><button class="btn" id="c">Cancel</button>${canEdit() ? '<button class="btn primary" id="s">Save</button>' : ''}</div></div></div></div>`;
      const close = () => $('#drawer-root').innerHTML = ''; $('#c').onclick = close;
      const grab = () => $('#drawer-root').querySelectorAll('[data-k]').forEach(i => d[i.dataset.k] = i.value);
      if ($('#del')) $('#del').onclick = async () => { if (!armed) { grab(); armed = true; return drawE(); } await api(`${endpoint}/${r.id}`, { method: 'DELETE' }); close(); await reload(); toast('Deleted'); };
      if ($('#s')) $('#s').onclick = async () => { const body = {}; $('#drawer-root').querySelectorAll('[data-k]').forEach(i => { const f = fields.find(x => x[0] === i.dataset.k); body[i.dataset.k] = f[2] === 'number' ? (i.value === '' ? undefined : Number(i.value)) : f[2] === 'money' ? (i.value === '' ? undefined : money(i.value)) : i.value || undefined; });
        Object.keys(body).forEach(k => body[k] === undefined && delete body[k]);
        try { await api(r ? `${endpoint}/${r.id}` : endpoint, { method: r ? 'PUT' : 'POST', body }); close(); await reload(); toast('Saved'); } catch (e) { $('#ferr').textContent = e.message; } }; };
    drawE(); };
  wireTog(); if ($('#add')) $('#add').onclick = () => edit(null);
  $('#main').querySelectorAll('tr.trow').forEach(tr => tr.onclick = () => edit(rows.find(r => r.id === tr.dataset.id)));
}
const PROV = ['', 'AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
function renderVenues() {
  recordPage({ title: 'Venue Archive', rows: [...S.venues].sort((a, b) => String(a.city).localeCompare(String(b.city))), endpoint: 'venues', empty: 'Venues are added here automatically when you save an event with a venue.',
    reload: async () => { await loadVenues(); render(); },
    cols: [['name', 'Venue', r => `<b>${esc(r.name)}</b><div class="hint">${esc(r.address || '')}</div>`], ['city', 'City'], ['province', 'Prov.'], ['capacity', 'Capacity'], ['typical_cost', 'Typical cost', r => mval(r.typical_cost) ? `$${mval(r.typical_cost)}` : ''], ['contact_name', 'Contact', r => `${esc(r.contact_name || '')}<div class="hint">${esc(r.contact_email || '')} ${esc(r.contact_phone || '')}</div>`], ['ghl_contact_id', 'In GHL', r => r.ghl_contact_id ? '<span class="lpill yes">✓ contact</span>' : '']],
    fields: [['name', 'Venue name'], ['address', 'Address'], ['city', 'City'], ['province', 'Province', 'select', PROV], ['postal_code', 'Postal code'], ['maps_link', 'Google Maps link'], ['capacity', 'Room capacity', 'number'], ['typical_cost', 'Typical cost (CAD)', 'money'], ['contact_name', 'Contact name'], ['contact_email', 'Contact email', 'email'], ['contact_phone', 'Contact phone'], ['notes', 'Notes', 'textarea']] });
}
async function renderLocations() {
  const rows = await api('locations').catch(() => []);
  recordPage({ title: 'Recommended Locations', rows: rows.sort((a, b) => (b.score || 0) - (a.score || 0)), endpoint: 'locations', empty: 'Suggest cities for future pop-ups here.', reload: async () => render(),
    cols: [['city', 'City', r => `<b>${esc(r.city)}</b>`], ['province', 'Prov.'], ['status', 'Status', r => `<span class="lpill ${r.status === 'approved' || r.status === 'scheduled' ? 'yes' : ''}">${esc(r.status || 'suggested')}</span>`], ['score', 'Score'], ['notes', 'Notes']],
    fields: [['city', 'City'], ['province', 'Province', 'select', PROV], ['status', 'Status', 'select', ['suggested', 'approved', 'scheduled', 'rejected']], ['score', 'Score (1–10)', 'number'], ['notes', 'Notes', 'textarea']] });
}

// ---------- import from Shopify ----------
async function renderImport() {
  $('#main').innerHTML = '<div class="top"><h2>Import from Shopify</h2></div><div class="content page"><div class="boot" style="height:200px"><div class="spinner"></div><p>Reading Shopify bookings…</p></div></div>';
  S.shopifyEvents = await api('shopify-events');
  const list = S.shopifyEvents.filter(e => !e.linked && (e.last || '9') >= today());
  $('#main').innerHTML = `<div class="top"><h2>Import from Shopify</h2><button class="btn go" id="imp">✦ Import selected</button></div><div class="content page">
    <p class="hint" style="margin-top:0">Upcoming city pop-ups from Shopify that aren't in the Task Hub yet. Sessions in the same city (from the product name) within 3 days are grouped into one pop-up, and Mosaic/Ceramic workshop pages are created automatically; the Vaughan studio is left out (Settings → Import). Each import lands in Events → year → month and counts tickets per session.</p>
    <div class="tablewrap"><table class="grid"><thead><tr><th><input type="checkbox" id="all"></th><th>Venue</th><th>Dates</th><th>Sessions</th><th>Sold</th><th>Products</th></tr></thead><tbody>${list.map(e => `<tr><td><input type="checkbox" data-gid="${e.id}"></td><td><b>${esc(e.city ? e.city.replace(/\b\w/g, x => x.toUpperCase()) : (e.venue_address || '').split(',')[0] || e.products[0])}</b><div class="hint">${esc((e.venue_address || '').split(',').slice(1).join(','))}</div></td><td><span class="date">${e.first ? fmt(e.first, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date'}${e.last && e.last !== e.first ? ' → ' + fmt(e.last, { day: 'numeric', month: 'short' }) : ''}</span></td><td><div class="sess">${e.sessions.map(s => `<span>${fmt(s.date, { weekday: 'short', day: 'numeric' })} ${esc(s.time)} · ${s.sold}</span>`).join('')}</div></td><td><b>${e.sold}</b></td><td class="hint">${e.products.map(esc).join('<br>')}</td></tr>`).join('') || '<tr><td colspan="6" class="hint">Everything upcoming is already in the Task Hub.</td></tr>'}</tbody></table></div></div>`;
  $('#all').onchange = e => $('#main').querySelectorAll('[data-gid]').forEach(c => c.checked = e.target.checked);
  $('#imp').onclick = async () => { const ids = [...$('#main').querySelectorAll('[data-gid]:checked')].map(c => c.dataset.gid); if (!ids.length) return toast('Select pop-ups first');
    $('#imp').disabled = true; let done = 0; const failed = [];
    for (let i = 0; i < ids.length; i += 4) { const r = await api('shopify-import', { method: 'POST', body: { ids: ids.slice(i, i + 4) } }); done += r.created; failed.push(...(r.failed || [])); $('#imp').textContent = `Imported ${done}/${ids.length}…`; }
    const b = await api('bootstrap'); S.settings = b.settings; await loadEvents(); S.shopifyEvents = null; S.page = 'hub'; S.listId = null; render(); toast(failed.length ? `Imported ${done}. ${failed.length} failed: ${failed[0]}` : `Imported ${done} pop-ups`, 7000); };
}

// ---------- settings ----------
function renderSettings() {
  const st = S.settings; const eds = []; const T = (key, title, cols, hint = '') => eds.push({ key, title, cols, hint, rows: structuredClone(st[key] || []) });
  const fieldKeys = ['start_date', 'end_date', 'sessions_json', 'capacity', 'venue_name', 'venue_address', 'postal_code', 'venue_cost', 'venue_contact_id', 'event_link', 'shopify_product_handle', 'description_en', 'description_fr', 'name_fr'];
  const statusKeys = statuses().map(s => s.key); const roleKeys = ['', ...(st.roles || []).map(r => r.key)];
  T('statuses', 'Stages', [['key', 'Key'], ['label', 'Label (EN)'], ['label_fr', 'Label (FR)'], ['color', 'Colour']], 'The order here is the order on the board and the stage bar.');
  T('readiness', 'Readiness checklist', [['key', 'Key'], ['label', 'Label'], ['type', 'Type', ['auto', 'manual']], ['check', 'Auto: field', ['', ...fieldKeys]], ['owner_role', 'Manual: owner role', roleKeys]]);
  T('required_from', 'Required fields by stage', [['field', 'Field', fieldKeys], ['status', 'Required when moving to', statusKeys]], 'Checked when an event is moved forward to that stage (normal edits always save).');
  T('workshop_types', 'Workshop types', [['key', 'Key'], ['label', 'Label'], ['match', 'Word in the Shopify product name'], ['color', 'Colour']], 'Orders are split between workshops by this word (e.g. “mosaic” matches “Mosaic Lamp Workshop in Kingston, ON”).');
  T('teams', 'Teams', [['id', 'ID'], ['name', 'Name']], 'Add teams later to split boards (e.g. Ontario, Quebec).');
  T('roles', 'Roles', [['key', 'Key'], ['label', 'Label']]);
  const perms = structuredClone(st.permissions || { users: {} }); const projects = H().projects; const taxes = structuredClone(st.provinces_tax || {});
  const excl = (st.import_exclude || ['7250 Keele']).join('\n');
  const draw = () => {
    $('#main').innerHTML = `<div class="top"><h2>Settings</h2></div><div class="content page">${eds.map(e => `<div class="settings-sec"><h3>${e.title}</h3>${e.hint ? `<p class="hint">${e.hint}</p>` : ''}<table><thead><tr>${e.cols.map(c => `<th class="hint" style="text-align:left">${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>${e.rows.map((r, i) => `<tr>${e.cols.map(c => `<td>${c[2] ? `<select data-t="${e.key}" data-i="${i}" data-c="${c[0]}">${c[2].map(o => `<option ${String(r[c[0]] ?? '') === String(o) ? 'selected' : ''}>${o}</option>`).join('')}</select>` : `<input data-t="${e.key}" data-i="${i}" data-c="${c[0]}" value="${esc(r[c[0]] ?? '')}" ${c[0] === 'color' ? 'type="color"' : ''}>`}</td>`).join('')}<td style="white-space:nowrap"><button class="btn sm" data-up="${e.key}:${i}">↑</button> <button class="btn sm danger" data-rm="${e.key}:${i}">✕</button></td></tr>`).join('')}</tbody></table>
      <div style="margin-top:8px;display:flex;gap:6px"><button class="btn sm" data-add="${e.key}">＋ Add row</button><button class="btn sm primary" data-save="${e.key}">Save</button></div></div>`).join('')}
      <div class="settings-sec"><h3>Alert rules</h3><div class="row" style="max-width:640px"><div class="f"><label>Nearby events closer than (km)</label><input id="ar_km" inputmode="numeric" value="${esc(st.alert_rules?.distance_km ?? 50)}"></div><div class="f"><label>…and less than (weeks apart)</label><input id="ar_wk" inputmode="numeric" value="${esc(st.alert_rules?.weeks ?? 8)}"></div><div class="f"><label>Check the website from stage</label><select id="ar_st">${statuses().map(x => `<option value="${x.key}" ${(st.alert_rules?.check_from_status || 'ready_for_sale') === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div></div><p class="hint">The website check runs every 4 hours against the Shopify event data behind artmastersclass.ca.</p><button class="btn sm primary" id="savear">Save</button></div>
      <div class="settings-sec"><h3>Google Drive</h3>${S.drive ? '<p class="okt">✓ Connected. Event files go to Events › list › event; creatives go to the Creatives folder.</p>' : '<p class="hint">Not connected yet. In Google Cloud create a service account, add it as a <b>Content manager</b> on the Shared Drive folder, then in Netlify add <b>GOOGLE_SA_EMAIL</b>, <b>GOOGLE_SA_KEY</b> (the private key from the JSON file) and <b>DRIVE_ROOT_FOLDER_ID</b> (the folder id from its URL).</p>'}</div>
      <div class="settings-sec"><h3>Import</h3><p class="hint">Shopify venues to leave out of the Task Hub (one per line, any part of the address). The Vaughan studio is here by default.</p><textarea id="excl" style="width:100%;min-height:60px;border:1px solid #dfe3ea;border-radius:8px;padding:8px">${esc(excl)}</textarea><button class="btn sm primary" id="saveex" style="margin-top:8px">Save</button></div>
      <div class="settings-sec"><h3>Permissions</h3><p class="hint">GHL admins always have full access. Everyone else needs a row here.${S.users.length <= 1 ? ' <b>To list your GHL users here, add the “View Users” permission to the Playground token (GHL → Settings → Private Integrations).</b>' : ''}</p>
        <table><thead><tr><th class="hint" style="text-align:left">User</th><th class="hint">Access</th><th class="hint">Role</th><th class="hint">Projects</th><th class="hint">Can edit</th></tr></thead><tbody>${S.users.map(u => { const p = perms.users[u.id]; return `<tr><td>${esc(u.name)}<div class="hint">${esc(u.email || '')}</div></td>
          <td><select data-p="${u.id}" data-c="on"><option value="">No access</option><option value="1" ${p ? 'selected' : ''}>Has access</option></select></td>
          <td><select data-p="${u.id}" data-c="role">${roleKeys.map(r => `<option ${p?.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
          <td><div class="multi"><label><input type="checkbox" data-p="${u.id}" data-proj="*" ${p?.projects?.includes('*') ? 'checked' : ''}> All</label>${projects.map(pr => `<label><input type="checkbox" data-p="${u.id}" data-proj="${pr.id}" ${p?.projects?.includes(pr.id) ? 'checked' : ''}> ${esc(pr.name)}</label>`).join('')}</div></td>
          <td><input type="checkbox" data-p="${u.id}" data-c="can_edit" ${p?.can_edit ? 'checked' : ''}></td></tr>`; }).join('')}</tbody></table><button class="btn sm primary" id="savep" style="margin-top:8px">Save permissions</button></div>
      <div class="settings-sec"><h3>Sales tax by province</h3><table><tbody>${Object.entries(taxes).map(([k, v]) => `<tr><td style="width:60px"><b>${k}</b></td><td><input data-tax="${k}" data-c="type" value="${esc(v.type)}"></td><td style="width:140px"><input type="number" step="0.001" data-tax="${k}" data-c="rate" value="${v.rate}"></td><td class="hint">%</td></tr>`).join('')}</tbody></table><button class="btn sm primary" id="savetax" style="margin-top:8px">Save tax rates</button></div></div>`;
    const m = $('#main'); const ed = k => eds.find(x => x.key === k);
    m.querySelectorAll('[data-t]').forEach(i => i.onchange = () => { ed(i.dataset.t).rows[+i.dataset.i][i.dataset.c] = i.value; });
    m.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { ed(b.dataset.add).rows.push({}); draw(); });
    m.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.rm.split(':'); ed(k).rows.splice(+i, 1); draw(); });
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.up.split(':'); const r = ed(k).rows; if (+i > 0) [r[i - 1], r[i]] = [r[i], r[i - 1]]; draw(); });
    m.querySelectorAll('[data-save]').forEach(b => b.onclick = () => saveSetting(b.dataset.save, ed(b.dataset.save).rows.filter(r => Object.values(r).some(Boolean))));
    $('#savear').onclick = () => { const km = $('#ar_km').value.trim(), wk = $('#ar_wk').value.trim(); if (!/^\d+$/.test(km) || !/^\d+$/.test(wk)) return toast('Use whole numbers, e.g. 50 km and 8 weeks', 6000); saveSetting('alert_rules', { ...(st.alert_rules || {}), distance_km: +km, weeks: +wk, check_from_status: $('#ar_st').value }); };
    $('#saveex').onclick = () => saveSetting('import_exclude', $('#excl').value.split('\n').map(s => s.trim()).filter(Boolean));
    $('#savep').onclick = () => { const users = {};
      for (const u of S.users) { if (!m.querySelector(`[data-p="${u.id}"][data-c="on"]`).value) continue;
        users[u.id] = { name: u.name, email: u.email, role: m.querySelector(`[data-p="${u.id}"][data-c="role"]`).value, can_edit: m.querySelector(`[data-p="${u.id}"][data-c="can_edit"]`).checked, projects: [...m.querySelectorAll(`[data-p="${u.id}"][data-proj]:checked`)].map(c => c.dataset.proj) }; }
      saveSetting('permissions', { users }); };
    $('#savetax').onclick = () => { m.querySelectorAll('[data-tax]').forEach(i => { taxes[i.dataset.tax][i.dataset.c] = i.dataset.c === 'rate' ? Number(i.value) : i.value; }); saveSetting('provinces_tax', taxes); };
  };
  draw();
}
async function saveSetting(key, value) { try { await api(`settings/${key}`, { method: 'PUT', body: { value } }); S.settings[key] = value; toast('Saved'); } catch (e) { toast(e.message, 6000); } }

boot();
