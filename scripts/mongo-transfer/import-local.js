/**
 * Import a file made by export-cloud.js into a local MongoDB (no internet needed).
 * Recreates every collection with the same names, options, indexes, _ids and document order.
 *
 * Usage (from the project root, or double-click mongo-import-local.bat on Windows):
 *   node scripts/mongo-transfer/import-local.js
 *   node scripts/mongo-transfer/import-local.js --file mongo-export/x.ndjson.gz \
 *        --uri mongodb://127.0.0.1:27017/prpo_sv --drop
 *
 * File:   --file, else the newest *.ndjson.gz in ./mongo-export
 * Target: --uri, else LOCAL_MONGODB_URI, else MONGODB_URI (.env.local) when it is not a cloud
 *         URI, else mongodb://127.0.0.1:27017. Cloud URIs are always refused.
 * --drop: replace collections that already hold data without asking.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import mongoose from 'mongoose';
import { loadEnvLocal } from '../../lib/loadEnvLocal.js';
import { formatMongoConnectionError, summarizeMongoUri } from '../../lib/mongodbUri.js';
import {
  DEFAULT_EXPORT_DIR,
  RECORD_KIND,
  TRANSFER_FILE_SUFFIX,
  checkTransferFile,
  isConnectionError,
  isSystemCollection,
  parseCliArgs,
  readTransferRecords,
  resolveImportTarget,
  sanitizeIndexSpec,
} from '../../lib/mongoTransfer.js';

const { MongoClient } = mongoose.mongo;
const INSERT_BATCH_SIZE = 1000;

function findLatestExportFile(dir) {
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(TRANSFER_FILE_SUFFIX))
    .map((name) => path.join(dir, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] || null;
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return answer.trim().toUpperCase() === 'YES';
  } finally {
    rl.close();
  }
}

/** Returns false when the user declines replacing existing data. */
async function prepareTarget(db, dbName, collections, forceDrop) {
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existing.map((c) => c.name).filter((n) => !isSystemCollection(n)));
  const conflicts = collections.filter((c) => existingNames.has(c.name));

  const withData = [];
  for (const collection of conflicts) {
    if (collection.type === 'view') continue;
    const count = await db.collection(collection.name).countDocuments({});
    if (count > 0) withData.push({ name: collection.name, count });
  }

  if (withData.length && !forceDrop) {
    console.log(`\nDatabase "${dbName}" already has data in these collections:`);
    for (const { name, count } of withData) console.log(`  - ${name}: ${count} documents`);
    const approved = await confirm(
      'Type YES to DELETE them and replace with the data from the file (anything else cancels): ',
    );
    if (!approved) {
      console.log(
        process.stdin.isTTY
          ? 'Cancelled — nothing was changed.'
          : 'Not replacing existing data without confirmation. Re-run with --drop to replace it.',
      );
      return false;
    }
  }

  for (const collection of conflicts) {
    await db.dropCollection(collection.name);
  }

  const fileNames = new Set(collections.map((c) => c.name));
  const extras = [...existingNames].filter((name) => !fileNames.has(name));
  if (extras.length) {
    console.log(`Note: left untouched (not in the file): ${extras.join(', ')}`);
  }
  return true;
}

async function insertDocuments(db, filePath) {
  const inserted = {};
  let current = null;
  let batch = [];

  async function flush() {
    if (!batch.length) return;
    await db.collection(current).insertMany(batch, {
      ordered: true,
      bypassDocumentValidation: true,
    });
    inserted[current] += batch.length;
    batch = [];
  }

  for await (const record of readTransferRecords(filePath)) {
    if (record.kind !== RECORD_KIND.DOC) continue;
    if (record.c !== current) {
      await flush();
      if (current) process.stdout.write(`${inserted[current]} docs\n`);
      current = record.c;
      inserted[current] = 0;
      process.stdout.write(`  ${current} … `);
    }
    batch.push(record.d);
    if (batch.length >= INSERT_BATCH_SIZE) await flush();
  }
  await flush();
  if (current) process.stdout.write(`${inserted[current]} docs\n`);
  return inserted;
}

async function createIndexes(db, collections) {
  for (const collection of collections) {
    const specs = collection.indexes.map(sanitizeIndexSpec).filter(Boolean);
    if (!specs.length) continue;
    await db.command({ createIndexes: collection.name, indexes: specs });
  }
}

