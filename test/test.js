'use strict';
/* Lead Nest integration tests: boot the real server on a temp database. */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 4199;
const BASE = `http://127.0.0.1:${PORT}`;
const dbPath = path.join(os.tmpdir(), `leadnest-test-${process.pid}.db`);
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}
async function req(method, p, { cookie, body } = {}) {
  const res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DB_PATH: dbPath }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(BASE + '/'); if (r.ok) break; } catch { /* wait */ }
      await new Promise(r => setTimeout(r, 250));
    }
    console.log('Lead Nest tests');

    const home = await (await fetch(BASE + '/')).text();
    check('home page says Lead Nest with a space', home.includes('Lead Nest') && !home.includes('LeadNest'));

    const noAuth = await req('GET', '/api/dashboard');
    check('dashboard requires sign-in', noAuth.status === 401);
    const bad = await req('POST', '/api/login', { body: { email: 'admin@demo.example', password: 'wrong' } });
    check('wrong password rejected', bad.status === 401);
    const admin = await req('POST', '/api/login', { body: { email: 'admin@demo.example', password: 'admin123' } });
    check('admin signs in', admin.status === 200 && admin.data.role === 'admin');
    const operator = await req('POST', '/api/login', { body: { email: 'operator@demo.example', password: 'operator123' } });
    check('operator signs in', operator.status === 200 && operator.data.role === 'operator');

    const dash = (await req('GET', '/api/dashboard', { cookie: admin.cookie })).data;
    check('seed has 12,000 active leads', dash.total === 12000, `got ${dash.total}`);
    check('unique leads = total - extra copies', dash.uniqueLeads === dash.total - dash.extraCopies);
    check('duplicate groups detected', dash.duplicateGroups > 500, `got ${dash.duplicateGroups}`);
    check('duplicate records reconcile', dash.duplicateRecords - dash.duplicateGroups === dash.extraCopies);
    check('invalid contacts exist in seed', dash.invalidEmail > 0 && dash.invalidPhone > 0);
    check('quality score is a percentage', dash.qualityScore > 50 && dash.qualityScore <= 100, `got ${dash.qualityScore}`);
    const statusSum = dash.byStatus.reduce((s, r) => s + r.c, 0);
    check('pipeline counts sum to total', statusSum === dash.total, `${statusSum} vs ${dash.total}`);
    const sourceSum = dash.bySource.reduce((s, r) => s + r.c, 0);
    check('source counts sum to total', sourceSum === dash.total);

    const leads = (await req('GET', '/api/leads?page=1&pageSize=5&status=Qualified', { cookie: admin.cookie })).data;
    check('leads filter + pagination', leads.rows.length === 5 && leads.rows.every(l => l.status === 'Qualified') && leads.total > 5);
    const search = (await req('GET', '/api/leads?q=' + encodeURIComponent(leads.rows[0].email_norm), { cookie: admin.cookie })).data;
    check('search finds lead by email', search.total >= 1);

    const first = leads.rows[0];
    const patched = await req('PATCH', `/api/leads/${first.id}`, { cookie: operator.cookie, body: { status: 'Proposal' } });
    check('operator can change status', patched.status === 200 && patched.data.status === 'Proposal');
    const badStatus = await req('PATCH', `/api/leads/${first.id}`, { cookie: admin.cookie, body: { status: 'Banana' } });
    check('unknown status rejected', badStatus.status === 400);

    const dups = (await req('GET', '/api/duplicates?page=1&pageSize=3', { cookie: admin.cookie })).data;
    check('duplicate groups have reasons + confidence',
      dups.groups.length === 3 && dups.groups.every(g => g.reasons.length && g.confidence >= 80 && g.members.length >= 2));
    const group = dups.groups[0];
    const opMerge = await req('POST', '/api/duplicates/merge', { cookie: operator.cookie,
      body: { primaryId: group.suggestedPrimaryId, memberIds: group.members.map(m => m.id) } });
    check('operator cannot merge', opMerge.status === 403);
    const before = (await req('GET', '/api/dashboard', { cookie: admin.cookie })).data;
    const merge = await req('POST', '/api/duplicates/merge', { cookie: admin.cookie,
      body: { primaryId: group.suggestedPrimaryId, memberIds: group.members.map(m => m.id) } });
    check('admin merges a group', merge.status === 200 && merge.data.mergeId > 0);
    const after = (await req('GET', '/api/dashboard', { cookie: admin.cookie })).data;
    check('active total drops by merged copies', after.total === before.total - (group.members.length - 1),
      `${before.total} -> ${after.total}`);
    const undo = await req('POST', `/api/merges/${merge.data.mergeId}/undo`, { cookie: admin.cookie, body: {} });
    check('merge can be undone', undo.status === 200);
    const restored = (await req('GET', '/api/dashboard', { cookie: admin.cookie })).data;
    check('undo restores active total', restored.total === before.total);

    const sample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'messy-lead-import.csv'), 'utf8');
    const imp = (await req('POST', '/api/import', { cookie: operator.cookie, body: { csv: sample } })).data;
    check('import counts reconcile', imp.received === imp.inserted + imp.failed + imp.duplicates,
      JSON.stringify({ r: imp.received, i: imp.inserted, f: imp.failed, d: imp.duplicates }));
    check('import received 10 rows', imp.received === 10);
    check('import catches in-file duplicate', imp.duplicates >= 1);
    check('import fails broken rows with reasons', imp.failed >= 2 && imp.problems.every(p => p.reason && p.line >= 2));
    const imported = (await req('GET', '/api/leads?q=rina.amelia@company.co.id', { cookie: admin.cookie })).data;
    check('imported phone normalized +62 to 08', imported.rows.some(l => l.phone_norm === '081234567890'));
    check('imported city alias jkt normalized', imported.rows.some(l => l.city === 'Jakarta'));

    const exp = await req('GET', '/api/export?format=csv&segment=campaign', { cookie: admin.cookie });
    check('campaign export is CSV with headers', exp.status === 200 && String(exp.data).startsWith('ID,Name,Email'));
    const evil = (await req('GET', '/api/leads?q=' + encodeURIComponent('Dedi Kurniawan'), { cookie: admin.cookie })).data;
    check('formula-like email stored safely', evil.total >= 1);
    const expAll = await req('GET', '/api/export?format=csv&segment=all', { cookie: admin.cookie });
    check('export escapes formula injection', !/(^|,)=2\+5/m.test(String(expAll.data)) && String(expAll.data).includes("'=2+5"));
    const expXlsx = await fetch(BASE + '/api/export?format=xlsx&segment=campaign', { headers: { Cookie: admin.cookie } });
    const xlsxBuf = Buffer.from(await expXlsx.arrayBuffer());
    check('excel export returns xlsx zip', expXlsx.status === 200 && xlsxBuf.slice(0, 2).toString() === 'PK');

    const norm = (await req('POST', '/api/cleaning/normalize', { cookie: operator.cookie, body: {} })).data;
    check('bulk normalization checks all active leads', norm.checked >= 12000, `got ${norm.checked}`);

    const opReset = await req('POST', '/api/reset', { cookie: operator.cookie, body: {} });
    check('operator cannot reset demo', opReset.status === 403);
    const audit = (await req('GET', '/api/audit', { cookie: admin.cookie })).data;
    check('audit log records actions', audit.rows.length >= 5 && audit.rows.some(r => r.action === 'import'));
    const reset = await req('POST', '/api/reset', { cookie: admin.cookie, body: {} });
    check('admin resets demo workspace', reset.status === 200);
    const fresh = (await req('GET', '/api/dashboard', { cookie: admin.cookie })).data;
    check('reset restores 12,000 leads', fresh.total === 12000 && fresh.merged === 0);

    const del = await req('DELETE', `/api/leads/${first.id}`, { cookie: operator.cookie, body: {} });
    check('soft delete works', del.status === 200);
    const afterDel = (await req('GET', '/api/dashboard', { cookie: admin.cookie })).data;
    check('soft delete reduces active total by one', afterDel.total === 11999 && afterDel.deleted === 1);
  } finally {
    server.kill();
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + suffix); } catch { /* ignore */ } }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
  console.log('ALL TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
