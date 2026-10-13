import { afterEach, describe, expect, it } from 'vitest';
import { resolveDefaultSapRequesterCode } from '@/lib/sap/sapRequesterConfig.js';

describe('resolveDefaultSapRequesterCode', () => {
  const env = process.env;

  afterEach(() => {
    process.env = { ...env };
  });

  it('prefers SAP_REQUESTER_CODE_REQUESTER', () => {
    process.env.SAP_REQUESTER_CODE_REQUESTER = 'other';
    process.env.DEFAULT_SAP_REQUESTER_CODE = '88';
    process.env.NODE_ENV = 'development';
    expect(resolveDefaultSapRequesterCode()).toBe('other');
  });

  it('falls back to DEFAULT_SAP_REQUESTER_CODE when explicitly set', () => {
    delete process.env.SAP_REQUESTER_CODE_REQUESTER;
    process.env.DEFAULT_SAP_REQUESTER_CODE = 'EMP001';
    process.env.NODE_ENV = 'development';
    expect(resolveDefaultSapRequesterCode()).toBe('EMP001');
  });

  it('returns null when unset outside production (no hardcoded manager fallback)', () => {
    delete process.env.SAP_REQUESTER_CODE_REQUESTER;
    delete process.env.DEFAULT_SAP_REQUESTER_CODE;
    process.env.NODE_ENV = 'development';
    expect(resolveDefaultSapRequesterCode()).toBeNull();
  });

  it('returns null in production without env', () => {
    delete process.env.SAP_REQUESTER_CODE_REQUESTER;
    delete process.env.DEFAULT_SAP_REQUESTER_CODE;
    process.env.NODE_ENV = 'production';
    expect(resolveDefaultSapRequesterCode()).toBeNull();
  });

  it('does not invent portal username manager as a default', () => {
    delete process.env.SAP_REQUESTER_CODE_REQUESTER;
    delete process.env.DEFAULT_SAP_REQUESTER_CODE;
    process.env.NODE_ENV = 'development';
    expect(resolveDefaultSapRequesterCode()).not.toBe('manager');
  });
});
