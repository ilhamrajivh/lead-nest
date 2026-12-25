'use strict';
/* Lead Nest — CRM Lead Cleaning & Deduplication (demo workspace, fictional data) */
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-US');
let user = null, page = 'dashboard';
const AVATAR_COLORS = ['#ff6b4a','#0e9594','#f5a623','#6d3bbf','#31579e','#2e9e62','#d64545','#0b7675'];
const initials = name => name.split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
const avatarColor = name => AVATAR_COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
const scoreClass = s => s >= 90 ? 'score-hi' : s >= 60 ? 'score-mid' : 'score-lo';
const STAGE_COLORS = { New:'#31579e', Contacted:'#f5a623', Qualified:'#0e9594', Proposal:'#6d3bbf', Won:'#2e9e62', Lost:'#d64545' };

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3400);
}
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

/* ---------------- login ---------------- */
function renderLogin(error) {
  app.innerHTML = `<div class="login-shell"><div class="login-card">
    <div class="logo"><div class="logo-mark">L</div><div>
      <div class="logo-name">Lead Nest</div><div class="logo-sub">CRM Lead Cleaning &amp; Deduplication</div></div></div>
    <h1>Every lead, <span class="accent">in its nest.</span></h1>
    <p>Clean messy CRM leads, spot duplicates before they cost you a campaign, and export a list your team can trust.</p>
    <div class="error-box" id="login-error" style="${error ? 'display:block' : ''}">${esc(error || '')}</div>
    <form id="login-form">
      <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="username" value="admin@demo.example" required></div>
      <div class="field"><label for="password">Password</label><input id="password" type="password" autocomplete="current-password" value="admin123" required></div>
      <button class="btn block" type="submit">Sign in to Lead Nest</button>
    </form>
    <div class="demo-hint">Demo Workspace · fictional data only<br>
      Admin: admin@demo.example / admin123<br>Operator: operator@demo.example / operator123</div>
  </div></div>`;
  document.getElementById('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      user = await api('/api/login', { method: 'POST', body: {
        email: document.getElementById('email').value, password: document.getElementById('password').value } });
      page = 'dashboard'; renderShell();
    } catch (err) { renderLogin(err.message); }
  });
}

/* ---------------- shell ---------------- */
const PAGES = [['dashboard','Dashboard'],['leads','Leads'],['duplicates','Duplicates'],['import','Import & Export'],['audit','Audit Log']];
function renderShell() {
  app.innerHTML = `
  <header class="topbar"><div class="topbar-in">
    <div class="logo"><div class="logo-mark">L</div><div>
      <div class="logo-name">Lead Nest</div><div class="logo-sub">CRM Lead Cleaning &amp; Deduplication</div></div></div>
    <nav class="main">${PAGES.map(([id, label]) =>
      `<button data-page="${id}" class="${page === id ? 'active' : ''}">${label}</button>`).join('')}</nav>
    <div class="topbar-right">
      <span class="pill demo">Demo Workspace</span>
      <span class="user-chip">${esc(user.name)}</span>
      <span class="pill role">${esc(user.role)}</span>
      <button class="btn ghost small" id="logout">Sign out</button>
    </div>
  </div></header>
  <main class="wrap" id="page"></main>`;
  app.querySelectorAll('nav.main button').forEach(b => b.addEventListener('click', () => { page = b.dataset.page; renderShell(); }));
  document.getElementById('logout').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST', body: {} }); user = null; renderLogin();
  });
  ({ dashboard: renderDashboard, leads: renderLeads, duplicates: renderDuplicates,
     import: renderImport, audit: renderAudit })[page]();
}
const pageEl = () => document.getElementById('page');
const loading = () => { pageEl().innerHTML = '<div class="empty"><div class="big">Loading…</div>Gathering your leads.</div>'; };

function bars(rows, teal) {
  const max = Math.max(1, ...rows.map(r => r.c));
  return `<div class="bars">${rows.map(r => `<div class="bar-row">
    <span class="k" title="${esc(r.k)}">${esc(r.k)}</span>
    <span class="bar-track"><span class="bar-fill ${teal ? 'teal' : ''}" style="display:block;width:${Math.max(2, r.c / max * 100)}%"></span></span>
    <span class="v">${fmt(r.c)}</span></div>`).join('')}</div>`;
}

