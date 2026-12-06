/**
 * Export the whole cloud (Atlas) database to one file, to be imported on a server that
 * cannot reach Atlas. Read-only on the source. Never prints the URI or credentials.
 *
 * Usage (from the project root):
 *   npm run db:export-cloud
 *   npm run db:export-cloud -- --uri "mongodb+srv://..." --db prpo_sv --out mongo-export
 *
 * Source URI: --uri, else CLOUD_MONGODB_URI, else MONGODB_URI (environment or .env.local).
 */
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { loadEnvLocal } from '../../lib/loadEnvLocal.js';
import {
  formatMongoConnectionError,
  normalizeMongoUri,
  summarizeMongoUri,
} from '../../lib/mongodbUri.js';
import {
  DEFAULT_EXPORT_DIR,
  RECORD_KIND,
  TRANSFER_FORMAT,
  TRANSFER_FORMAT_VERSION,
  buildExportFileName,
  checkTransferFile,
  databaseNameFromUri,
  isConnectionError,
  isSystemCollection,
  parseCliArgs,
  writeTransferFile,
} from '../../lib/mongoTransfer.js';

const { MongoClient } = mongoose.mongo;

function resolveSourceUri(args) {
  const candidates = [
    [args.uri, '--uri'],
    [process.env.CLOUD_MONGODB_URI, 'CLOUD_MONGODB_URI'],
    [process.env.MONGODB_URI, 'MONGODB_URI'],
  ];
  for (const [value, label] of candidates) {
    if (typeof value === 'string' && value.trim()) {
      return { uri: normalizeMongoUri(value), source: label };
    }
  }
  return null;
}

async function readServerVersion(db) {
  try {
    const info = await db.admin().command({ buildInfo: 1 });
    return info.version || null;
  } catch {
    return null;
  }
}

async function listOtherDatabases(client, dbName) {
  try {
    const { databases } = await client.db().admin().listDatabases({ nameOnly: true });
    return databases
      .map((d) => d.name)
      .filter((name) => !['admin', 'local', 'config', dbName].includes(name));
  } catch {
    return null;
  }
}

async function describeCollections(db) {
  const infos = await db.listCollections({}, { nameOnly: false }).toArray();
  const collections = [];
  for (const info of infos.sort((a, b) => a.name.localeCompare(b.name))) {
    if (isSystemCollection(info.name)) continue;
    const isView = info.type === 'view';
    const entry = {
      name: info.name,
      type: info.type || 'collection',
      options: info.options || {},
      indexes: isView ? [] : await db.collection(info.name).listIndexes().toArray(),
      sourceCount: isView ? 0 : await db.collection(info.name).countDocuments({}),
    };
    collections.push(entry);
  }
  return collections;
}

async function* exportRecords(db, dbName, collections, serverVersion, hosts, exportedCounts) {
  yield {
    kind: RECORD_KIND.HEADER,
    format: TRANSFER_FORMAT,
    version: TRANSFER_FORMAT_VERSION,
    database: dbName,
    exportedAt: new Date(),
    source: { hosts, serverVersion },
    collections: collections.map(({ name, type, options, indexes }) => ({
      name,
      type,
      options,
      indexes,
    })),
  };

  for (const collection of collections) {
    exportedCounts[collection.name] = 0;
    if (collection.type === 'view') continue;
    process.stdout.write(`  ${collection.name} … `);
    const cursor = db.collection(collection.name).find({}).hint({ $natural: 1 });
    for await (const doc of cursor) {
      exportedCounts[collection.name] += 1;
      yield { kind: RECORD_KIND.DOC, c: collection.name, d: doc };
    }
    process.stdout.write(`${exportedCounts[collection.name]} docs\n`);
  }

  yield {
    kind: RECORD_KIND.FOOTER,
    counts: exportedCounts,
    totalDocuments: Object.values(exportedCounts).reduce((sum, n) => sum + n, 0),
    finishedAt: new Date(),
  };
}

function printTable(rows) {
  const width = Math.max(10, ...rows.map((r) => r.name.length));
  console.log(`  ${'collection'.padEnd(width)}  ${'cloud'.padStart(8)}  ${'in file'.padStart(8)}`);
  for (const row of rows) {
    const flag = row.cloud === row.file ? '' : '  <- changed during export';
    console.log(
      `  ${row.name.padEnd(width)}  ${String(row.cloud).padStart(8)}  ${String(row.file).padStart(8)}${flag}`,
    );
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const env = loadEnvLocal();
  console.log(`Env file: ${env.loaded ? env.path : '(none — using process environment only)'}`);

  const source = resolveSourceUri(args);
  if (!source) {
    console.error(
      'No cloud MongoDB URI found.\n' +
        'Set CLOUD_MONGODB_URI (or MONGODB_URI) in .env.local, or pass --uri "mongodb+srv://...".',
    );
    process.exitCode = 1;
    return;
  }

  const summary = summarizeMongoUri(source.uri);
  if (!summary.ok) {
    console.error(`Invalid ${source.source}: ${summary.message}`);
    process.exitCode = 1;
    return;
  }

  const client = new MongoClient(source.uri, {
    serverSelectionTimeoutMS: 30000,
    connectTimeoutMS: 30000,
  });

  try {
    console.log(`Source: ${summary.hosts} (from ${source.source})`);
    console.log('Connecting…');
    await client.connect();

    const dbName = args.db || databaseNameFromUri(source.uri) || client.db().databaseName;
    const db = client.db(dbName);
    const serverVersion = await readServerVersion(db);
    console.log(
      `Connected — database "${dbName}"${serverVersion ? `, MongoDB ${serverVersion}` : ''}`,
    );

    const otherDatabases = await listOtherDatabases(client, dbName);
    if (otherDatabases?.length) {
      console.log(
        `Note: the cluster also has other databases (not exported): ${otherDatabases.join(', ')}`,
      );
    }

    const collections = await describeCollections(db);
    if (!collections.length) {
      console.error(`Database "${dbName}" has no collections — nothing to export.`);
      process.exitCode = 1;
      return;
    }

    const outDir = path.resolve(process.cwd(), args.out || DEFAULT_EXPORT_DIR);
    fs.mkdirSync(outDir, { recursive: true });
    const filePath = path.join(outDir, buildExportFileName(dbName));

    console.log(`Exporting ${collections.length} collections…`);
    const started = Date.now();
    const exportedCounts = {};
    await writeTransferFile(
      filePath,
      exportRecords(db, dbName, collections, serverVersion, summary.hosts, exportedCounts),
    );
    const seconds = ((Date.now() - started) / 1000).toFixed(1);

    console.log('Verifying file…');
    const check = await checkTransferFile(filePath);
    if (!check.ok) {
      console.error('Export file failed verification:');
      for (const error of check.errors) console.error(`  - ${error}`);
      process.exitCode = 1;
      return;
    }

    printTable(
      collections.map((c) => ({ name: c.name, cloud: c.sourceCount, file: check.counts[c.name] })),
    );
    const total = Object.values(check.counts).reduce((sum, n) => sum + n, 0);
    const sizeMb = (fs.statSync(filePath).size / 1024 / 1024).toFixed(2);
    console.log(`\nDone in ${seconds}s — ${total} documents, ${sizeMb} MB`);
    console.log(`File: ${filePath}`);
    console.log(
      'Copy this file into the mongo-export folder on the server, then run mongo-import-local.bat.',
    );
  } catch (err) {
    console.error(
      isConnectionError(err) ? formatMongoConnectionError(err) : `Export failed: ${err.message}`,
    );
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}

main();