async function verify(db, collections, expectedCounts) {
  const rows = [];
  for (const collection of collections) {
    const expected = Number(expectedCounts[collection.name] ?? 0);
    const actual = await db.collection(collection.name).countDocuments({});
    const indexNames = new Set((await db.collection(collection.name).indexes()).map((i) => i.name));
    const missingIndexes = collection.indexes.map((i) => i.name).filter((n) => !indexNames.has(n));
    rows.push({ name: collection.name, expected, actual, missingIndexes });
  }

  const width = Math.max(10, ...rows.map((r) => r.name.length));
  console.log(
    `  ${'collection'.padEnd(width)}  ${'file'.padStart(8)}  ${'local'.padStart(8)}  indexes`,
  );
  for (const row of rows) {
    const indexes = row.missingIndexes.length ? `MISSING: ${row.missingIndexes.join(', ')}` : 'ok';
    const flag = row.expected === row.actual ? '' : '  <- MISMATCH';
    console.log(
      `  ${row.name.padEnd(width)}  ${String(row.expected).padStart(8)}  ${String(row.actual).padStart(8)}  ${indexes}${flag}`,
    );
  }
  return rows.every((r) => r.expected === r.actual && !r.missingIndexes.length);
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), { booleans: ['drop'] });
  const env = loadEnvLocal();
  console.log(`Env file: ${env.loaded ? env.path : '(none)'}`);

  const exportDir = path.resolve(process.cwd(), DEFAULT_EXPORT_DIR);
  const filePath = args.file
    ? path.resolve(process.cwd(), args.file)
    : findLatestExportFile(exportDir);
  if (!filePath || !fs.existsSync(filePath)) {
    console.error(
      args.file
        ? `File not found: ${filePath}`
        : `No *${TRANSFER_FILE_SUFFIX} file found in ${exportDir}\nCopy the exported file there and run again.`,
    );
    process.exitCode = 1;
    return;
  }

  console.log(`File: ${filePath} (${(fs.statSync(filePath).size / 1024 / 1024).toFixed(2)} MB)`);
  console.log('Checking file…');
  const check = await checkTransferFile(filePath);
  if (!check.ok) {
    console.error('The file is not usable — nothing was changed:');
    for (const error of check.errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  const { header, footer } = check;
  const total = Number(footer.totalDocuments);
  console.log(
    `File OK — database "${header.database}", exported ${new Date(header.exportedAt).toISOString()}, ` +
      `${header.collections.length} collections, ${total} documents`,
  );

  const target = resolveImportTarget({
    cliUri: args.uri,
    envLocalUri: process.env.LOCAL_MONGODB_URI,
    envUri: process.env.MONGODB_URI,
    cliDb: args.db,
    dumpDb: header.database,
  });
  if (target.skippedCloudUris.includes('--uri')) {
    console.error('Refusing to import into a cloud (Atlas) URI. Use a local mongodb:// address.');
    process.exitCode = 1;
    return;
  }
  const cloudEnvWarning = target.skippedCloudUris.includes('MONGODB_URI (.env.local)');

  const summary = summarizeMongoUri(target.uri);
  console.log(`Target: ${summary.hosts} — database "${target.dbName}" (from ${target.source})`);

  const client = new MongoClient(target.uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db(target.dbName);

    const collections = header.collections.filter((c) => c.type !== 'view');
    const views = header.collections.filter((c) => c.type === 'view');

    const proceed = await prepareTarget(db, target.dbName, header.collections, Boolean(args.drop));
    if (!proceed) {
      process.exitCode = 1;
      return;
    }

    console.log('Creating collections…');
    for (const collection of collections) {
      await db.createCollection(collection.name, collection.options);
    }

    console.log('Inserting documents…');
    const started = Date.now();
    await insertDocuments(db, filePath);

    console.log('Creating indexes…');
    await createIndexes(db, collections);
    for (const view of views) {
      await db.createCollection(view.name, view.options);
    }

    console.log('Verifying…');
    const ok = await verify(db, collections, footer.counts);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (!ok) {
      console.error('\nImport finished with differences — see the table above.');
      process.exitCode = 1;
      return;
    }

    console.log(`\nImport complete in ${seconds}s — ${total} documents into "${target.dbName}".`);
    if (cloudEnvWarning || target.source === 'default') {
      console.log(
        '\nIMPORTANT: point the app at this local database. In .env.local set:\n' +
          `  MONGODB_URI=mongodb://127.0.0.1:27017/${target.dbName}\n` +
          'then restart the app (pm2 restart procurement-portal).',
      );
    }
  } catch (err) {
    if (isConnectionError(err)) {
      console.error(formatMongoConnectionError(err));
      console.error(
        `Make sure MongoDB is installed and running on ${summary.hosts} ` +
          '(Windows: services.msc -> "MongoDB Server" -> Start).',
      );
    } else {
      console.error(`Import failed: ${err.message}`);
    }
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}

main();
