# Procurement Workflow Portal

JavaScript-only Next.js 14 App Router procurement portal. See `cursor-prompt-procurement-portal.merged.md` for the full specification.

## Requirements

- Node.js ≥ 20
- MongoDB
- SAP Business One Service Layer, SAP HANA ODBC, AWS S3, SMTP (for integration phases)

## Setup

```bash
cp .env.local.example .env.local
# Edit .env.local with your values (see MongoDB SRV vs non-SRV formats in the example file)
npm install
npm run db:check   # verify Atlas/local connectivity (no secrets logged)
npm run seed       # fresh database only
npm run dev
```

**Windows Server + MongoDB Atlas:** Use Node.js **20 LTS** (see `.nvmrc`). If `mongodb+srv` fails with `querySrv ECONNREFUSED`, switch to the non-SRV URI from Atlas Connect → Drivers. Whitelist the server's public IP in Atlas Network Access.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests |
| `npm run seed` | Seed roles, approval matrix, email groups, admin user |
| `npm run db:export-cloud` | Export the whole cloud database to `mongo-export/*.ndjson.gz` |
| `npm run db:import-local` | Import the newest export into the local MongoDB (same as `mongo-import-local.bat`) |

## Moving the database from Atlas to an offline server

The server cannot reach MongoDB Atlas, so the data travels as one file.

1. **On a machine that can reach Atlas** (cloud URI in `.env.local` as `MONGODB_URI` or `CLOUD_MONGODB_URI`):
   `npm run db:export-cloud` → writes `mongo-export/<db>-cloud-<timestamp>.ndjson.gz` and verifies it.
2. Copy the project to the server and put the export file in its `mongo-export/` folder
   (the folder is git-ignored — it holds real data, copy it by hand). Run `npm install`.
3. Make sure the MongoDB service is running on the server, then double-click **`mongo-import-local.bat`**.
   It checks the file first, then recreates every collection with the same `_id`s, document order,
   collection options and indexes, and compares the counts at the end.
   - Target: `--uri`, else `LOCAL_MONGODB_URI`, else `MONGODB_URI` when it is not a cloud URI,
     else `mongodb://127.0.0.1:27017`. Cloud URIs are always refused.
   - If the local collections already contain data it asks you to type `YES` before replacing them
     (`mongo-import-local.bat --drop` replaces without asking).
4. Set `MONGODB_URI=mongodb://127.0.0.1:27017/prpo_sv` in the server's `.env.local` (keep the
   database name in the URI) and restart the app: `pm2 restart procurement-portal`.

## Phase 0

Foundations only: project scaffold, Mongoose models, health checks (`GET /api/health`, Admin-only), and database seed.
