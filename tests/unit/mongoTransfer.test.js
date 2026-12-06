import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCAL_MONGO_URI,
  RECORD_KIND,
  TRANSFER_FORMAT,
  TRANSFER_FORMAT_VERSION,
  buildExportFileName,
  checkTransferFile,
  createDumpChecker,
  databaseNameFromUri,
  decodeRecord,
  encodeRecord,
  isCloudMongoUri,
  parseCliArgs,
  readTransferRecords,
  resolveImportTarget,
  sanitizeIndexSpec,
  writeTransferFile,
} from '@/lib/mongoTransfer';

const { ObjectId, Int32, Double, Long, Decimal128, Binary } = mongoose.mongo.BSON;

function header(collections) {
  return {
    kind: RECORD_KIND.HEADER,
    format: TRANSFER_FORMAT,
    version: TRANSFER_FORMAT_VERSION,
    database: 'prpo_sv',
    exportedAt: new Date('2026-12-06T10:00:00Z'),
    collections: collections.map((name) => ({
      name,
      type: 'collection',
      options: {},
      indexes: [],
    })),
  };
}

describe('encodeRecord / decodeRecord', () => {
  it('keeps every BSON type exact', () => {
    const id = new ObjectId();
    const doc = {
      _id: id,
      createdAt: new Date('2026-01-02T03:04:05.678Z'),
      qty: new Int32(5),
      price: new Double(5),
      big: Long.fromString('9007199254740993'),
      amount: Decimal128.fromString('1234.5600'),
      blob: new Binary(Buffer.from('abc')),
      name: 'طلب شراء',
      nested: [{ n: new Int32(1) }, null],
    };
    const line = encodeRecord({ kind: RECORD_KIND.DOC, c: 'x', d: doc });
    expect(line.endsWith('\n')).toBe(true);
    expect(line.trim().includes('\n')).toBe(false);

    const back = decodeRecord(line).d;
    expect(back._id.equals(id)).toBe(true);
    expect(back.createdAt.toISOString()).toBe('2026-01-02T03:04:05.678Z');
    expect(back.qty).toBeInstanceOf(Int32);
    expect(back.price).toBeInstanceOf(Double);
    expect(back.big.toString()).toBe('9007199254740993');
    expect(back.amount.toString()).toBe('1234.5600');
    expect(Buffer.from(back.blob.buffer).toString()).toBe('abc');
    expect(back.name).toBe('طلب شراء');
    expect(back.nested[0].n).toBeInstanceOf(Int32);
  });
});

describe('isCloudMongoUri', () => {
  it('detects Atlas / SRV URIs', () => {
    expect(isCloudMongoUri('mongodb+srv://u:p@cluster0.abc.mongodb.net/prpo_sv')).toBe(true);
    expect(isCloudMongoUri('mongodb://u:p@ac-1.abc.mongodb.net:27017/prpo_sv?tls=true')).toBe(true);
    expect(isCloudMongoUri('mongodb://127.0.0.1:27017/prpo_sv')).toBe(false);
    expect(isCloudMongoUri('mongodb://192.168.1.5:27017')).toBe(false);
    expect(isCloudMongoUri('')).toBe(false);
  });
});

describe('databaseNameFromUri', () => {
  it('reads the path database name', () => {
    expect(databaseNameFromUri('mongodb+srv://u:p@c.mongodb.net/prpo_sv?retryWrites=true')).toBe(
      'prpo_sv',
    );
    expect(databaseNameFromUri('mongodb://127.0.0.1:27017/local_db')).toBe('local_db');
  });

  it('returns null when there is no database in the path', () => {
    expect(databaseNameFromUri('mongodb+srv://u:p@c.mongodb.net/?retryWrites=true')).toBeNull();
    expect(databaseNameFromUri('mongodb://127.0.0.1:27017')).toBeNull();
  });

  it('ignores slashes inside the password', () => {
    expect(databaseNameFromUri('mongodb://u:p%2Fq@host:27017/db1')).toBe('db1');
  });
});

describe('sanitizeIndexSpec', () => {
  it('skips the _id index', () => {
    expect(sanitizeIndexSpec({ v: 2, key: { _id: 1 }, name: '_id_' })).toBeNull();
  });

  it('keeps options and drops server-only fields', () => {
    expect(
      sanitizeIndexSpec({
        v: 2,
        key: { username: 1 },
        name: 'username_1',
        background: true,
        unique: true,
        ns: 'prpo_sv.users',
        partialFilterExpression: { isActive: true },
      }),
    ).toEqual({
      key: { username: 1 },
      name: 'username_1',
      unique: true,
      partialFilterExpression: { isActive: true },
    });
  });
});

describe('resolveImportTarget', () => {
  it('never targets a cloud URI and falls back to local', () => {
    const t = resolveImportTarget({
      envUri: 'mongodb+srv://u:p@c.mongodb.net/prpo_sv',
      dumpDb: 'prpo_sv',
    });
    expect(t.uri).toBe(DEFAULT_LOCAL_MONGO_URI);
    expect(t.dbName).toBe('prpo_sv');
    expect(t.source).toBe('default');
    expect(t.skippedCloudUris).toEqual(['MONGODB_URI (.env.local)']);
  });

  it('uses a local MONGODB_URI and its database name', () => {
    const t = resolveImportTarget({
      envUri: 'mongodb://127.0.0.1:27017/prod_db',
      dumpDb: 'prpo_sv',
    });
    expect(t.uri).toBe('mongodb://127.0.0.1:27017/prod_db');
    expect(t.dbName).toBe('prod_db');
  });

  it('prefers --uri and --db', () => {
    const t = resolveImportTarget({
      cliUri: 'mongodb://10.0.0.2:27017',
      envLocalUri: 'mongodb://127.0.0.1:27017/a',
      cliDb: 'b',
      dumpDb: 'prpo_sv',
    });
    expect(t.uri).toBe('mongodb://10.0.0.2:27017');
    expect(t.source).toBe('--uri');
    expect(t.dbName).toBe('b');
  });

  it('reports a refused cloud --uri', () => {
    const t = resolveImportTarget({ cliUri: 'mongodb+srv://c.mongodb.net', dumpDb: 'prpo_sv' });
    expect(t.skippedCloudUris).toContain('--uri');
  });
});

