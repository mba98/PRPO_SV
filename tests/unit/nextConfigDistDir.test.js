import { describe, expect, it } from 'vitest';
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
} from 'next/constants.js';
import config from '../../next.config.js';

describe('next.config build folders', () => {
  it('sends next dev output to its own folder', () => {
    expect(config(PHASE_DEVELOPMENT_SERVER).distDir).toBe('.next-dev');
  });

  it('keeps next build and next start on the default .next folder', () => {
    expect(config(PHASE_PRODUCTION_BUILD).distDir).toBeUndefined();
    expect(config(PHASE_PRODUCTION_SERVER).distDir).toBeUndefined();
  });

  it('keeps the shared settings in every phase', () => {
    for (const phase of [
      PHASE_DEVELOPMENT_SERVER,
      PHASE_PRODUCTION_BUILD,
      PHASE_PRODUCTION_SERVER,
    ]) {
      const cfg = config(phase);
      expect(cfg.transpilePackages).toEqual(['framer-motion']);
      expect(cfg.experimental.serverComponentsExternalPackages).toEqual(['odbc', 'bcrypt']);
      expect(cfg.experimental.instrumentationHook).toBe(true);
    }
  });
});
