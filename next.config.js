import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['framer-motion'],
  experimental: {
    serverComponentsExternalPackages: ['odbc', 'bcrypt'],
    instrumentationHook: true,
  },
};

// `next dev` builds into its own folder. `next build` and `next start` keep
// using `.next`. If a dev server runs in the production folder, it can no
// longer overwrite the build that `next start` serves. That overwrite made
// every page on the server return 500.
const DEV_DIST_DIR = '.next-dev';

export default function config(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return { ...nextConfig, distDir: DEV_DIST_DIR };
  }
  return nextConfig;
}