describe('createDumpChecker', () => {
  it('accepts a complete file', () => {
    const checker = createDumpChecker();
    checker.add(header(['a', 'b']));
    checker.add({ kind: RECORD_KIND.DOC, c: 'a', d: {} });
    checker.add({ kind: RECORD_KIND.DOC, c: 'a', d: {} });
    checker.add({ kind: RECORD_KIND.FOOTER, counts: { a: new Int32(2), b: new Int32(0) } });
    const result = checker.finish();
    expect(result.ok).toBe(true);
    expect(result.counts).toEqual({ a: 2, b: 0 });
  });

  it('rejects a file without footer (interrupted export)', () => {
    const checker = createDumpChecker();
    checker.add(header(['a']));
    checker.add({ kind: RECORD_KIND.DOC, c: 'a', d: {} });
    const result = checker.finish();
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/Footer missing/);
  });

  it('rejects count mismatches and unknown collections', () => {
    const checker = createDumpChecker();
    checker.add(header(['a']));
    checker.add({ kind: RECORD_KIND.DOC, c: 'zzz', d: {} });
    checker.add({ kind: RECORD_KIND.FOOTER, counts: { a: 3 } });
    const result = checker.finish();
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/unknown collection "zzz"/);
    expect(result.errors.join(' ')).toMatch(/footer says 3 documents, file has 0/);
  });

  it('rejects files that are not transfer files', () => {
    const checker = createDumpChecker();
    checker.add({ hello: 'world' });
    expect(checker.finish().ok).toBe(false);
  });
});

describe('writeTransferFile / readTransferRecords', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mongo-transfer-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips records in order and passes the file check', async () => {
    const file = path.join(dir, 'dump.ndjson.gz');
    const ids = Array.from({ length: 2500 }, () => new ObjectId());
    async function* records() {
      yield header(['users', 'empty']);
      for (const id of ids) {
        yield { kind: RECORD_KIND.DOC, c: 'users', d: { _id: id, note: 'ملاحظة '.repeat(50) } };
      }
      yield { kind: RECORD_KIND.FOOTER, counts: { users: ids.length, empty: 0 } };
    }
    await writeTransferFile(file, records());

    expect(fs.existsSync(`${file}.partial`)).toBe(false);
    const docIds = [];
    for await (const record of readTransferRecords(file)) {
      if (record.kind === RECORD_KIND.DOC) docIds.push(record.d._id.toHexString());
    }
    expect(docIds).toEqual(ids.map((id) => id.toHexString()));

    const check = await checkTransferFile(file);
    expect(check.ok).toBe(true);
    expect(check.header.database).toBe('prpo_sv');
  });

  it('leaves no file behind when the export fails midway', async () => {
    const file = path.join(dir, 'broken.ndjson.gz');
    async function* records() {
      yield header(['a']);
      throw new Error('connection lost');
    }
    await expect(writeTransferFile(file, records())).rejects.toThrow('connection lost');
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(`${file}.partial`)).toBe(false);
  });

  it('reports a truncated gzip file', async () => {
    const file = path.join(dir, 'dump.ndjson.gz');
    async function* records() {
      yield header(['a']);
      for (let i = 0; i < 500; i += 1) yield { kind: RECORD_KIND.DOC, c: 'a', d: { i } };
      yield { kind: RECORD_KIND.FOOTER, counts: { a: 500 } };
    }
    await writeTransferFile(file, records());
    const bytes = fs.readFileSync(file);
    fs.writeFileSync(file, bytes.subarray(0, Math.floor(bytes.length / 2)));

    const check = await checkTransferFile(file);
    expect(check.ok).toBe(false);
  });

  it('reports a file that is not gzip', async () => {
    const file = path.join(dir, 'plain.ndjson.gz');
    fs.writeFileSync(file, 'not gzip');
    const check = await checkTransferFile(file);
    expect(check.ok).toBe(false);
    expect(check.errors[0]).toMatch(/Cannot read file/);
  });

  it('reads files with Windows line endings', async () => {
    const file = path.join(dir, 'crlf.ndjson.gz');
    const text = [
      encodeRecord(header(['a'])),
      encodeRecord({ kind: RECORD_KIND.DOC, c: 'a', d: { x: 1 } }),
      encodeRecord({ kind: RECORD_KIND.FOOTER, counts: { a: 1 } }),
    ]
      .join('')
      .replace(/\n/g, '\r\n');
    fs.writeFileSync(file, zlib.gzipSync(text));
    expect((await checkTransferFile(file)).ok).toBe(true);
  });
});

describe('buildExportFileName', () => {
  it('builds a sortable, safe name', () => {
    const name = buildExportFileName('prpo sv', new Date(2026, 11, 6, 9, 5, 7));
    expect(name).toBe('prpo_sv-cloud-20261206-090507.ndjson.gz');
  });
});

describe('parseCliArgs', () => {
  it('parses values, = form and boolean switches', () => {
    expect(
      parseCliArgs(['--file', 'a.gz', '--db=x', '--drop', '--uri', 'mongodb://h'], {
        booleans: ['drop'],
      }),
    ).toEqual({ file: 'a.gz', db: 'x', drop: true, uri: 'mongodb://h' });
  });
});
