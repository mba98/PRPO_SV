/**
 * Idempotent: add the items.cost.view permission to the catalog and grant it to the
 * warehouse role (WHS Approver). Admin already sees Item Cost through system.super_admin.
 *
 * Production execution:
 *   1. Ensure MONGODB_URI in .env.local points at the production database (backup recommended).
 *   2. From the project root: npm run migrate:item-cost-permission
 *   3. Safe to re-run.
 */
import mongoose from 'mongoose';
import { loadEnvLocal } from '../lib/loadEnvLocal.js';
import { connectMongo, disconnectMongo, getMongoUriSummary } from '../lib/mongodb.js';
import { PERMISSION_REGISTRY } from '../lib/permissionRegistry.js';

const PERMISSION_KEY = 'items.cost.view';
const WAREHOUSE_ROLE = 'WHS Approver';

async function ensureCatalogEntry(collection) {
  const perm = PERMISSION_REGISTRY.find((p) => p.key === PERMISSION_KEY);
  const existing = await collection.findOne({ key: PERMISSION_KEY });
  if (existing) {
    console.log(`catalog: ${PERMISSION_KEY} already present`);
    return;
  }
  const now = new Date();
  await collection.insertOne({
    key: perm.key,
    label: perm.label,
    group: perm.group,
    description: perm.description,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  console.log(`catalog: ${PERMISSION_KEY} added`);
}

async function ensurePermissionOnRole(collection, roleName) {
  const role = await collection.findOne({ name: roleName });
  if (!role) {
    console.log(`${roleName}: role not found — skipped (grant it from Settings → Roles)`);
    return;
  }
  const permissions = Array.isArray(role.permissions) ? role.permissions : [];
  if (permissions.includes(PERMISSION_KEY)) {
    console.log(`${roleName}: ${PERMISSION_KEY} already present`);
    return;
  }
  await collection.updateOne({ _id: role._id }, { $addToSet: { permissions: PERMISSION_KEY } });
  console.log(`${roleName}: ${PERMISSION_KEY} added`);
}

async function main() {
  loadEnvLocal();
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not set. Configure it in .env.local.');
  }
  const { summary } = getMongoUriSummary();
  if (!summary?.ok) {
    throw new Error(`Invalid MONGODB_URI: ${summary?.message || 'unknown error'}`);
  }
  console.log(`Database host: ${summary.hosts}`);

  await connectMongo();
  await ensureCatalogEntry(mongoose.connection.collection('permissions'));
  await ensurePermissionOnRole(mongoose.connection.collection('roles'), WAREHOUSE_ROLE);
  console.log('Migration completed successfully.');
}

main()
  .catch((error) => {
    console.error('Migration failed:', error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectMongo();
  });
