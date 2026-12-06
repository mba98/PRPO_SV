/**
 * Shared helpers for moving a whole MongoDB database between servers through a single file.
 *
 * File format (gzip-compressed, one canonical Extended JSON record per line):
 *   1. header  — database name, collection list with options and index definitions
 *   2. doc     — one line per document, grouped by collection, in source natural order
 *   3. footer  — document count per collection (proves the file is complete)
 *
 * Canonical EJSON keeps every BSON type exact (ObjectId, Date, Int32 vs Double, Long, Decimal128).
 * Relative imports only: these helpers run from plain Node scripts outside Next.js.
 */
import fs from 'node:fs';
import { Readable, pipeline as pipelineCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import mongoose from 'mongoose';
import { normalizeMongoUri } from './mongodbUri.js';

const { EJSON } = mongoose.mongo.BSON;

export const TRANSFER_FORMAT = 'prpo-mongo-transfer';
export const TRANSFER_FORMAT_VERSION = 1;
export const TRANSFER_FILE_SUFFIX = '.ndjson.gz';
export const DEFAULT_EXPORT_DIR = 'mongo-export';
export const DEFAULT_LOCAL_MONGO_URI = 'mongodb://127.0.0.1:27017';

export const RECORD_KIND = Object.freeze({
  HEADER: 'header',
  DOC: 'doc',
  FOOTER: 'footer',
});

/** Index options that must not be replayed on the target server. */
const INDEX_FIELDS_TO_DROP = new Set(['v', 'ns', 'background']);

export function encodeRecord(record) {
  return `${EJSON.stringify(record, { relaxed: false })}\n`;
}

export function decodeRecord(line) {
  return EJSON.parse(line, { relaxed: false });
}

/**
 * Write records (async iterable of plain objects) to a gzip file.
 * Writes to `<file>.partial` first and renames on success, so a crash never leaves a
 * file that looks complete.
 */
export async function writeTransferFile(filePath, records) {
  const partialPath = `${filePath}.partial`;
  async function* lines() {
    for await (const record of records) yield encodeRecord(record);
  }
  try {
    await pipeline(
      Readable.from(lines()),
      zlib.createGzip({ level: 9 }),
      fs.createWriteStream(partialPath),
    );
    fs.renameSync(partialPath, filePath);
  } catch (err) {
    fs.rmSync(partialPath, { force: true });
    throw err;
  }
}

/** Stream decoded records from a transfer file. Throws on corrupt gzip or JSON. */
export async function* readTransferRecords(filePath) {
  const source = pipelineCallback(fs.createReadStream(filePath), zlib.createGunzip(), () => {});
  source.setEncoding('utf8');
  let buffered = '';
  let lineNumber = 0;

  function decodeLine(line) {
    lineNumber += 1;
    try {
      return decodeRecord(line);
    } catch (err) {
      throw new Error(`Line ${lineNumber} is not valid JSON: ${err.message}`);
    }
  }

  for await (const chunk of source) {
    buffered += chunk;
    let newline = buffered.indexOf('\n');
    while (newline !== -1) {
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      if (line.trim()) yield decodeLine(line);
      newline = buffered.indexOf('\n');
    }
  }
  if (buffered.trim()) yield decodeLine(buffered);
}

/** Atlas / any SRV URI counts as cloud. */
export function isCloudMongoUri(uri) {
  if (!uri) return false;
  const normalized = normalizeMongoUri(String(uri)).toLowerCase();
  return normalized.startsWith('mongodb+srv://') || normalized.includes('.mongodb.net');
}

/** Database name from the URI path, or null when the URI has none. */
export function databaseNameFromUri(uri) {
  if (!uri) return null;
  const normalized = normalizeMongoUri(String(uri));
  const withoutScheme = normalized.replace(/^mongodb(\+srv)?:\/\//i, '');
  const afterCredentials = withoutScheme.slice(withoutScheme.lastIndexOf('@') + 1);
  const slash = afterCredentials.indexOf('/');
  if (slash === -1) return null;
  const name = afterCredentials.slice(slash + 1).split('?')[0];
  return name ? decodeURIComponent(name) : null;
}

/** Driver errors caused by reaching / authenticating to the server (not by the data). */
export function isConnectionError(err) {
  return (
    /MongoServerSelection|MongoNetwork|MongoAuth|MongoTopologyClosed/.test(err?.name || '') ||
    err?.code === 18
  );
}

export function isSystemCollection(name) {
  return String(name).startsWith('system.');
}

/** Index definition ready for the createIndexes command; null for the built-in _id index. */
export function sanitizeIndexSpec(index) {
  if (!index || index.name === '_id_') return null;
  const spec = {};
  for (const [field, value] of Object.entries(index)) {
    if (!INDEX_FIELDS_TO_DROP.has(field)) spec[field] = value;
  }
  return spec;
}

/**
 * Pick the import target. Never falls back to a cloud URI: the server has no route to Atlas,
 * and importing into the cloud by mistake would overwrite production data.
 */
export function resolveImportTarget({ cliUri, envLocalUri, envUri, cliDb, dumpDb }) {
  let uri = null;
  let source = null;
  const skippedCloudUris = [];

  for (const [candidate, label] of [
    [cliUri, '--uri'],
    [envLocalUri, 'LOCAL_MONGODB_URI'],
    [envUri, 'MONGODB_URI (.env.local)'],
  ]) {
    if (!candidate) continue;
    if (isCloudMongoUri(candidate)) {
      skippedCloudUris.push(label);
      continue;
    }
    uri = normalizeMongoUri(candidate);
    source = label;
    break;
  }

  if (!uri) {
    uri = DEFAULT_LOCAL_MONGO_URI;
    source = 'default';
  }

  const dbName = cliDb || databaseNameFromUri(uri) || dumpDb;
  return { uri, source, dbName, skippedCloudUris };
}

/**
 * Check record order and that document counts match the footer.
 * Feed records one at a time with `add`, then call `finish`.
 */
export function createDumpChecker() {
  let header = null;
  let footer = null;
  let line = 0;
  const counts = {};
  const errors = [];

  function add(record) {
    line += 1;
    if (footer) {
      errors.push(`Line ${line}: data found after the footer record`);
      return;
    }
    if (!header) {
      if (record?.kind !== RECORD_KIND.HEADER || record.format !== TRANSFER_FORMAT) {
        errors.push('First line is not a transfer header — wrong or damaged file');
        return;
      }
      if (Number(record.version) !== TRANSFER_FORMAT_VERSION) {
        errors.push(`Unsupported file version ${record.version}`);
        return;
      }
      header = record;
      for (const collection of header.collections) counts[collection.name] = 0;
      return;
    }
    if (record?.kind === RECORD_KIND.DOC) {
      if (!(record.c in counts)) {
        errors.push(`Line ${line}: document for unknown collection "${record.c}"`);
        return;
      }
      counts[record.c] += 1;
      return;
    }
    if (record?.kind === RECORD_KIND.FOOTER) {
      footer = record;
      return;
    }
    errors.push(`Line ${line}: unknown record kind "${record?.kind}"`);
  }

  function finish() {
    if (!header && !errors.length) errors.push('File is empty');
    if (header && !footer)
      errors.push('Footer missing — the file is incomplete (export interrupted?)');
    if (header && footer) {
      for (const collection of header.collections) {
        const expected = Number(footer.counts?.[collection.name] ?? 0);
        const actual = counts[collection.name];
        if (expected !== actual) {
          errors.push(`${collection.name}: footer says ${expected} documents, file has ${actual}`);
        }
      }
    }
    return { ok: errors.length === 0, errors, header, footer, counts };
  }

  return { add, finish };
}

/** Read a whole transfer file and check it without touching any database. */
export async function checkTransferFile(filePath) {
  const checker = createDumpChecker();
  try {
    for await (const record of readTransferRecords(filePath)) checker.add(record);
  } catch (err) {
    const result = checker.finish();
    return { ...result, ok: false, errors: [`Cannot read file: ${err.message}`, ...result.errors] };
  }
  return checker.finish();
}

/** Newest-first file name with a sortable timestamp, e.g. prpo_sv-cloud-20261206-141500.ndjson.gz */
export function buildExportFileName(dbName, date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const safeDb = String(dbName).replace(/[^A-Za-z0-9_-]/g, '_');
  return `${safeDb}-cloud-${stamp}${TRANSFER_FILE_SUFFIX}`;
}

/** Simple `--flag value` / `--switch` parser for the transfer scripts. */
export function parseCliArgs(argv, { booleans = [] } = {}) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq !== -1) {
      args[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    if (booleans.includes(key)) {
      args[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}
