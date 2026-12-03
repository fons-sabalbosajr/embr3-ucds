import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// The version the sidebar shows, and the one a dismissed hint is kept for
// (Universe.jsx): the release tag the build was made from. The VPS and the
// office server build a checkout of the tag (eu-web-receive.sh), so
// `git describe` gives "v1.1.8"; a working copy ahead of the tag gives
// "v1.1.8-3-g1a2b3c4". VITE_APP_VERSION overrides; without git, package.json.
function appVersion() {
  if (process.env.VITE_APP_VERSION) return process.env.VITE_APP_VERSION
  try {
    return execSync('git describe --tags --match "v[0-9]*"', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return `v${JSON.parse(readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version}`
  }
}

// Built for embr3-onlinesystems.cloud/e-universe: every asset, the service
// worker and the manifest live under /e-universe/, so nothing it serves
// collides with the other systems on that domain (HRPMS owns /assets, /api...).
// `vite preview` (the office server's "UCDS Web" service) serves that build,
// so it uses the same base. The dev server stays at the root. VITE_BASE
// overrides all three.
export default defineConfig(({ command, isPreview }) => ({
  base: process.env.VITE_BASE || (command === 'build' || isPreview ? '/e-universe/' : '/'),
  plugins: [react()],
  build: {
    // Vite's default warning is 500 kB unminified-and-unzipped, for any chunk.
    // Two are bigger on purpose: the charts (@ant-design/plots, loaded only on
    // a screen with a chart) and the entry (Ant Design for the sign-in page).
    // The real gate is scripts/check-bundle-size.js — gzipped budgets for what
    // every page and every signed-in screen downloads — run by CI (npm run size).
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      output: {
        // The PDF viewer's worker comes from pdfjs-dist as a .mjs file. The
        // VPS's nginx has no type for .mjs and sends it as
        // application/octet-stream, which a browser will not run as a module
        // ("Setting up fake worker failed: Failed to fetch dynamically
        // imported module … pdf.worker.min-….mjs", 1 Dec 2026). Emitted as
        // .js it is served as JavaScript, by nginx and by vite preview alike.
        assetFileNames: (asset) => {
          const name = asset.names?.[0] || asset.name || '';
          return /\.mjs$/i.test(name) ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]';
        },
        // React, ReactDOM and React Router change only when they are upgraded,
        // not with each release: in a chunk of their own they stay in the
        // browser's cache from one release to the next, instead of being
        // fetched again inside the entry chunk every time (3 Dec 2026).
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@remix-run[\\/]router|cookie|set-cookie-parser)[\\/]/.test(id)) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
  define: {
    'process.env': {},
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@api': path.resolve(__dirname, './src/api'),
      '@utils': path.resolve(__dirname, './data/utils'),
    }
  },
  server: {
    watch: {
      usePolling: true,
      interval: 100, // optional: adjust if needed
    },
    host: '0.0.0.0', // allows LAN access if needed
  }
}))
