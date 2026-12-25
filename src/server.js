'use strict';
// Lead Nest — CRM Lead Cleaning & Deduplication (local demo, fictional data)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { writeXlsx, readXlsx } = require('./xlsx');

const PORT = process.env.PORT || 4177;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'leadnest.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT, role TEXT, pass TEXT);
CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY, name TEXT, email_raw TEXT, email_norm TEXT, email_valid INTEGER,
  phone_raw TEXT, phone_norm TEXT, phone_valid INTEGER, company TEXT, city_raw TEXT, city TEXT, source TEXT, status TEXT,
  score INTEGER, created_date TEXT, deleted_at TEXT, merged_into INTEGER, origin TEXT DEFAULT 'seed');
CREATE TABLE IF NOT EXISTS merges(id INTEGER PRIMARY KEY, primary_id INTEGER, merged_ids TEXT, reason TEXT,
  user_email TEXT, created_at TEXT, undone_at TEXT, snapshot TEXT);
CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY, user_email TEXT, action TEXT, detail TEXT, created_at TEXT);
CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email_norm);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone_norm);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, source, city);`);

const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
function audit(email, action, detail) {
  db.prepare('INSERT INTO audit_logs(user_email,action,detail,created_at) VALUES(?,?,?,?)').run(email || '-', action, detail, now());
}

// ---------- normalization ----------
const STATUSES = ['New', 'Contacted', 'Qualified', 'Proposal', 'Won', 'Lost'];
const SOURCES = ['Website', 'Expo', 'Referral', 'Ads', 'Legacy Import', 'Partner'];
const CITY_ALIASES = { jkt: 'Jakarta', jakarta: 'Jakarta', sby: 'Surabaya', surabaya: 'Surabaya', bdg: 'Bandung', bandung: 'Bandung',
  mdn: 'Medan', medan: 'Medan', smg: 'Semarang', semarang: 'Semarang', mks: 'Makassar', makassar: 'Makassar',
  yogya: 'Yogyakarta', yogyakarta: 'Yogyakarta', jogja: 'Yogyakarta', plb: 'Palembang', palembang: 'Palembang',
  dps: 'Denpasar', denpasar: 'Denpasar', bgr: 'Bogor', bogor: 'Bogor', tgr: 'Tangerang', tangerang: 'Tangerang', bks: 'Bekasi', bekasi: 'Bekasi' };
const STATUS_ALIASES = { new: 'New', baru: 'New', contacted: 'Contacted', 'follow up': 'Contacted', followup: 'Contacted', dihubungi: 'Contacted',
  qualified: 'Qualified', kualifikasi: 'Qualified', proposal: 'Proposal', penawaran: 'Proposal', won: 'Won', menang: 'Won', deal: 'Won',
  lost: 'Lost', kalah: 'Lost', gagal: 'Lost' };
const SOURCE_ALIASES = { website: 'Website', web: 'Website', expo: 'Expo', pameran: 'Expo', referral: 'Referral', referensi: 'Referral',
  ads: 'Ads', iklan: 'Ads', 'legacy import': 'Legacy Import', 'import lama': 'Legacy Import', partner: 'Partner', mitra: 'Partner' };

function normEmail(raw) {
  const e = String(raw || '').trim().toLowerCase();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? 1 : 0;
  return { norm: valid ? e : e, valid };
}
function normPhone(raw) {
  let p = String(raw || '').replace(/[^\d+]/g, '');
  if (p.startsWith('+62')) p = '0' + p.slice(3);
  else if (p.startsWith('62') && p.length > 10) p = '0' + p.slice(2);
  const valid = /^08\d{8,12}$/.test(p) ? 1 : 0;
  return { norm: p, valid };
}
function normCity(raw) {
  const c = String(raw || '').trim();
  return CITY_ALIASES[c.toLowerCase()] || (c ? c.replace(/\b\w/g, ch => ch.toUpperCase()) : '');
}
function normStatus(raw) { return STATUS_ALIASES[String(raw || '').trim().toLowerCase()] || 'New'; }
function normSource(raw) { return SOURCE_ALIASES[String(raw || '').trim().toLowerCase()] || 'Website'; }
function completeness(l) {
  let s = 0;
  if (l.name && l.name.trim().length >= 3) s += 20;
  if (l.email_valid) s += 30;
  if (l.phone_valid) s += 25;
  if (l.company && l.company.trim()) s += 15;
  if (l.city && l.city.trim()) s += 10;
  return s;
}
function buildLead(r) {
  const e = normEmail(r.email), p = normPhone(r.phone);
  const lead = { name: String(r.name || '').trim(), email_raw: String(r.email || '').trim(), email_norm: e.norm, email_valid: e.valid,
    phone_raw: String(r.phone || '').trim(), phone_norm: p.norm, phone_valid: p.valid,
    company: String(r.company || '').trim(), city_raw: String(r.city || '').trim(), city: normCity(r.city),
    source: normSource(r.source), status: normStatus(r.status), created_date: r.created_date || '2026-01-15' };
  lead.score = completeness(lead);
  return lead;
}
const insLead = () => db.prepare(`INSERT INTO leads(name,email_raw,email_norm,email_valid,phone_raw,phone_norm,phone_valid,
  company,city_raw,city,source,status,score,created_date,origin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
function insertLead(l, origin) {
  const info = insLead().run(l.name, l.email_raw, l.email_norm, l.email_valid, l.phone_raw, l.phone_norm, l.phone_valid,
    l.company, l.city_raw, l.city, l.source, l.status, l.score, l.created_date, origin || 'seed');
  return Number(info.lastInsertRowid);
}

// ---------- deterministic seed: 12,000 leads ----------
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const FIRST = ['Andi','Budi','Citra','Dewi','Eko','Fitri','Gilang','Hana','Irfan','Joko','Kartika','Lukman','Maya','Nadia','Oscar','Putri','Rian','Sari','Tono','Utami','Vina','Wahyu','Yoga','Zahra','Agus','Bambang','Cahya','Dian','Erlina','Fajar','Gita','Hendra','Intan','Jaya','Krisna','Laras','Made','Novi','Okta','Pandu','Ratna','Surya','Tari','Umar','Vera','Wulan','Yusuf','Zainal','Anisa','Bagus','Candra','Dodi','Elisa','Fikri','Galih','Hesti','Iwan','Jeni','Kurnia','Lia'];
const LAST = ['Pratama','Saputra','Wijaya','Kusuma','Nugroho','Hidayat','Rahmawati','Santoso','Puspita','Anggraini','Firmansyah','Utama','Lestari','Maharani','Gunawan','Hartono','Salim','Halim','Nugraha','Pramudya','Setiawan','Kurniawan','Handoko','Wibowo','Suharto','Marlina','Yuliana','Fauzi','Ramadhan','Akbar','Maulana','Hakim','Syahputra','Nugraheni','Pertiwi','Amelia','Rizki','Fadillah','Hasanah','Mulyadi','Suryana','Kusnadi','Wardana','Pangestu','Nugroho','Saputri','Wahyuni','Indrawati','Kusumawati','Rahayu','Ningsih','Astuti','Handayani','Puspitasari','Anggraeni','Fitriani','Nuraini','Safitri','Melati','Permata'];
const COMPANIES = ['Nusantara Retail Group','Berkah Logistik','Sinar Abadi Foods','Maju Bersama Tech','Cahaya Medika','Artha Finance','Garuda Travel','Bumi Properti','Samudra Shipping','Tirta Waterworks','Prima Edukasi','Karya Konstruksi','Lintas Media','Pangan Sejahtera','Orbit Digital','Mega Elektronik','Sumber Rejeki Mart','Duta Otomotif','Harmoni Hotel Group','Cipta Karya Studio','Fajar Textile','Global Agro','Inti Plastik','Jaya Steel','Kencana Cosmetics','Laras Furniture','Mitra Konsultan','Nusa Cloud','Omega Security','Pilar Insurance','Quantum Labs','Rimba Timber','Sakti Mining','Tunas Pharma','Unggul Printing','Visi Architect','Wira Packaging','Xenia Catering','Yasa Transport','Zebra Apparel'];
const CITIES = Object.values({ a:'Jakarta', b:'Surabaya', c:'Bandung', d:'Medan', e:'Semarang', f:'Makassar', g:'Yogyakarta', h:'Palembang', i:'Denpasar', j:'Bogor', k:'Tangerang', l:'Bekasi' });
const DOMAINS = ['gmail.com','yahoo.co.id','outlook.com','company.co.id','mail.id','bisnis.id'];
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

function seed() {
  db.exec('DELETE FROM merges; DELETE FROM leads; DELETE FROM audit_logs; DELETE FROM users;');
  const insU = db.prepare('INSERT INTO users(email,name,role,pass) VALUES(?,?,?,?)');
  insU.run('admin@demo.example', 'Admin Demo', 'admin', hash('admin123'));
  insU.run('operator@demo.example', 'Operator Demo', 'operator', hash('operator123'));
  const rnd = mulberry32(20261225);
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const identities = [];
  db.exec('BEGIN');
  try {
    // 10,200 unique identities, some intentionally dirty
    for (let i = 0; i < 10200; i++) {
      const name = pick(FIRST) + ' ' + pick(LAST) + (rnd() < 0.6 ? ' ' + pick(LAST) : '');
      const company = rnd() < 0.10 ? '' : pick(COMPANIES);
      const city = pick(CITIES);
      const emailLocal = name.toLowerCase().replace(/\s+/g, '.') + '.' + (1000 + i);
      let email = emailLocal + '@' + pick(DOMAINS);
      let phone = '08' + String(1200000000 + i * 37 % 899999999).padStart(10, '0');
      let cityRaw = city, status = pick(STATUSES), source = pick(SOURCES);
      const dirty = rnd();
      if (dirty < 0.08) email = email.toUpperCase();                       // case variant
      else if (dirty < 0.13) phone = '+62' + phone.slice(1);               // +62 format
      else if (dirty < 0.18) cityRaw = city.toLowerCase();                 // lowercase city
      else if (dirty < 0.21) cityRaw = { Jakarta:'jkt', Surabaya:'sby', Bandung:'bdg', Medan:'mdn', Semarang:'smg', Makassar:'mks', Yogyakarta:'jogja', Palembang:'plb', Denpasar:'dps', Bogor:'bgr', Tangerang:'tgr', Bekasi:'bks' }[city];
      else if (dirty < 0.24) status = status.toLowerCase();                // inconsistent status casing
      else if (dirty < 0.30) email = email.replace('@', '');               // invalid email
      else if (dirty < 0.36) phone = '';                                   // missing phone
      const lead = buildLead({ name, email, phone, company, city: cityRaw, source, status,
        created_date: addDays('2026-01-05', Math.floor(rnd() * 350)) });
      const id = insertLead(lead, 'seed');
      identities.push({ id, name, email: emailLocal + '@' + email.split('@')[1], phone: '08' + String(1200000000 + i * 37 % 899999999).padStart(10, '0'), company, city });
    }
    // 1,400 duplicate copies with realistic variations
    for (let i = 0; i < 1400; i++) {
      const src = identities[Math.floor(rnd() * identities.length)];
      const variant = rnd();
      let email = src.email, phone = src.phone, name = src.name;
      if (variant < 0.4) email = email.toUpperCase();
      else if (variant < 0.7) phone = '+62' + phone.slice(1);
      else if (variant < 0.85) { email = 'contact.' + email; }            // same phone, new email
      else { phone = '08' + String(1300000000 + i * 91 % 899999999).padStart(10, '0'); } // same email, new phone
      const lead = buildLead({ name, email, phone, company: src.company,
        city: rnd() < 0.5 ? src.city.toLowerCase() : src.city,
        source: pick(SOURCES), status: pick(STATUSES),
        created_date: addDays('2026-02-01', Math.floor(rnd() * 320)) });
      insertLead(lead, 'seed-duplicate');
    }
    // 400 messy rows: invalid or incomplete contacts
    for (let i = 0; i < 400; i++) {
      const name = pick(FIRST) + ' ' + pick(LAST);
      const kind = rnd();
      const email = kind < 0.4 ? name.toLowerCase().replace(/\s+/g, '.') + 'gmail.com'
        : kind < 0.7 ? '' : name.toLowerCase().replace(/\s+/g, '.') + '@' + pick(DOMAINS);
      const phone = kind < 0.4 ? '08' + String(1400000000 + i * 53 % 899999999).padStart(10, '0')
        : kind < 0.7 ? '021' + String(5000000 + i) : '';
      const lead = buildLead({ name, email, phone, company: rnd() < 0.7 ? pick(COMPANIES) : '',
        city: pick(CITIES).toLowerCase(), source: pick(SOURCES), status: pick(STATUSES),
        created_date: addDays('2026-03-01', Math.floor(rnd() * 290)) });
      insertLead(lead, 'seed-messy');
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  audit('system', 'seed', 'Demo seed: 12,000 fictional CRM leads (10,200 identities, 1,400 duplicate copies, 400 messy rows)');
}

// ---------- duplicate detection (union-find) ----------
function activeLeads() {
  return db.prepare('SELECT * FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL').all();
}
function duplicateGroups() {
  const leads = activeLeads();
  const parent = new Map(leads.map(l => [l.id, l.id]));
  const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const byKey = new Map();
  const addKey = (key, id) => { if (!key) return; if (byKey.has(key)) union(byKey.get(key), id); else byKey.set(key, id); };
  for (const l of leads) {
    if (l.email_valid) addKey('e:' + l.email_norm, l.id);
    if (l.phone_valid) addKey('p:' + l.phone_norm, l.id);
    addKey('n:' + l.name.toLowerCase().trim() + '|' + l.company.toLowerCase().trim(), l.id);
  }
  const groups = new Map();
  for (const l of leads) { const r = find(l.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(l); }
  const result = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const emails = new Set(members.filter(m => m.email_valid).map(m => m.email_norm));
    const phones = new Set(members.filter(m => m.phone_valid).map(m => m.phone_norm));
    const reasons = [], confidences = [];
    if (emails.size && members.filter(m => m.email_valid).length > emails.size) { reasons.push('Same normalized email'); confidences.push(98); }
    if (phones.size && members.filter(m => m.phone_valid).length > phones.size) { reasons.push('Same normalized phone'); confidences.push(95); }
    const nameCo = new Set(members.map(m => m.name.toLowerCase() + '|' + m.company.toLowerCase()));
    if (nameCo.size < members.length) { reasons.push('Same name and company'); confidences.push(82); }
    if (!reasons.length) { reasons.push('Linked by shared contact keys'); confidences.push(80); }
    members.sort((a, b) => b.score - a.score || a.id - b.id);
    result.push({ key: members.map(m => m.id).join('-'), members, reasons,
      confidence: Math.max(...confidences), suggestedPrimaryId: members[0].id });
  }
  result.sort((a, b) => b.members.length - a.members.length || b.confidence - a.confidence || a.members[0].id - b.members[0].id);
  return { leads, groups: result };
}

// ---------- dashboard ----------
function dashboard() {
  const one = sql => db.prepare(sql).get();
  const total = one('SELECT COUNT(*) c FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL').c;
  const merged = one('SELECT COUNT(*) c FROM leads WHERE merged_into IS NOT NULL').c;
  const deleted = one('SELECT COUNT(*) c FROM leads WHERE deleted_at IS NOT NULL').c;
  const invalidEmail = one('SELECT COUNT(*) c FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL AND email_valid=0').c;
  const invalidPhone = one('SELECT COUNT(*) c FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL AND phone_valid=0').c;
  const avgScore = one('SELECT ROUND(AVG(score),1) a FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL').a;
  const campaignReady = one(`SELECT COUNT(*) c FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL
    AND email_valid=1 AND status IN ('New','Contacted','Qualified')`).c;
  const { groups } = duplicateGroups();
  const dupRecords = groups.reduce((s, g) => s + g.members.length, 0);
  const uniqueLeads = total - groups.reduce((s, g) => s + g.members.length - 1, 0);
  const by = col => db.prepare(`SELECT ${col} k, COUNT(*) c FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL GROUP BY ${col} ORDER BY c DESC`).all();
  const monthly = db.prepare(`SELECT substr(created_date,1,7) k, COUNT(*) c FROM leads
    WHERE deleted_at IS NULL AND merged_into IS NULL GROUP BY k ORDER BY k`).all();
  const quality = db.prepare(`SELECT CASE WHEN score>=90 THEN 'Excellent (90-100)' WHEN score>=70 THEN 'Good (70-89)'
    WHEN score>=50 THEN 'Fair (50-69)' ELSE 'Poor (0-49)' END k, COUNT(*) c FROM leads
    WHERE deleted_at IS NULL AND merged_into IS NULL GROUP BY k`).all();
  return { total, uniqueLeads, duplicateGroups: groups.length, duplicateRecords: dupRecords,
    extraCopies: dupRecords - groups.length, merged, deleted, invalidEmail, invalidPhone,
    qualityScore: avgScore, campaignReady, byStatus: by('status'), bySource: by('source'),
    byCity: by('city').slice(0, 8), monthly, quality };
}

// ---------- CSV / import / export ----------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', inQ = false;
  const s = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',' || ch === ';') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}
const HEADER_ALIASES = { name:'name', nama:'name', 'full name':'name', email:'email', 'e-mail':'email', surel:'email',
  phone:'phone', telepon:'phone', telp:'phone', hp:'phone', whatsapp:'phone', company:'company', perusahaan:'company',
  city:'city', kota:'city', source:'source', sumber:'source', status:'status', date:'created_date', tanggal:'created_date' };
function rowsToObjects(rows) {
  if (!rows.length) return [];
  const headers = rows[0].map(h => HEADER_ALIASES[String(h).trim().toLowerCase()] || String(h).trim().toLowerCase());
  return rows.slice(1).map((r, i) => { const o = { _line: i + 2 }; headers.forEach((h, j) => { o[h] = r[j] !== undefined ? String(r[j]).trim() : ''; }); return o; });
}
function importLeads(objects, email) {
  const existingEmail = new Set(db.prepare('SELECT email_norm FROM leads WHERE email_valid=1 AND deleted_at IS NULL AND merged_into IS NULL').all().map(r => r.email_norm));
  const existingPhone = new Set(db.prepare('SELECT phone_norm FROM leads WHERE phone_valid=1 AND deleted_at IS NULL AND merged_into IS NULL').all().map(r => r.phone_norm));
  let inserted = 0, failed = 0, duplicates = 0;
  const problems = [];
  db.exec('BEGIN');
  try {
    for (const o of objects) {
      const lead = buildLead({ name: o.name, email: o.email, phone: o.phone, company: o.company, city: o.city,
        source: o.source, status: o.status, created_date: /^\d{4}-\d{2}-\d{2}$/.test(o.created_date || '') ? o.created_date : '2026-12-20' });
      if (!lead.name || lead.name.length < 3) { failed++; problems.push({ line: o._line, result: 'Failed', reason: 'Missing or too-short name', name: o.name || '', email: o.email || '', phone: o.phone || '' }); continue; }
      if (!lead.email_valid && !lead.phone_valid) { failed++; problems.push({ line: o._line, result: 'Failed', reason: 'No valid email or phone', name: o.name, email: o.email || '', phone: o.phone || '' }); continue; }
      if ((lead.email_valid && existingEmail.has(lead.email_norm)) || (lead.phone_valid && existingPhone.has(lead.phone_norm))) {
        duplicates++; problems.push({ line: o._line, result: 'Duplicate', reason: 'Email or phone already exists', name: o.name, email: o.email || '', phone: o.phone || '' }); continue;
      }
      insertLead(lead, 'import');
      if (lead.email_valid) existingEmail.add(lead.email_norm);
      if (lead.phone_valid) existingPhone.add(lead.phone_norm);
      inserted++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  const report = { received: objects.length, inserted, failed, duplicates, problems };
  audit(email, 'import', `Import ${report.received} rows = ${inserted} inserted + ${failed} failed + ${duplicates} duplicates`);
  return report;
}
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function exportRows(segment) {
  let sql = 'SELECT * FROM leads WHERE deleted_at IS NULL AND merged_into IS NULL';
  if (segment === 'campaign') sql += ` AND email_valid=1 AND status IN ('New','Contacted','Qualified')`;
  if (segment === 'invalid') sql += ' AND (email_valid=0 OR phone_valid=0)';
  sql += ' ORDER BY score DESC, id ASC LIMIT 20000';
  return db.prepare(sql).all();
}
const EXPORT_HEADERS = ['ID','Name','Email','Email Valid','Phone','Phone Valid','Company','City','Source','Status','Completeness Score','Created Date'];
const exportRow = l => [l.id, l.name, l.email_norm, l.email_valid ? 'Yes' : 'No', l.phone_norm, l.phone_valid ? 'Yes' : 'No',
  l.company, l.city, l.source, l.status, l.score, l.created_date];

// ---------- HTTP ----------
const sessions = new Map();
function readBody(req) { return new Promise((resolve, reject) => { const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > 12 * 1024 * 1024) { reject(new Error('Body too large')); req.destroy(); } chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); }); }
function authUser(req) {
  const token = ((req.headers.cookie || '').match(/ln_session=([a-f0-9]+)/) || [])[1];
  return token ? sessions.get(token) : null;
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (p === '/' || p === '/app.js' || p === '/style.css') {
      const file = p === '/' ? 'index.html' : p.slice(1);
      const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, '..', 'public', file)));
    }
    if (!p.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    const body = ['POST', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : Buffer.alloc(0);
    const data = body.length ? JSON.parse(body.toString('utf8')) : {};

    if (p === '/api/login' && req.method === 'POST') {
      const u = db.prepare('SELECT * FROM users WHERE email=? AND pass=?').get(String(data.email || '').toLowerCase(), hash(String(data.password || '')));
      if (!u) return json(res, 401, { error: 'Invalid email or password' });
      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, { email: u.email, name: u.name, role: u.role });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `ln_session=${token}; HttpOnly; Path=/; SameSite=Lax` });
      return res.end(JSON.stringify({ email: u.email, name: u.name, role: u.role }));
    }
    const user = authUser(req);
    if (!user) return json(res, 401, { error: 'Please sign in' });
    if (p === '/api/logout' && req.method === 'POST') {
      const token = ((req.headers.cookie || '').match(/ln_session=([a-f0-9]+)/) || [])[1];
      sessions.delete(token); return json(res, 200, { ok: true });
    }
    if (p === '/api/me') return json(res, 200, user);
    if (p === '/api/dashboard') return json(res, 200, dashboard());

    if (p === '/api/leads' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
      const pageSize = Math.min(100, Math.max(5, parseInt(url.searchParams.get('pageSize') || '20', 10)));
      const where = ['deleted_at IS NULL', 'merged_into IS NULL'], args = [];
      if (q) { where.push('(name LIKE ? OR email_norm LIKE ? OR phone_norm LIKE ? OR company LIKE ?)'); const like = '%' + q + '%'; args.push(like, like, like, like); }
      for (const f of ['status', 'source', 'city']) { const v = url.searchParams.get(f); if (v) { where.push(f + '=?'); args.push(v); } }
      const quality = url.searchParams.get('quality');
      if (quality === 'invalid-email') where.push('email_valid=0');
      if (quality === 'invalid-phone') where.push('phone_valid=0');
      if (quality === 'campaign') where.push(`email_valid=1 AND status IN ('New','Contacted','Qualified')`);
      if (quality === 'poor') where.push('score<50');
      const w = where.join(' AND ');
      const total = db.prepare(`SELECT COUNT(*) c FROM leads WHERE ${w}`).get(...args).c;
      const rows = db.prepare(`SELECT * FROM leads WHERE ${w} ORDER BY created_date DESC, id DESC LIMIT ? OFFSET ?`)
        .all(...args, pageSize, (page - 1) * pageSize);
      return json(res, 200, { total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), rows });
    }
    const leadMatch = p.match(/^\/api\/leads\/(\d+)$/);
    if (leadMatch && req.method === 'GET') {
      const lead = db.prepare('SELECT * FROM leads WHERE id=?').get(+leadMatch[1]);
      return lead ? json(res, 200, lead) : json(res, 404, { error: 'Lead not found' });
    }
    if (leadMatch && req.method === 'PATCH') {
      const lead = db.prepare('SELECT * FROM leads WHERE id=? AND deleted_at IS NULL AND merged_into IS NULL').get(+leadMatch[1]);
      if (!lead) return json(res, 404, { error: 'Lead not found' });
      const status = normStatus(data.status);
      if (!STATUSES.includes(data.status) && !STATUS_ALIASES[String(data.status || '').toLowerCase()]) return json(res, 400, { error: 'Unknown status' });
      db.prepare('UPDATE leads SET status=? WHERE id=?').run(status, lead.id);
      audit(user.email, 'lead-status', `Lead #${lead.id} ${lead.name}: ${lead.status} -> ${status}`);
      return json(res, 200, { ok: true, status });
    }
    if (leadMatch && req.method === 'DELETE') {
      const lead = db.prepare('SELECT * FROM leads WHERE id=? AND deleted_at IS NULL').get(+leadMatch[1]);
      if (!lead) return json(res, 404, { error: 'Lead not found' });
      db.prepare('UPDATE leads SET deleted_at=? WHERE id=?').run(now(), lead.id);
      audit(user.email, 'lead-delete', `Soft-deleted lead #${lead.id} ${lead.name}`);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/duplicates' && req.method === 'GET') {
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
      const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get('pageSize') || '10', 10)));
      const { groups } = duplicateGroups();
      return json(res, 200, { totalGroups: groups.length,
        totalRecords: groups.reduce((s, g) => s + g.members.length, 0),
        page, pageSize, pages: Math.max(1, Math.ceil(groups.length / pageSize)),
        groups: groups.slice((page - 1) * pageSize, page * pageSize) });
    }
    if (p === '/api/duplicates/merge' && req.method === 'POST') {
      if (user.role !== 'admin') return json(res, 403, { error: 'Only admin can merge duplicates' });
      const primaryId = +data.primaryId, memberIds = (data.memberIds || []).map(Number).filter(id => id && id !== primaryId);
      const primary = db.prepare('SELECT * FROM leads WHERE id=? AND deleted_at IS NULL AND merged_into IS NULL').get(primaryId);
      if (!primary || !memberIds.length) return json(res, 400, { error: 'Choose a primary record and at least one duplicate' });
      const members = memberIds.map(id => db.prepare('SELECT * FROM leads WHERE id=? AND deleted_at IS NULL AND merged_into IS NULL').get(id)).filter(Boolean);
      if (members.length !== memberIds.length) return json(res, 400, { error: 'Some records are no longer available' });
      // fill blanks on the primary from the most complete duplicates
      const fill = { ...primary };
      for (const m of members.sort((a, b) => b.score - a.score)) {
        if (!fill.email_valid && m.email_valid) { fill.email_raw = m.email_raw; fill.email_norm = m.email_norm; fill.email_valid = 1; }
        if (!fill.phone_valid && m.phone_valid) { fill.phone_raw = m.phone_raw; fill.phone_norm = m.phone_norm; fill.phone_valid = 1; }
        if (!fill.company && m.company) fill.company = m.company;
        if (!fill.city && m.city) { fill.city = m.city; fill.city_raw = m.city_raw; }
      }
      fill.score = completeness(fill);
      db.exec('BEGIN');
      try {
        db.prepare(`UPDATE leads SET email_raw=?,email_norm=?,email_valid=?,phone_raw=?,phone_norm=?,phone_valid=?,
          company=?,city_raw=?,city=?,score=? WHERE id=?`).run(fill.email_raw, fill.email_norm, fill.email_valid,
          fill.phone_raw, fill.phone_norm, fill.phone_valid, fill.company, fill.city_raw, fill.city, fill.score, primaryId);
        for (const m of members) db.prepare('UPDATE leads SET merged_into=? WHERE id=?').run(primaryId, m.id);
        const info = db.prepare('INSERT INTO merges(primary_id,merged_ids,reason,user_email,created_at,snapshot) VALUES(?,?,?,?,?,?)')
          .run(primaryId, JSON.stringify(memberIds), String(data.reason || 'Manual merge'), user.email, now(), JSON.stringify(primary));
        db.exec('COMMIT');
        audit(user.email, 'merge', `Merged ${memberIds.length} duplicate(s) into lead #${primaryId} ${primary.name}`);
        return json(res, 200, { ok: true, mergeId: Number(info.lastInsertRowid), primary: db.prepare('SELECT * FROM leads WHERE id=?').get(primaryId) });
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    if (p === '/api/merges' && req.method === 'GET') {
      const rows = db.prepare(`SELECT m.*, l.name primary_name FROM merges m LEFT JOIN leads l ON l.id=m.primary_id ORDER BY m.id DESC LIMIT 100`).all();
      return json(res, 200, { rows });
    }
    const undoMatch = p.match(/^\/api\/merges\/(\d+)\/undo$/);
    if (undoMatch && req.method === 'POST') {
      if (user.role !== 'admin') return json(res, 403, { error: 'Only admin can undo a merge' });
      const merge = db.prepare('SELECT * FROM merges WHERE id=? AND undone_at IS NULL').get(+undoMatch[1]);
      if (!merge) return json(res, 404, { error: 'Merge not found or already undone' });
      const snap = JSON.parse(merge.snapshot);
      db.exec('BEGIN');
      try {
        for (const id of JSON.parse(merge.merged_ids)) db.prepare('UPDATE leads SET merged_into=NULL WHERE id=?').run(id);
        db.prepare(`UPDATE leads SET email_raw=?,email_norm=?,email_valid=?,phone_raw=?,phone_norm=?,phone_valid=?,
          company=?,city_raw=?,city=?,score=? WHERE id=?`).run(snap.email_raw, snap.email_norm, snap.email_valid,
          snap.phone_raw, snap.phone_norm, snap.phone_valid, snap.company, snap.city_raw, snap.city, snap.score, merge.primary_id);
        db.prepare('UPDATE merges SET undone_at=? WHERE id=?').run(now(), merge.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      audit(user.email, 'merge-undo', `Undid merge #${merge.id} (primary lead #${merge.primary_id})`);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/import' && req.method === 'POST') {
      let objects;
      if (data.xlsxBase64) objects = rowsToObjects(readXlsx(Buffer.from(data.xlsxBase64, 'base64')));
      else if (typeof data.csv === 'string') objects = rowsToObjects(parseCsv(data.csv));
      else return json(res, 400, { error: 'Send csv text or xlsxBase64' });
      if (!objects.length) return json(res, 400, { error: 'No data rows found. Check the header row.' });
      return json(res, 200, importLeads(objects, user.email));
    }
    if (p === '/api/cleaning/normalize' && req.method === 'POST') {
      const rows = activeLeads();
      let changed = 0;
      db.exec('BEGIN');
      try {
        const upd = db.prepare('UPDATE leads SET email_norm=?,email_valid=?,phone_norm=?,phone_valid=?,city=?,status=?,source=?,score=? WHERE id=?');
        for (const l of rows) {
          const rebuilt = buildLead({ name: l.name, email: l.email_raw, phone: l.phone_raw, company: l.company,
            city: l.city_raw || l.city, source: l.source, status: l.status, created_date: l.created_date });
          if (rebuilt.email_norm !== l.email_norm || rebuilt.phone_norm !== l.phone_norm || rebuilt.city !== l.city ||
              rebuilt.status !== l.status || rebuilt.source !== l.source || rebuilt.score !== l.score) changed++;
          upd.run(rebuilt.email_norm, rebuilt.email_valid, rebuilt.phone_norm, rebuilt.phone_valid,
            rebuilt.city, rebuilt.status, rebuilt.source, rebuilt.score, l.id);
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      audit(user.email, 'bulk-normalize', `Bulk normalization checked ${rows.length} leads, ${changed} changed`);
      return json(res, 200, { checked: rows.length, changed });
    }
    if (p === '/api/export' && req.method === 'GET') {
      const format = url.searchParams.get('format') || 'csv';
      const segment = url.searchParams.get('segment') || 'all';
      const rows = exportRows(segment);
      audit(user.email, 'export', `Exported ${rows.length} leads (${segment}, ${format})`);
      if (format === 'xlsx') {
        const buf = writeXlsx([EXPORT_HEADERS, ...rows.map(exportRow)], 'Leads');
        res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="lead-nest-${segment}-leads.xlsx"` });
        return res.end(buf);
      }
      const csv = [EXPORT_HEADERS, ...rows.map(exportRow)].map(r => r.map(csvCell).join(',')).join('\n');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="lead-nest-${segment}-leads.csv"` });
      return res.end(csv);
    }
    if (p === '/api/audit') {
      return json(res, 200, { rows: db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all() });
    }
    if (p === '/api/reset' && req.method === 'POST') {
      if (user.role !== 'admin') return json(res, 403, { error: 'Only admin can reset the demo workspace' });
      seed();
      audit(user.email, 'reset', 'Demo workspace reset to the fictional seed');
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    return json(res, 500, { error: 'Server error: ' + e.message });
  }
});

if (!db.prepare('SELECT COUNT(*) c FROM users').get().c) seed();
if (require.main === module) server.listen(PORT, () => console.log(`Lead Nest running at http://localhost:${PORT}`));
module.exports = { server, db, seed, dashboard, duplicateGroups, normEmail, normPhone, normCity, completeness };
