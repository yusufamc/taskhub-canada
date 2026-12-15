// Task Hub — Canada (ClickUp-style, matching the US Task Hub). Runs inside GHL or behind Netlify team login.
const S = { token: null, user: null, access: null, settings: {}, users: [], events: [], venues: [], inbox: [], open: {},
  page: 'hub', view: 'list', listId: null, collapsed: false, calMonth: null, shopifyEvents: null,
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
    Object.assign(S, { user: b.user, access: b.access, settings: b.settings, users: b.users });
    $('#boot-msg').textContent = 'Loading events…';
    await Promise.all([loadEvents(), loadInbox(), loadVenues()]);
    for (const p of H().projects) S.open[p.id] = true;
    render();
  } catch (e) { $('#app').innerHTML = `<div class="boot"><b>Task Hub</b><p>${esc(e.message)}</p></div>`; }
}
const loadEvents = async () => { S.events = await api('events'); };
const loadInbox = async () => { S.inbox = await api('inbox').catch(() => []); };
const loadVenues = async () => { S.venues = await api('venues').catch(() => []); };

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
  return S.events.filter(scopeMatch)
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
  gear: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>' };

function render() {
  const unread = S.inbox.filter(i => i.unread).length;
  const cnt = {}; for (const e of S.events) { cnt[e.list_id] = (cnt[e.list_id] || 0) + 1; cnt[e.folder_id] = (cnt[e.folder_id] || 0) + 1; cnt[e.project_id] = (cnt[e.project_id] || 0) + 1; }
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
      <button class="${S.page === 'venues' ? 'on' : ''}" data-page="venues" title="Venue archive">${IC.venue}</button>
      <button class="${S.page === 'locations' ? 'on' : ''}" data-page="locations" title="Recommended locations">${IC.pin}</button>
      ${S.access.admin ? `<button class="${S.page === 'import' ? 'on' : ''}" data-page="import" title="Import from Shopify">${IC.shop}</button><button class="${S.page === 'settings' ? 'on' : ''}" data-page="settings" title="Settings">${IC.gear}</button>` : ''}
      <div class="me" title="${esc(S.user.name)}">${initials(S.user.name)}</div></nav>
    <aside class="side"><div class="head"><span class="ic"></span><b>Task Hub</b><span class="chipg">CANADA</span></div>
      <div class="scroll"><div class="sec">Projects</div>
        <ul class="tree"><li class="${S.page === 'hub' && !S.listId ? 'on' : ''}" data-go=""><span class="car"></span><span class="nm">All events</span><span class="ct">${S.events.length}</span></li>${tree}
          ${S.access.admin ? '<li class="add" data-new="project"><span class="car">＋</span><span class="nm">New project, folder or list</span></li>' : ''}</ul>
        <div class="sec">Team</div><ul class="tree">${(S.settings.teams || []).map(t => `<li class="${S.f.team === t.id ? 'on' : ''}" data-team="${t.id}"><span class="car">👥</span><span class="nm">${esc(t.name)}</span></li>`).join('')}</ul></div>
      <ul class="tree bottom">
        <li class="${S.page === 'inbox' ? 'on' : ''}" data-page="inbox">${IC.inbox}<span class="nm">Inbox</span>${unread ? `<span class="pinkb">${unread}</span>` : ''}</li>
        <li class="${S.page === 'venues' ? 'on' : ''}" data-page="venues">${IC.venue}<span class="nm">Venue Archive</span></li>
        <li class="${S.page === 'locations' ? 'on' : ''}" data-page="locations">${IC.pin}<span class="nm">Recommended Locations</span></li></ul>
      <div class="usercard"><span class="av">${initials(S.user.name)}</span><div class="t"><b>${esc(S.user.name)}</b><span>${esc(S.user.email || '')}</span></div>${S.access.admin ? '<span class="adm">ADMIN</span>' : canEdit() ? '' : '<span class="adm" style="background:#e2e8f0;color:#475569">VIEW</span>'}</div>
    </aside><main class="main" id="main"></main></div>`;
  $('.shell').addEventListener('click', shellClick);
  ({ hub: renderHub, inbox: renderInbox, venues: renderVenues, locations: renderLocations, import: renderImport, settings: renderSettings })[S.page]();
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
  $('.seg').onclick = e => { const v = e.target.dataset.view; if (v) { S.view = v; renderHub(); } };
  $('#tog').onclick = () => { S.collapsed = !S.collapsed; $('.shell').classList.toggle('collapsed', S.collapsed); };
  $('#reload').onclick = async () => { await loadEvents(); render(); toast('Refreshed'); };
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
const warnIcon = e => { const r = readiness(e); const order = statuses().map(s => s.key); return order.indexOf(e.status) >= order.indexOf('venue_secured') && r.n < r.of ? '<span class="warn" title="Missing readiness items">▲</span>' : ''; };
function emptyState(el) { el.innerHTML = `<div class="empty"><b>No events here yet</b>${canEdit() ? 'Create one with “New Event”' + (S.access.admin ? ', or bring pop-ups in from Shopify (shopping-bag icon on the left).' : '.') : ''}</div>`; }

function viewList(el, evs) {
  if (!evs.length) return emptyState(el);
  const body = statuses().map(s => { const g = evs.filter(e => e.status === s.key); if (!g.length) return '';
    return `<tr class="grp"><td colspan="8" style="border-left-color:${s.color}"><span class="dotc2" style="background:${s.color}"></span>&nbsp; ${esc(s.label)} &nbsp;<span style="color:var(--faint)">${g.length}</span></td></tr>` + g.map(e => `<tr class="trow" data-id="${e.id}">
      <td><span class="code">${esc(e.event_code)}</span></td><td class="nm"><b>${esc(e.name)}</b>${warnIcon(e)}</td>
      <td>${teamName(e.team_id) ? `<span class="teamp">${esc(teamName(e.team_id))}</span>` : ''}</td><td>${dateCell(e)}</td><td>${paxCell(e)}</td>
      <td>${statusChip(e.status)}</td><td><span class="lpill ${e.listing_status === 'Listed' ? 'yes' : ''}">${esc(e.listing_status || 'Not yet')}</span></td><td>${avatars(e.assignees)}</td></tr>`).join(''); }).join('');
  el.innerHTML = `<div class="tablewrap"><table class="grid"><thead><tr><th style="width:110px">Name</th><th></th><th>Team</th><th>Event date</th><th>Pax (tower)</th><th>Status</th><th>Listing</th><th>Assignee</th></tr></thead><tbody>${body}</tbody></table></div>`;
  el.querySelectorAll('tr.trow').forEach(tr => tr.onclick = () => openEvent(S.events.find(e => e.id === tr.dataset.id)));
}
function card(e) {
  const manual = (S.settings.readiness || []).filter(i => i.type === 'manual'); const m = J(e.readiness_json, {});
  const ss = sessions(e); const byDay = {}; for (const s of ss) (byDay[s.date] ||= []).push(String(s.time || '').replace(/:00|\s/g, '').replace(/AM|PM/i, x => x.toLowerCase()));
  return `<div class="card" draggable="${canEdit()}" data-id="${e.id}" style="border-left-color:${statusOf(e.status).color}">
    <div class="t"><b>${esc(e.name)}</b>${teamName(e.team_id) ? `<span class="teamp">${esc(teamName(e.team_id))}</span>` : ''}</div>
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
  const base = S.calMonth || new Date(); const y = base.getFullYear(), m = base.getMonth(); const first = new Date(y, m, 1); const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const byDay = {}; for (const e of evs) { const ss = sessions(e); const dates = ss.length ? [...new Set(ss.map(s => s.date))] : [day(e.start_date)].filter(Boolean); for (const d of dates) (byDay[d] ||= []).push(e); }
  let cells = ''; for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    cells += `<div class="day ${d.getMonth() !== m ? 'out' : ''} ${k === today() ? 'today' : ''}"><span class="n">${d.getDate()}</span>${(byDay[k] || []).map(e => `<span class="chip" data-id="${e.id}" style="border-left:3px solid ${statusOf(e.status).color}">${esc(e.name)}</span>`).join('')}</div>`; }
  el.innerHTML = `<div class="calhead"><h3>${first.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</h3><button class="btn" id="pm">‹</button><button class="btn" id="tm">Today</button><button class="btn" id="nm">›</button></div>
    <div class="cal">${['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div>`;
  $('#pm').onclick = () => { S.calMonth = new Date(y, m - 1, 1); drawView(); }; $('#nm').onclick = () => { S.calMonth = new Date(y, m + 1, 1); drawView(); }; $('#tm').onclick = () => { S.calMonth = null; drawView(); };
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)));
}
function isoWeek(dstr) { const t = new Date(`${dstr}T12:00:00Z`); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { y: t.getUTCFullYear(), w: Math.ceil(((t - y0) / 864e5 + 1) / 7) }; }
function viewWeekly(el, evs) {
  const groups = {}; for (const e of evs) { const d = day(e.start_date); if (!d) continue; const { y, w } = isoWeek(d); (groups[`${y}-${String(w).padStart(2, '0')}`] ||= []).push(e); }
  el.innerHTML = Object.keys(groups).sort().map(k => { const g = groups[k]; const teams = [...new Set(g.map(e => e.team_id))];
    return `<div class="wk"><div class="bar">WEEK ${+k.slice(5)} <span>${fmt(day(g[0].start_date), { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>${teams.map(t => `<div class="tm"><span class="dotc2" style="background:#8b5cf6"></span>${esc(teamName(t) || 'No team')} <span style="color:var(--faint)">${g.filter(e => e.team_id === t).length}</span></div><div class="chips">${g.filter(e => e.team_id === t).map(e => `<span class="chip" data-id="${e.id}">${esc(e.name)}</span>`).join('')}</div>`).join('')}</div>`; }).join('') || '<div class="empty"><b>No dated events</b></div>';
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => openEvent(S.events.find(e => e.id === c.dataset.id)));
}