/* ---------------- dashboard ---------------- */
async function renderDashboard() {
  loading();
  const d = await api('/api/dashboard');
  const statusMap = Object.fromEntries(d.byStatus.map(r => [r.k, r.c]));
  pageEl().innerHTML = `
  <div class="page-head"><h1>Your nest at a <span class="accent">glance</span></h1>
    <p>${fmt(d.total)} active leads from every source, cleaned and checked. Duplicates and invalid contacts are queued below, ready to fix.</p></div>
  <section class="kpi-grid">
    <div class="kpi coral"><div class="label">Active Leads</div><div class="value">${fmt(d.total)}</div>
      <div class="note">${fmt(d.uniqueLeads)} unique people after deduplication</div></div>
    <div class="kpi teal"><div class="label">Data Quality Score</div><div class="value">${d.qualityScore}<span style="font-size:.55em"> / 100</span></div>
      <div class="meter"><i style="width:${d.qualityScore}%"></i></div>
      <div class="note">Average contact completeness</div></div>
    <div class="kpi amber"><div class="label">Duplicate Groups</div><div class="value">${fmt(d.duplicateGroups)}</div>
      <div class="note">${fmt(d.duplicateRecords)} records · ${fmt(d.extraCopies)} extra copies to merge</div></div>
    <div class="kpi red"><div class="label">Invalid Contacts</div><div class="value">${fmt(d.invalidEmail + d.invalidPhone)}</div>
      <div class="note">${fmt(d.invalidEmail)} invalid emails · ${fmt(d.invalidPhone)} invalid phones</div></div>
    <div class="kpi teal"><div class="label">Campaign Ready</div><div class="value">${fmt(d.campaignReady)}</div>
      <div class="note">Valid email in New, Contacted, or Qualified</div></div>
    <div class="kpi coral"><div class="label">Merged So Far</div><div class="value">${fmt(d.merged)}</div>
      <div class="note">${fmt(d.deleted)} soft-deleted records kept for audit</div></div>
  </section>
  <h2 style="font-size:22px;margin-top:8px">Pipeline</h2>
  <section class="kanban">${Object.keys(STAGE_COLORS).map(stage => `
    <div class="kanban-col"><div class="stage"><span class="dot" style="background:${STAGE_COLORS[stage]}"></span>${stage}</div>
      <div class="count">${fmt(statusMap[stage] || 0)}</div>
      <div class="share">${d.total ? ((statusMap[stage] || 0) / d.total * 100).toFixed(1) : 0}% of active leads</div></div>`).join('')}
  </section>
  <section class="grid-2">
    <div class="card"><h2>Leads by source</h2><div class="sub">Where the mess (and the gold) comes from</div>${bars(d.bySource)}</div>
    <div class="card"><h2>Top cities</h2><div class="sub">Normalized from aliases like jkt, sby, and jogja</div>${bars(d.byCity, true)}</div>
    <div class="card"><h2>Leads by month</h2><div class="sub">Intake trend across the demo year</div>${bars(d.monthly)}</div>
    <div class="card"><h2>Completeness</h2><div class="sub">Name, valid email, valid phone, company, and city</div>${bars(d.quality, true)}</div>
  </section>
  <section class="card"><h2>Cleaning queue</h2>
    <div class="sub">The fastest wins first. Every count here matches the Leads and Duplicates pages.</div>
    <div class="toolbar" style="margin:0">
      <button class="btn" id="go-dup">Review ${fmt(d.duplicateGroups)} duplicate groups</button>
      <button class="btn teal" id="bulk-normalize">Run bulk normalization</button>
      <button class="btn ghost" id="go-invalid">See invalid contacts</button>
      ${user.role === 'admin' ? '<button class="btn ghost" id="reset-demo">Reset Demo Workspace</button>' : ''}
    </div></section>
  <div class="footer-note">Lead Nest Demo Workspace · all leads are fictional and generated for demonstration.</div>`;
  document.getElementById('go-dup').addEventListener('click', () => { page = 'duplicates'; renderShell(); });
  document.getElementById('go-invalid').addEventListener('click', () => { leadState.quality = 'invalid-email'; leadState.page = 1; page = 'leads'; renderShell(); });
  document.getElementById('bulk-normalize').addEventListener('click', async e => {
    e.target.disabled = true;
    try { const r = await api('/api/cleaning/normalize', { method: 'POST', body: {} });
      toast(`Normalization checked ${fmt(r.checked)} leads, ${fmt(r.changed)} changed.`); renderDashboard();
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  const reset = document.getElementById('reset-demo');
  if (reset) reset.addEventListener('click', async () => {
    if (!confirm('Reset the Demo Workspace to the original fictional seed?')) return;
    await api('/api/reset', { method: 'POST', body: {} });
    toast('Demo Workspace reset.'); renderDashboard();
  });
}

/* ---------------- leads ---------------- */
const leadState = { q: '', status: '', source: '', city: '', quality: '', page: 1 };
const CITIES = ['Jakarta','Surabaya','Bandung','Medan','Semarang','Makassar','Yogyakarta','Palembang','Denpasar','Bogor','Tangerang','Bekasi'];
async function renderLeads() {
  const el = pageEl();
  el.innerHTML = `<div class="page-head"><h1>Leads</h1>
    <p>Search, filter, and tidy every contact. Scores show completeness at a glance; invalid emails and phones are flagged in red.</p></div>
  <div class="toolbar">
    <div class="search"><input type="search" id="f-q" placeholder="Search name, email, phone, or company…" value="${esc(leadState.q)}"></div>
    <select id="f-status"><option value="">All statuses</option>${Object.keys(STAGE_COLORS).map(s =>
      `<option ${leadState.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <select id="f-source"><option value="">All sources</option>${['Website','Expo','Referral','Ads','Legacy Import','Partner'].map(s =>
      `<option ${leadState.source === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <select id="f-city"><option value="">All cities</option>${CITIES.map(c =>
      `<option ${leadState.city === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
    <select id="f-quality"><option value="">All quality</option>
      <option value="campaign" ${leadState.quality === 'campaign' ? 'selected' : ''}>Campaign ready</option>
      <option value="invalid-email" ${leadState.quality === 'invalid-email' ? 'selected' : ''}>Invalid email</option>
      <option value="invalid-phone" ${leadState.quality === 'invalid-phone' ? 'selected' : ''}>Invalid phone</option>
      <option value="poor" ${leadState.quality === 'poor' ? 'selected' : ''}>Poor completeness</option></select>
  </div><div id="leads-result"></div>`;
  let timer;
  const reload = () => { leadState.page = 1; loadLeads(); };
  document.getElementById('f-q').addEventListener('input', e => { clearTimeout(timer);
    timer = setTimeout(() => { leadState.q = e.target.value; reload(); }, 300); });
  for (const f of ['status', 'source', 'city', 'quality'])
    document.getElementById('f-' + f).addEventListener('change', e => { leadState[f] = e.target.value; reload(); });
  loadLeads();
}
async function loadLeads() {
  const box = document.getElementById('leads-result');
  if (!box) return;
  box.innerHTML = '<div class="empty">Loading leads…</div>';
  const params = new URLSearchParams({ page: leadState.page, pageSize: 20 });
  for (const f of ['q', 'status', 'source', 'city', 'quality']) if (leadState[f]) params.set(f, leadState[f]);
  const d = await api('/api/leads?' + params);
  if (!d.rows.length) { box.innerHTML = '<div class="table-card"><div class="empty"><div class="big">No leads match</div>Try a different search or filter.</div></div>'; return; }
  box.innerHTML = `<div class="table-card"><div class="table-scroll"><table>
    <thead><tr><th>Lead</th><th>Email</th><th>Phone</th><th>City</th><th>Source</th><th>Status</th><th>Score</th><th></th></tr></thead>
    <tbody>${d.rows.map(l => `<tr>
      <td><div class="lead-cell"><span class="avatar" style="background:${avatarColor(l.name)}">${esc(initials(l.name))}</span>
        <span><span class="lead-name">${esc(l.name)}</span><br><span class="lead-sub">${esc(l.company || 'No company')} · #${l.id}</span></span></div></td>
      <td class="mono">${esc(l.email_norm || '—')} ${l.email_valid ? '<span class="valid-yes">✓</span>' : '<span class="valid-no">invalid</span>'}</td>
      <td class="mono">${esc(l.phone_norm || '—')} ${l.phone_valid ? '<span class="valid-yes">✓</span>' : '<span class="valid-no">invalid</span>'}</td>
      <td>${esc(l.city || '—')}</td>
      <td><span class="tag src">${esc(l.source)}</span></td>
      <td><span class="tag ${esc(l.status)}">${esc(l.status)}</span></td>
      <td><span class="score-chip ${scoreClass(l.score)}">${l.score}</span></td>
      <td><button class="btn ghost small" data-detail="${l.id}">Details</button></td></tr>`).join('')}
    </tbody></table></div></div>
  <div class="pager"><button class="btn ghost small" id="prev" ${d.page <= 1 ? 'disabled' : ''}>← Previous</button>
    <span>Page ${fmt(d.page)} of ${fmt(d.pages)} · ${fmt(d.total)} leads</span>
    <button class="btn ghost small" id="next" ${d.page >= d.pages ? 'disabled' : ''}>Next →</button></div>`;
  box.querySelectorAll('[data-detail]').forEach(b => b.addEventListener('click', () => showLead(+b.dataset.detail)));
  const prev = document.getElementById('prev'), next = document.getElementById('next');
  if (prev) prev.addEventListener('click', () => { leadState.page--; loadLeads(); });
  if (next) next.addEventListener('click', () => { leadState.page++; loadLeads(); });
}
async function showLead(id) {
  const l = await api('/api/leads/' + id);
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-label="Lead details">
    <div class="lead-cell" style="margin-bottom:14px"><span class="avatar" style="background:${avatarColor(l.name)};width:54px;height:54px;font-size:19px">${esc(initials(l.name))}</span>
      <span><h2 style="margin:0">${esc(l.name)}</h2><span class="lead-sub">Lead #${l.id} · entered ${esc(l.created_date)} via ${esc(l.source)}</span></span></div>
    <dl>
      <dt>Email (raw)</dt><dd class="mono">${esc(l.email_raw || '—')}</dd>
      <dt>Email (clean)</dt><dd class="mono">${esc(l.email_norm || '—')} ${l.email_valid ? '<span class="valid-yes">valid</span>' : '<span class="valid-no">invalid</span>'}</dd>
      <dt>Phone (raw)</dt><dd class="mono">${esc(l.phone_raw || '—')}</dd>
      <dt>Phone (clean)</dt><dd class="mono">${esc(l.phone_norm || '—')} ${l.phone_valid ? '<span class="valid-yes">valid</span>' : '<span class="valid-no">invalid</span>'}</dd>
      <dt>Company</dt><dd>${esc(l.company || '—')}</dd>
      <dt>City</dt><dd>${esc(l.city || '—')}${l.city_raw && l.city_raw !== l.city ? ` <span class="lead-sub">(entered as “${esc(l.city_raw)}”)</span>` : ''}</dd>
      <dt>Completeness</dt><dd><span class="score-chip ${scoreClass(l.score)}">${l.score} / 100</span></dd>
      <dt>Status</dt><dd><select id="m-status" style="padding:9px 14px;border:2px solid var(--line);border-radius:999px;font-weight:800">
        ${Object.keys(STAGE_COLORS).map(s => `<option ${l.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></dd>
    </dl>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <button class="btn teal" id="m-save">Save status</button>
      <button class="btn ghost" id="m-delete">Soft delete</button>
      <button class="btn ghost" id="m-close">Close</button>
    </div></div>`;
  document.body.appendChild(back);
  const close = () => back.remove();
  back.addEventListener('click', e => { if (e.target === back) close(); });
  back.querySelector('#m-close').addEventListener('click', close);
  back.querySelector('#m-save').addEventListener('click', async () => {
    await api('/api/leads/' + id, { method: 'PATCH', body: { status: back.querySelector('#m-status').value } });
    toast('Status updated.'); close(); loadLeads();
  });
  back.querySelector('#m-delete').addEventListener('click', async () => {
    if (!confirm('Soft-delete this lead? It stays in the audit trail.')) return;
    await api('/api/leads/' + id, { method: 'DELETE', body: {} });
    toast('Lead soft-deleted.'); close(); loadLeads();
  });
}

/* ---------------- duplicates ---------------- */
let dupPage = 1;
async function renderDuplicates() {
  loading();
  const d = await api(`/api/duplicates?page=${dupPage}&pageSize=8`);
  const merges = await api('/api/merges');
  pageEl().innerHTML = `<div class="page-head"><h1>Duplicate <span class="accent">nest</span></h1>
    <p>${fmt(d.totalGroups)} groups covering ${fmt(d.totalRecords)} records, matched by normalized email, normalized phone, or the same name and company.
    Pick the record to keep, then merge. ${user.role !== 'admin' ? 'Merging is admin-only; you are signed in as operator.' : 'Merges can be undone from the history below.'}</p></div>
  <div style="margin-top:22px">${d.groups.map((g, gi) => `
    <section class="dup-group" data-group="${gi}">
      <div class="dup-head"><h3>${esc(g.members[0].name)}</h3>
        <span class="conf">${g.confidence}% confidence</span>
        ${g.reasons.map(r => `<span class="reason">${esc(r)}</span>`).join('')}
        <span class="pill demo">${g.members.length} records</span></div>
      <div class="member-grid">${g.members.map(m => `
        <article class="member ${m.id === g.suggestedPrimaryId ? 'primary' : ''}" data-member="${m.id}" tabindex="0" role="button" aria-pressed="${m.id === g.suggestedPrimaryId}">
          <div class="keep">● Keep this record</div>
          <div class="lead-cell" style="margin-top:6px"><span class="avatar" style="background:${avatarColor(m.name)}">${esc(initials(m.name))}</span>
            <span><span class="lead-name">${esc(m.name)}</span><br><span class="lead-sub">#${m.id} · ${esc(m.source)} · ${esc(m.created_date)}</span></span>
            <span class="score-chip ${scoreClass(m.score)}" style="margin-left:auto">${m.score}</span></div>
          <dl>
            <div><dt>Email:</dt> <dd class="mono">${esc(m.email_norm || '—')}</dd> ${m.email_valid ? '' : '<span class="valid-no">invalid</span>'}</div>
            <div><dt>Phone:</dt> <dd class="mono">${esc(m.phone_norm || '—')}</dd> ${m.phone_valid ? '' : '<span class="valid-no">invalid</span>'}</div>
            <div><dt>Company:</dt> <dd>${esc(m.company || '—')}</dd></div>
            <div><dt>City:</dt> <dd>${esc(m.city || '—')}</dd> · <dt>Status:</dt> <dd>${esc(m.status)}</dd></div>
          </dl>
        </article>`).join('')}
      </div>
      <div class="dup-actions">
        <button class="btn" data-merge="${gi}" ${user.role !== 'admin' ? 'disabled' : ''}>Merge into kept record</button>
        <span class="hint">Blank fields on the kept record are filled from the duplicates. Nothing is hard-deleted.</span>
      </div>
    </section>`).join('') || '<div class="card empty"><div class="big">No duplicates left</div>Your nest is tidy.</div>'}
  </div>
  <div class="pager"><button class="btn ghost small" id="dup-prev" ${d.page <= 1 ? 'disabled' : ''}>← Previous</button>
    <span>Page ${fmt(d.page)} of ${fmt(d.pages)} · ${fmt(d.totalGroups)} groups</span>
    <button class="btn ghost small" id="dup-next" ${d.page >= d.pages ? 'disabled' : ''}>Next →</button></div>
  <section class="card"><h2>Merge history</h2><div class="sub">Every merge is logged and reversible by an admin.</div>
    ${merges.rows.length ? `<div class="table-scroll"><table><thead><tr><th>When</th><th>Kept lead</th><th>Merged records</th><th>By</th><th></th></tr></thead>
      <tbody>${merges.rows.map(m => `<tr><td class="mono">${esc(m.created_at.slice(0, 16).replace('T', ' '))}</td>
        <td><strong>${esc(m.primary_name || '')}</strong> <span class="lead-sub">#${m.primary_id}</span></td>
        <td class="mono">${esc(JSON.parse(m.merged_ids).map(id => '#' + id).join(', '))}</td>
        <td>${esc(m.user_email)}</td>
        <td>${m.undone_at ? '<span class="tag Lost">Undone</span>' :
          user.role === 'admin' ? `<button class="btn ghost small" data-undo="${m.id}">Undo merge</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No merges yet. Your first tidy-up will appear here.</div>'}
  </section>`;
  pageEl().querySelectorAll('.member').forEach(card => {
    const choose = () => {
      const group = card.closest('.dup-group');
      group.querySelectorAll('.member').forEach(c => { c.classList.remove('primary'); c.setAttribute('aria-pressed', 'false'); });
      card.classList.add('primary'); card.setAttribute('aria-pressed', 'true');
    };
    card.addEventListener('click', choose);
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
  });
  pageEl().querySelectorAll('[data-merge]').forEach(btn => btn.addEventListener('click', async () => {
    const group = btn.closest('.dup-group');
    const primaryId = +group.querySelector('.member.primary').dataset.member;
    const memberIds = [...group.querySelectorAll('.member')].map(c => +c.dataset.member).filter(id => id !== primaryId);
    btn.disabled = true;
    try {
      await api('/api/duplicates/merge', { method: 'POST', body: { primaryId, memberIds, reason: 'Manual merge from Duplicates page' } });
      toast(`Merged ${memberIds.length} duplicate(s) into lead #${primaryId}.`);
      renderDuplicates();
    } catch (err) { toast(err.message); btn.disabled = false; }
  }));
  pageEl().querySelectorAll('[data-undo]').forEach(btn => btn.addEventListener('click', async () => {
    await api(`/api/merges/${btn.dataset.undo}/undo`, { method: 'POST', body: {} });
    toast('Merge undone.'); renderDuplicates();
  }));
  const prev = document.getElementById('dup-prev'), next = document.getElementById('dup-next');
  if (prev) prev.addEventListener('click', () => { dupPage--; renderDuplicates(); });
  if (next) next.addEventListener('click', () => { dupPage++; renderDuplicates(); });
}

/* ---------------- import & export ---------------- */
function renderImport() {
  pageEl().innerHTML = `<div class="page-head"><h1>Import <span class="accent-teal">&amp; export</span></h1>
    <p>Drop a messy CSV or Excel file. Lead Nest normalizes emails, phones (+62 becomes 08…), cities, and statuses,
    then reports exactly what happened to every row: received = inserted + failed + duplicates.</p></div>
  <section class="grid-2" style="margin-top:22px">
    <div>
      <div class="drop" id="drop">
        <div class="big">Drop your lead file here</div>
        <p>CSV or XLSX with a header row. English headers work, and Indonesian aliases
        (<code>nama</code>, <code>telepon</code>, <code>perusahaan</code>, <code>kota</code>, <code>sumber</code>) are accepted too.</p>
        <button class="btn" id="pick">Choose file</button>
        <input type="file" id="file" accept=".csv,.xlsx,text/csv" hidden>
      </div>
      <div id="import-result"></div>
    </div>
    <div class="card"><h2>Export a clean segment</h2>
      <div class="sub">Formula-injection-safe CSV or Excel, ready for your CRM or campaign tool.</div>
      <div class="field"><label for="segment">Segment</label>
        <select id="segment">
          <option value="campaign">Campaign ready (valid email, early pipeline)</option>
          <option value="all">All active leads</option>
          <option value="invalid">Invalid contacts (fix-up list)</option>
        </select></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn teal" id="export-csv">Download CSV</button>
        <button class="btn ghost" id="export-xlsx">Download Excel</button>
      </div>
      <div class="sub" style="margin-top:20px">Try the sample first: <code>samples/messy-lead-import.csv</code> in the project folder
      contains duplicates, +62 phones, city aliases, and broken rows on purpose.</div>
    </div>
  </section>`;
  const drop = document.getElementById('drop'), file = document.getElementById('file');
  document.getElementById('pick').addEventListener('click', () => file.click());
  file.addEventListener('change', () => file.files[0] && handleImport(file.files[0]));
  ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handleImport(f); });
  const download = format => {
    const segment = document.getElementById('segment').value;
    window.location.href = `/api/export?format=${format}&segment=${segment}`;
    toast('Export started.');
  };
  document.getElementById('export-csv').addEventListener('click', () => download('csv'));
  document.getElementById('export-xlsx').addEventListener('click', () => download('xlsx'));
}
async function handleImport(file) {
  const box = document.getElementById('import-result');
  box.innerHTML = '<div class="empty">Reading and checking every row…</div>';
  try {
    let payload;
    if (/\.xlsx$/i.test(file.name)) {
      const buf = new Uint8Array(await file.arrayBuffer());
      let bin = ''; buf.forEach(b => { bin += String.fromCharCode(b); });
      payload = { xlsxBase64: btoa(bin) };
    } else payload = { csv: await file.text() };
    const r = await api('/api/import', { method: 'POST', body: payload });
    const problemCsv = 'Line,Result,Reason,Name,Email,Phone\n' + r.problems.map(p =>
      [p.line, p.result, p.reason, p.name, p.email, p.phone].map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\n');
    box.innerHTML = `<div class="report-grid">
      <div class="report-num"><div class="n">${fmt(r.received)}</div><div class="l">Received</div></div>
      <div class="report-num"><div class="n" style="color:var(--green)">${fmt(r.inserted)}</div><div class="l">Inserted</div></div>
      <div class="report-num"><div class="n" style="color:var(--red)">${fmt(r.failed)}</div><div class="l">Failed</div></div>
      <div class="report-num"><div class="n" style="color:#c47f0a">${fmt(r.duplicates)}</div><div class="l">Duplicates</div></div>
    </div>
    <p style="font-weight:800">${fmt(r.received)} received = ${fmt(r.inserted)} inserted + ${fmt(r.failed)} failed + ${fmt(r.duplicates)} duplicates. The numbers reconcile.</p>
    ${r.problems.length ? `<div class="table-card"><div class="table-scroll"><table>
      <thead><tr><th>Line</th><th>Result</th><th>Reason</th><th>Name</th><th>Email</th><th>Phone</th></tr></thead>
      <tbody>${r.problems.slice(0, 50).map(p => `<tr><td class="mono">${p.line}</td>
        <td><span class="tag ${p.result === 'Failed' ? 'Lost' : 'Contacted'}">${esc(p.result)}</span></td>
        <td>${esc(p.reason)}</td><td>${esc(p.name)}</td><td class="mono">${esc(p.email)}</td><td class="mono">${esc(p.phone)}</td></tr>`).join('')}
      </tbody></table></div></div>
      <div style="margin-top:14px"><button class="btn ghost" id="dl-problems">Download problem rows (CSV)</button></div>` : ''}`;
    const dl = document.getElementById('dl-problems');
    if (dl) dl.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([problemCsv], { type: 'text/csv' }));
      a.download = 'lead-nest-problem-rows.csv'; a.click(); URL.revokeObjectURL(a.href);
    });
    toast('Import finished.');
  } catch (err) { box.innerHTML = `<div class="error-box" style="display:block">${esc(err.message)}</div>`; }
}

/* ---------------- audit ---------------- */
async function renderAudit() {
  loading();
  const d = await api('/api/audit');
  pageEl().innerHTML = `<div class="page-head"><h1>Audit log</h1>
    <p>Imports, merges, exports, status changes, and resets — every action on the nest, newest first.</p></div>
  <div class="table-card" style="margin-top:22px"><div class="table-scroll"><table>
    <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
    <tbody>${d.rows.map(r => `<tr><td class="mono">${esc(r.created_at.slice(0, 16).replace('T', ' '))}</td>
      <td>${esc(r.user_email)}</td><td><span class="tag src">${esc(r.action)}</span></td><td>${esc(r.detail)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}

/* ---------------- boot ---------------- */
api('/api/me').then(u => { user = u; renderShell(); }).catch(() => renderLogin());
