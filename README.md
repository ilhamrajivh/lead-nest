# Lead Nest — CRM Lead Cleaning & Deduplication

Every lead, in its nest. Lead Nest takes the messy lead lists that pile up in a CRM —
the same person entered three times, `+62` phones next to `08…` phones, city aliases like
`jkt` and `jogja`, broken emails — and turns them into one clean, trustworthy list.

It is a self-contained demo workspace: Node.js + SQLite, zero npm dependencies, and a
deterministic fictional seed of **12,000 CRM leads** so every number can be verified.

## What it proves

- **Deduplication with reasons** — 1,412 duplicate groups covering 2,923 records are
  detected by normalized email (98% confidence), normalized phone (95%), or the same
  name and company (82%). Pick the record to keep, merge, and undo from history.
- **Reconciling numbers** — 12,000 active leads = 10,489 unique people + 1,511 extra
  copies. Pipeline, source, and city counts all sum back to the same total.
- **Import that accounts for every row** — messy CSV/Excel in, and the report always
  reconciles: received = inserted + failed + duplicates, with line numbers and reasons.
- **Cleaning, not just storing** — emails lowercased, `+62` phones normalized to `08…`,
  city aliases (`jkt`, `sby`, `jogja`) mapped, statuses and sources standardized,
  invalid contacts flagged (936 invalid emails, 874 invalid phones in the seed).
- **Campaign-ready segment** — 5,435 leads with a valid email in an early pipeline
  stage, exportable as formula-injection-safe CSV or Excel.

## Screenshots

| Dashboard | Leads |
|---|---|
| ![Dashboard](docs/screenshots/dashboard-desktop.png) | ![Leads](docs/screenshots/leads-desktop.png) |
| **Duplicates** | **Import & Export** |
| ![Duplicates](docs/screenshots/duplicates-desktop.png) | ![Import and export](docs/screenshots/import-desktop.png) |

Mobile views: [dashboard](docs/screenshots/dashboard-mobile.png) ·
[leads](docs/screenshots/leads-mobile.png) ·
[duplicates](docs/screenshots/duplicates-mobile.png) ·
[import](docs/screenshots/import-mobile.png)

## Quick start

Requires Node.js 22.5 or newer. No install step.

```bash
npm start
# Lead Nest running at http://localhost:4177
```

Demo accounts (fictional data only):

| Role | Email | Password |
|---|---|---|
| Admin | `admin@demo.example` | `admin123` |
| Operator | `operator@demo.example` | `operator123` |

Admins can merge duplicates, undo merges, and reset the Demo Workspace.
Operators can browse, search, change statuses, import, clean, and export.

## Features

- **Dashboard** — active leads, unique people, data quality score (94.3/100 in the
  seed), duplicate queue, invalid contacts, campaign-ready count, pipeline stages,
  source/city/month breakdowns, completeness distribution. All computed in SQL.
- **Leads** — server-side search, filters (status, source, city, quality), pagination,
  contact cards with completeness scores, detail view with raw vs. cleaned values,
  status editing, soft delete.
- **Duplicates** — union-find grouping over normalized email, phone, and name+company
  keys; confidence and reasons per group; suggested primary record; merge fills blank
  fields from duplicates; full merge history with undo.
- **Import** — CSV and XLSX, English headers plus Indonesian aliases (`nama`,
  `telepon`, `perusahaan`, `kota`, `sumber`), per-row validation, normalization,
  duplicate detection against existing data and within the file, downloadable
  problem rows. Try `samples/messy-lead-import.csv`.
- **Export** — campaign-ready, all-active, or invalid-contact segments as CSV or
  Excel, escaped against spreadsheet formula injection.
- **Bulk normalization, audit log, role-based access, demo reset** — every import,
  merge, export, status change, and reset is logged.

## How deduplication works

1. Each lead is normalized first: email trimmed and lowercased, phone converted from
   `+62…` to `08…`, city aliases mapped, status/source standardized.
2. Records sharing a normalized email, a normalized phone, or the same name and
   company are linked (union-find), so chains merge into one group even when no single
   key connects every copy.
3. The most complete record is suggested as the one to keep. Merging fills its blank
   fields from the duplicates and marks the copies as merged — never hard-deleted —
   so any merge can be undone exactly.

## Tests

```bash
npm test
```

40 integration tests boot the real server on a temporary database and verify sign-in
and roles, seed reconciliation, duplicate detection, merge/undo, import accounting,
normalization, formula-safe export, Excel export, bulk cleaning, audit, reset, and
soft delete.

## Data note

All 12,000 leads are fictional and generated deterministically (10,200 identities,
1,400 deliberate duplicate copies, 400 messy rows). Names, companies, emails, and
phone numbers do not belong to real people. The interface labels this honestly as a
Demo Workspace.

## Tech

- Node.js built-in HTTP server and `node:sqlite` — no npm dependencies
- Vanilla HTML/CSS/JS frontend, responsive from 360px to desktop
- Hand-rolled XLSX reader/writer (`src/xlsx.js`)
- Environment: `PORT` (default 4177), `DB_PATH` (default `data/leadnest.db`)

## License

MIT — see [LICENSE](LICENSE).