// ---------- event modal ----------
function openEvent(ev) {
  const isNew = !ev; const n = S.listId ? findNode(S.listId) : null; const L = n?.type === 'list' ? n : null;
  const d = ev ? structuredClone(ev) : { status: statuses()[0]?.key, project_id: n?.p?.id || n?.node?.id || H().projects[0]?.id, folder_id: L?.f.id || (n?.type === 'folder' ? n.node.id : ''), list_id: L?.node.id || '', team_id: S.settings.teams?.[0]?.id, sessions_json: '[]', readiness_json: '{}', listing_status: 'Not yet' };
  let tab = 'details', lang = 'en', readyOpen = false, armed = false;
  const root = $('#drawer-root'); const close = () => root.innerHTML = '';
  const F = (k, label, type = 'text', extra = '') => `<div class="f"><label>${label}</label>${type === 'textarea' ? `<textarea data-k="${k}" ${extra}>${esc(mval(d[k]))}</textarea>` : `<input data-k="${k}" type="${type}" value="${esc(type === 'date' ? day(d[k]) : mval(d[k]))}" ${extra}>`}</div>`;
  const sel = (k, label, opts) => `<div class="f"><label>${label}</label><select data-k="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(d[k] ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  const collect = () => { root.querySelectorAll('[data-k]').forEach(i => { d[i.dataset.k] = i.type === 'number' ? (i.value === '' ? '' : Number(i.value)) : i.value; }); const as = root.querySelectorAll('[data-assignee]'); if (as.length) d.assignees = [...as].filter(c => c.checked).map(c => c.dataset.assignee).join(','); };
  const draw = () => {
    const r = readiness(d); const at = statuses().findIndex(s => s.key === d.status);
    root.innerHTML = `<div class="overlay"><div class="modal"><div class="mleft">
      <div class="mhead"><div class="kick">${isNew ? 'New event' : `Edit event · ${esc(d.event_code)}`}</div>
        <div class="mtabs">${[['details', '📄 Details'], ['sessions', '🎟 Sessions & sales'], ['subtasks', '☑ Subtasks'], ['move', '⇄ Move / Copy']].map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}" ${isNew && ['subtasks', 'move'].includes(k) ? 'disabled style="opacity:.4"' : ''}>${l}</button>`).join('')}</div></div>
      <div class="mbody">
        <div class="titlerow"><input class="big" data-k="${lang === 'fr' ? 'name_fr' : 'name'}" value="${esc(lang === 'fr' ? d.name_fr || '' : d.name || '')}" placeholder="${lang === 'fr' ? 'Nom de l’événement' : 'Event name (e.g. Kingston, ON)'}">
          <span class="lang">${['en', 'fr'].map(l => `<button data-lang="${l}" class="${lang === l ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</span>
          ${d.city ? `<span class="locchip">📍 ${esc(d.city)}${d.province ? ', ' + esc(d.province) : ''}</span>` : ''}
          <select data-k="team_id">${(S.settings.teams || []).map(t => `<option value="${t.id}" ${d.team_id === t.id ? 'selected' : ''}>👥 ${esc(t.name)}</option>`).join('')}</select></div>
        <div class="chev">${statuses().map((s, i) => `<button data-s="${s.key}" class="${d.status === s.key ? 'on' : i < at ? 'past' : ''}">${esc(s.label)}</button>`).join('')}</div>
        <div class="ready"><div class="h" id="rh">${readyOpen ? '▾' : '▸'} Readiness ${r.n}/${r.of} <span class="pb"><i style="width:${r.of ? r.n / r.of * 100 : 0}%"></i></span>${r.n === r.of ? '<span class="ok">All set ✓</span>' : `<span class="hint">${r.of - r.n} to go</span>`}</div>
          ${readyOpen ? `<div class="items">${r.items.map(it => it.type === 'manual' ? `<label class="${it.ok ? '' : 'no'}"><input type="checkbox" data-ready="${it.key}" ${it.ok ? 'checked' : ''} ${canEdit() && (S.access.admin || !it.owner_role || it.owner_role === S.access.role) ? '' : 'disabled'} hidden>${it.ok ? '✓' : '○'} ${esc(it.label)}<small>${esc(it.owner_role || '')}</small></label>` : `<span class="${it.ok ? '' : 'no'}">${it.ok ? '✓' : '○'} ${esc(it.label)}</span>`).join('')}</div>` : ''}</div>
        <div id="tabbody"></div></div>
      <div class="mfoot">${!isNew && canEdit() ? `<button class="btn danger ${armed ? 'arm' : ''}" id="del">🗑 ${armed ? 'Click again to delete' : 'Delete'}</button>` : ''}<span class="err" id="ferr"></span><span class="sp"></span><button class="btn" id="cancel">Cancel</button>${canEdit() ? `<button class="btn primary" id="save">${isNew ? 'Create event' : 'Update'}</button>` : ''}</div></div>
      <div class="mright"><div class="ah"><b>ACTIVITY</b><button class="x" id="x">✕</button></div><div class="feed" id="feed">${isNew ? '<p class="hint">Activity appears once the event is created.</p>' : '<p class="hint">Loading…</p>'}</div>
        ${isNew ? '' : `<div class="compose"><textarea id="cm" placeholder="Write a comment… (@ to mention)"></textarea><div class="rowc"><select id="mention"><option value="">@ Mention</option>${S.users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button class="btn primary" id="post">➤</button></div></div>`}</div></div></div>`;
    $('#x').onclick = $('#cancel').onclick = close;
    root.querySelector('.chev').onclick = e => { const k = e.target.dataset.s; if (k && canEdit()) { collect(); d.status = k; draw(); } };
    root.querySelector('.mtabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b && !b.disabled) { collect(); tab = b.dataset.tab; draw(); } };
    root.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { collect(); lang = b.dataset.lang; draw(); });
    $('#rh').onclick = () => { collect(); readyOpen = !readyOpen; draw(); };
    root.querySelectorAll('[data-ready]').forEach(c => c.onchange = () => { collect(); const m = J(d.readiness_json, {}); m[c.dataset.ready] = c.checked; d.readiness_json = JSON.stringify(m); draw(); });
    if ($('#save')) $('#save').onclick = save;
    if ($('#del')) $('#del').onclick = async () => { if (!armed) { collect(); armed = true; return draw(); } await api(`events/${d.id}`, { method: 'DELETE' }); S.events = S.events.filter(e => e.id !== d.id); close(); render(); toast(`${d.name} deleted`); };
    if (!isNew) loadFeed();
    ({ details: tabDetails, sessions: tabSessions, subtasks: tabSubtasks, move: tabMove })[tab]();
  };

  function tabDetails() {
    const tax = S.settings.provinces_tax || {}; const vn = S.venues.find(v => v.id === d.venue_id) || {};
    const byDay = sessions(d).reduce((a, s) => ((a[s.date] ||= []).push(s.time), a), {});
    $('#tabbody').innerHTML = `<div class="cards">
      <div class="box"><h5><span class="em">📅</span>When</h5><div class="row">${F('start_date', 'Start date', 'date')}${F('end_date', 'End date', 'date')}</div>
        <div class="f"><label>Days & sessions <span>— edit times on the Sessions tab</span></label><div class="slots">${Object.keys(byDay).length ? Object.entries(byDay).map(([dd, ts]) => `<span class="d">✓ ${fmt(dd, { weekday: 'short', day: 'numeric', month: 'short' })}</span>${ts.map(t => `<span class="tm">${esc(t)}</span>`).join('')}`).join('') : '<span class="hint">No sessions yet</span>'}</div></div></div>
      <div class="box"><h5><span class="em">🏛</span>Venue details</h5><div class="row">${F('venue_cost', 'Venue cost <span>— total $, approximate is OK</span>', 'number', 'min="0" step="0.01"')}${F('capacity', 'Capacity', 'number', 'min="0"')}</div>
        <div class="row">${sel('province', 'Province', [['', '—'], ...Object.keys(tax).map(k => [k, k])])}${F('tax_amount', 'Tax (CAD)', 'number', 'min="0" step="0.01"')}</div><div class="hint" id="taxhint"></div>
        ${F('venue_cost_details', 'Details <span>— optional</span>', 'textarea', 'placeholder="350 rent + 100 deposit, 2 days"')}</div>
      <div class="box"><h5><span class="em">📍</span>Where <span class="r lpill" style="background:#fef3c7;color:#92400e">sent to customers</span></h5>
        <div class="f"><label>From the venue archive</label><select id="venuepick"><option value="">— pick a saved venue, or fill in below —</option>${S.venues.map(v => `<option value="${v.id}" ${d.venue_id === v.id ? 'selected' : ''}>${esc(v.name)} · ${esc(v.city || '')}</option>`).join('')}</select></div>
        ${F('venue_name', 'Venue name')}${F('venue_address', 'Venue address <span>— required from Venue Secured on</span>')}<span id="addrmsg"></span>
        <div class="row">${F('city', 'City')}${F('postal_code', 'Postal code', 'text', 'placeholder="K7P 0K1"')}</div>${F('maps_link', 'Google Maps link <span>— optional</span>')}</div>
      <div class="box"><h5><span class="em">🙋</span>People</h5><div class="f"><label>Assignees</label><div class="multi">${S.users.map(u => `<label class="${String(d.assignees || '').split(',').includes(u.id) ? 'on' : ''}"><input type="checkbox" data-assignee="${u.id}" ${String(d.assignees || '').split(',').includes(u.id) ? 'checked' : ''} hidden>${esc(u.name)}</label>`).join('')}</div></div>
        <div class="row">${sel('priority', 'Priority', [['', '—'], ['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']])}${sel('listing_status', 'Listing', [['Not yet', 'Not yet'], ['In progress', 'In progress'], ['Listed', 'Listed']])}</div></div>
      <div class="box"><h5><span class="em">☎️</span>Venue contact</h5><div class="f"><label>Name</label><input id="vc_name" value="${esc(vn.contact_name || '')}"></div><div class="row"><div class="f"><label>Email</label><input id="vc_email" value="${esc(vn.contact_email || '')}"></div><div class="f"><label>Phone</label><input id="vc_phone" value="${esc(vn.contact_phone || '')}"></div></div><div class="hint">Saved to the venue archive and to GHL as a contact tagged “venue contact”.</div></div>
      <div class="box"><h5><span class="em">📝</span>Notes</h5>${lang === 'fr' ? F('description_fr', 'Description (français)', 'textarea') : F('description_en', 'Description', 'textarea', 'placeholder="What is this about?"')}${F('venue_notes', 'Venue notes', 'textarea')}</div>
      <div class="box full"><h5><span class="em">🔗</span>Links & Shopify</h5><div class="row">${F('event_link', 'Event Link')}${F('global_link', 'Global Link')}${F('drive_folder_url', 'Google Drive folder')}</div>
        <div class="f"><label>Linked Shopify sessions <span>— tickets are counted from these</span></label><textarea data-k="shopify_event_gid" placeholder="Use “Choose from Shopify” or paste gid://shopify/Metaobject/… (comma separated)">${esc(d.shopify_event_gid || '')}</textarea></div>
        <button class="btn sm" id="pickshop">🛍 Choose from Shopify…</button><div id="shoplist"></div></div></div>`;
    const tb = $('#tabbody');
    tb.querySelectorAll('[data-assignee]').forEach(c => c.onchange = () => c.parentElement.classList.toggle('on', c.checked));
    $('#venuepick').onchange = e => { const v = S.venues.find(x => x.id === e.target.value); if (!v) return; collect(); Object.assign(d, { venue_id: v.id, venue_name: v.name, venue_address: v.address, city: v.city, province: v.province, postal_code: v.postal_code, maps_link: v.maps_link }); if (!d.capacity && v.capacity) d.capacity = v.capacity; tabDetails(); };
    const taxCalc = () => { const prov = tb.querySelector('[data-k="province"]').value; const t = tax[prov]; const cost = Number(tb.querySelector('[data-k="venue_cost"]').value || 0);
      $('#taxhint').textContent = t ? `${prov}: ${t.type} ${t.rate}% → $${(cost * t.rate / 100).toFixed(2)} tax` : 'Pick a province to calculate tax.';
      if (t) { const ti = tb.querySelector('[data-k="tax_amount"]'); if (!ti.dataset.touched) ti.value = (cost * t.rate / 100).toFixed(2); d.tax_type = t.type; } };
    tb.querySelector('[data-k="venue_cost"]').oninput = taxCalc; tb.querySelector('[data-k="province"]').onchange = taxCalc; tb.querySelector('[data-k="tax_amount"]').oninput = e => e.target.dataset.touched = 1; taxCalc();
    const addr = () => { const v = (tb.querySelector('[data-k="venue_address"]').value + ' ' + tb.querySelector('[data-k="postal_code"]').value).trim(); $('#addrmsg').innerHTML = !v ? '' : /[A-Z]\d[A-Z]\s?\d[A-Z]\d/i.test(v) ? '<div class="okt" style="margin:-6px 0 8px">✓ Address format looks good</div>' : '<div class="hint" style="margin:-6px 0 8px">Add a postal code (A1A 1A1)</div>'; };
    tb.querySelector('[data-k="venue_address"]').oninput = addr; tb.querySelector('[data-k="postal_code"]').oninput = addr; addr();
    $('#pickshop').onclick = async () => { $('#shoplist').innerHTML = '<p class="hint">Loading Shopify pop-ups…</p>'; S.shopifyEvents ||= await api('shopify-events');
      $('#shoplist').innerHTML = `<div class="f" style="margin-top:8px"><select id="shopsel"><option value="">— choose a pop-up —</option>${S.shopifyEvents.map(e => `<option value="${e.gids.join(',')}">${esc((e.venue_address || e.products[0] || '').split(',').slice(0, 3).join(','))} · ${e.first}${e.last !== e.first ? ' → ' + e.last : ''} · ${e.sessions.length} sessions · ${e.sold} sold${e.linked ? ' (linked)' : ''}</option>`).join('')}</select></div>`;
      $('#shopsel').onchange = ev => { tb.querySelector('[data-k="shopify_event_gid"]').value = ev.target.value; }; };
  }

  async function tabSessions() {
    const ss = sessions(d); const write = () => { d.sessions_json = JSON.stringify(ss); };
    $('#tabbody').innerHTML = `<div class="box"><h5><span class="em">🎟</span>Sessions ${!isNew && d.shopify_event_gid ? '<button class="btn sm r" id="rs">↻ Refresh sales from Shopify</button>' : ''}</h5>
      <div class="tablewrap"><table class="grid"><thead><tr><th>Date</th><th>Time</th><th>Capacity</th><th>Sold</th><th></th><th></th></tr></thead><tbody>${ss.map((s, i) => { const cap = Number(s.capacity) || Number(d.capacity) || 0; const p = cap ? Math.round((s.sold || 0) / cap * 100) : null; return `<tr>
        <td><input type="date" data-s="${i}" data-f="date" value="${esc(s.date)}"></td><td><input data-s="${i}" data-f="time" value="${esc(s.time)}" placeholder="10:00 AM" style="width:100px"></td>
        <td><input type="number" min="0" data-s="${i}" data-f="capacity" value="${esc(s.capacity ?? '')}" placeholder="${esc(d.capacity || '')}" style="width:80px"></td>
        <td><b>${s.sold || 0}</b>${s.from_shopify ? ' <span class="hint">from Shopify</span>' : ''}</td><td>${p != null ? `<span class="pct ${pctCls(p)}">${p}%</span>` : ''}</td><td>${canEdit() ? `<button class="btn sm danger" data-del="${i}">✕</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="6" class="hint">No sessions yet.</td></tr>'}</tbody></table></div>
      ${canEdit() ? '<button class="btn sm" id="addsess" style="margin-top:10px">＋ Add session</button>' : ''}
      <p class="hint">Total sold: <b>${Number(d.tickets_sold) || 0}</b>${capTotal(d) ? ` of ${capTotal(d)}` : ''}. From paid Shopify orders; refunds and cancellations are taken off automatically.</p></div>
      <div class="box" style="margin-top:14px"><h5><span class="em">🧾</span>Bookings</h5><div id="bk" class="hint">${!isNew && d.shopify_event_gid ? 'Loading…' : 'Link Shopify sessions on the Details tab to see bookings.'}</div></div>`;
    const tb = $('#tabbody');
    tb.querySelectorAll('[data-s]').forEach(i => i.onchange = () => { ss[i.dataset.s][i.dataset.f] = i.dataset.f === 'capacity' ? (i.value === '' ? null : Number(i.value)) : i.value; write(); });
    tb.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { ss.splice(+b.dataset.del, 1); write(); tabSessions(); });
    if ($('#addsess')) $('#addsess').onclick = () => { ss.push({ date: day(d.start_date) || '', time: '', capacity: null, sold: 0 }); write(); tabSessions(); };
    if ($('#rs')) $('#rs').onclick = async () => { $('#rs').textContent = 'Refreshing…'; const upd = await api(`events/${d.id}/refresh-sales`, { method: 'POST' }); Object.assign(d, upd); Object.assign(S.events.find(e => e.id === d.id) || {}, upd); tabSessions(); toast('Sales refreshed'); };
    if (!isNew && d.shopify_event_gid) { const b = await api(`events/${d.id}/bookings`); if (!$('#bk')) return; $('#bk').innerHTML = b.length ? `<div class="tablewrap"><table class="grid"><thead><tr><th>Order</th><th>Customer</th><th>Session</th><th>Tickets</th><th>Option</th><th>Paid</th><th>Status</th></tr></thead><tbody>${b.sort((x, y) => String(x.date_key + x.time_label).localeCompare(y.date_key + y.time_label)).map(x => `<tr><td><span class="code">${esc(x.order_name)}</span></td><td>${esc(x.customer_name)}<div class="hint">${esc(x.customer_email)}</div></td><td>${esc(x.date_key)} ${esc(x.time_label)}</td><td>${x.qty}${x.refunded_qty ? ` <span class="hint">(${x.refunded_qty} refunded)</span>` : ''}</td><td>${esc(x.lamp_type)}</td><td>$${Number(mval(x.amount) || 0).toFixed(2)}</td><td><span class="lpill ${x.status === 'paid' ? 'yes' : ''}">${esc(x.status)}</span></td></tr>`).join('')}</tbody></table></div>` : 'No bookings yet.'; }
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
      <p class="hint">Copy duplicates the event's details, venue and session times (without Shopify links or sales) — handy for repeating a city.</p></div>`;
    const target = () => lists.find(l => l.id === $('#dest').value);
    $('#mv').onclick = async () => { const t = target(); if (!t) return; const upd = await api(`events/${d.id}`, { method: 'PUT', body: { list_id: t.id, folder_id: t.f, project_id: t.p } }); Object.assign(S.events.find(e => e.id === d.id), upd); close(); render(); toast('Moved'); };
    $('#cp').onclick = async () => { const t = target(); if (!t) return; collect(); const copy = { ...d, list_id: t.id, folder_id: t.f, project_id: t.p, name: `${d.name} (copy)`, status: statuses()[0]?.key, shopify_event_gid: '', tickets_sold: 0, readiness_json: '{}', sessions_json: JSON.stringify(sessions(d).map(s => ({ date: s.date, time: s.time, capacity: s.capacity }))) };
      delete copy.event_code; const c = await api('events', { method: 'POST', body: clean(copy) }); S.events.push(c); close(); render(); toast(`Copied as ${c.event_code}`); };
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
    for (const k of ['venue_cost', 'tax_amount']) if (k in out) out[k] = money(mval(out[k]));
    if ('capacity' in out) out.capacity = out.capacity === '' || out.capacity == null ? undefined : Number(out.capacity);
    for (const k of ['start_date', 'end_date']) out[k] = day(out[k]) || undefined;
    delete out._updated; delete out.id;
    Object.keys(out).forEach(k => out[k] === undefined && delete out[k]);
    return out;
  }
  async function save() {
    collect(); $('#ferr').textContent = ''; const out = clean(d);
    try {
      $('#save').disabled = true;
      if (out.venue_name && $('#vc_name')) {
        const vc = { name: out.venue_name, address: out.venue_address, city: out.city, province: out.province, postal_code: out.postal_code, maps_link: out.maps_link, capacity: out.capacity, contact_name: $('#vc_name').value, contact_email: $('#vc_email').value, contact_phone: $('#vc_phone').value };
        Object.keys(vc).forEach(k => (vc[k] === '' || vc[k] === undefined) && delete vc[k]);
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
  $('#main').innerHTML = `<div class="top"><h2>Inbox</h2><button class="btn" id="ir">↻</button></div><div class="content page">${S.inbox.map(a => `<div class="settings-sec" data-ev="${a.event_id}" style="cursor:pointer;${a.unread ? 'border-left:4px solid #ec4899' : ''}"><b>${esc(a.summary)}</b> <span class="hint">· ${new Date(a.created_at).toLocaleString('en-CA')}</span>${a.type === 'comment' ? `<p style="margin:6px 0 0">${esc(a.body)}</p>` : ''}</div>`).join('') || '<div class="empty"><b>Nothing yet</b>Mentions, assignments and status changes on your events show up here.</div>'}</div>`;
  $('#ir').onclick = async () => { await loadInbox(); render(); };
  $('#main').querySelectorAll('[data-ev]').forEach(x => x.onclick = () => { const e = S.events.find(ev => ev.id === x.dataset.ev); if (e) openEvent(e); });
}
async function markRead() { const ids = S.inbox.filter(i => i.unread).map(i => i.id); if (!ids.length) return; await api('inbox', { method: 'POST', body: { ids } }).catch(() => {}); S.inbox.forEach(i => i.unread = false); }

// ---------- record pages ----------
function recordPage({ title, rows, cols, fields, endpoint, reload, empty }) {
  $('#main').innerHTML = `<div class="top"><h2>${title}</h2>${canEdit() ? '<button class="btn go" id="add">✦ Add</button>' : ''}</div><div class="content page">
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
  if ($('#add')) $('#add').onclick = () => edit(null);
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
    <p class="hint" style="margin-top:0">Upcoming city pop-ups from Shopify that aren't in the Task Hub yet. Sessions at the same venue within 3 days are grouped into one pop-up; the Vaughan studio is left out (Settings → Import). Each import lands in Events → year → month and counts tickets per session.</p>
    <div class="tablewrap"><table class="grid"><thead><tr><th><input type="checkbox" id="all"></th><th>Venue</th><th>Dates</th><th>Sessions</th><th>Sold</th><th>Products</th></tr></thead><tbody>${list.map(e => `<tr><td><input type="checkbox" data-gid="${e.id}"></td><td><b>${esc((e.venue_address || '').split(',')[0] || e.products[0])}</b><div class="hint">${esc((e.venue_address || '').split(',').slice(1).join(','))}</div></td><td><span class="date">${e.first ? fmt(e.first, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date'}${e.last && e.last !== e.first ? ' → ' + fmt(e.last, { day: 'numeric', month: 'short' }) : ''}</span></td><td><div class="sess">${e.sessions.map(s => `<span>${fmt(s.date, { weekday: 'short', day: 'numeric' })} ${esc(s.time)} · ${s.sold}</span>`).join('')}</div></td><td><b>${e.sold}</b></td><td class="hint">${e.products.map(esc).join('<br>')}</td></tr>`).join('') || '<tr><td colspan="6" class="hint">Everything upcoming is already in the Task Hub.</td></tr>'}</tbody></table></div></div>`;
  $('#all').onchange = e => $('#main').querySelectorAll('[data-gid]').forEach(c => c.checked = e.target.checked);
  $('#imp').onclick = async () => { const ids = [...$('#main').querySelectorAll('[data-gid]:checked')].map(c => c.dataset.gid); if (!ids.length) return toast('Select pop-ups first');
    $('#imp').disabled = true; let done = 0; const failed = [];
    for (let i = 0; i < ids.length; i += 4) { const r = await api('shopify-import', { method: 'POST', body: { ids: ids.slice(i, i + 4) } }); done += r.created; failed.push(...(r.failed || [])); $('#imp').textContent = `Imported ${done}/${ids.length}…`; }
    const b = await api('bootstrap'); S.settings = b.settings; await loadEvents(); S.shopifyEvents = null; S.page = 'hub'; S.listId = null; render(); toast(failed.length ? `Imported ${done}. ${failed.length} failed: ${failed[0]}` : `Imported ${done} pop-ups`, 7000); };
}

// ---------- settings ----------
function renderSettings() {
  const st = S.settings; const eds = []; const T = (key, title, cols, hint = '') => eds.push({ key, title, cols, hint, rows: structuredClone(st[key] || []) });
  const fieldKeys = ['start_date', 'end_date', 'sessions_json', 'capacity', 'venue_name', 'venue_address', 'postal_code', 'venue_cost', 'venue_contact_id', 'event_link', 'global_link', 'description_en', 'description_fr', 'name_fr'];
  const statusKeys = statuses().map(s => s.key); const roleKeys = ['', ...(st.roles || []).map(r => r.key)];
  T('statuses', 'Stages', [['key', 'Key'], ['label', 'Label (EN)'], ['label_fr', 'Label (FR)'], ['color', 'Colour']], 'The order here is the order on the board and the stage bar.');
  T('readiness', 'Readiness checklist', [['key', 'Key'], ['label', 'Label'], ['type', 'Type', ['auto', 'manual']], ['check', 'Auto: field', ['', ...fieldKeys]], ['owner_role', 'Manual: owner role', roleKeys]]);
  T('required_from', 'Required fields by stage', [['field', 'Field', fieldKeys], ['status', 'Required when moving to', statusKeys]], 'Checked when an event is moved forward to that stage (normal edits always save).');
  T('teams', 'Teams', [['id', 'ID'], ['name', 'Name']], 'Add teams later to split boards (e.g. Ontario, Quebec).');
  T('roles', 'Roles', [['key', 'Key'], ['label', 'Label']]);
  const perms = structuredClone(st.permissions || { users: {} }); const projects = H().projects; const taxes = structuredClone(st.provinces_tax || {});
  const excl = (st.import_exclude || ['7250 Keele']).join('\n');
  const draw = () => {
    $('#main').innerHTML = `<div class="top"><h2>Settings</h2></div><div class="content page">${eds.map(e => `<div class="settings-sec"><h3>${e.title}</h3>${e.hint ? `<p class="hint">${e.hint}</p>` : ''}<table><thead><tr>${e.cols.map(c => `<th class="hint" style="text-align:left">${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>${e.rows.map((r, i) => `<tr>${e.cols.map(c => `<td>${c[2] ? `<select data-t="${e.key}" data-i="${i}" data-c="${c[0]}">${c[2].map(o => `<option ${String(r[c[0]] ?? '') === String(o) ? 'selected' : ''}>${o}</option>`).join('')}</select>` : `<input data-t="${e.key}" data-i="${i}" data-c="${c[0]}" value="${esc(r[c[0]] ?? '')}" ${c[0] === 'color' ? 'type="color"' : ''}>`}</td>`).join('')}<td style="white-space:nowrap"><button class="btn sm" data-up="${e.key}:${i}">↑</button> <button class="btn sm danger" data-rm="${e.key}:${i}">✕</button></td></tr>`).join('')}</tbody></table>
      <div style="margin-top:8px;display:flex;gap:6px"><button class="btn sm" data-add="${e.key}">＋ Add row</button><button class="btn sm primary" data-save="${e.key}">Save</button></div></div>`).join('')}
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
