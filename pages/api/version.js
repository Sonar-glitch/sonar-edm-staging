// Simple version endpoint to verify deployed build
// Exposes short git SHA (if available at build time env) and startup timestamp.
// Fallbacks to 'unknown' if not provided.

export const config = { runtime: 'nodejs' };

let buildInfo = null;
let bundledBuildJson = null;

try {
  // Bundle-time import so Next includes this JSON in the Lambda
  // Path is relative to this file: pages/api/version.js -> ../../build-info.json
  // The prebuild script writes this file before `next build` runs
  // If missing, we'll fall back to env vars and runtime FS read
  bundledBuildJson = require('../../build-info.json');
} catch {}

function loadBuildInfo() {
  if (buildInfo) return buildInfo;
  const startedAt = new Date();
  // Prefer the bundled JSON so it works in serverless environment
  if (bundledBuildJson) {
    const parsed = bundledBuildJson || {};
    buildInfo = {
      shortSha: parsed.shortSha || 'unknown',
      fullSha: parsed.sha || 'unknown',
      builtAt: parsed.builtAt || null,
      startedAt: startedAt.toISOString(),
      note: 'Use this endpoint to confirm the frontend/API release version.',
      dyno: process.env.DYNO || null,
      appName: process.env.HEROKU_APP_NAME || parsed.heroku?.app || null,
      releaseVersion: process.env.HEROKU_RELEASE_VERSION || parsed.heroku?.release || null,
      releaseCreatedAt: process.env.HEROKU_RELEASE_CREATED_AT || null
    };
    return buildInfo;
  }

  // Fallback runtime FS read (works if file is present in dyno filesystem)
  try {
    const fs = require('fs');
    const path = require('path');
    const p = path.join(process.cwd(), 'build-info.json');
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf8');
      const parsed = JSON.parse(raw);
      buildInfo = {
        shortSha: parsed.shortSha || 'unknown',
        fullSha: parsed.sha || 'unknown',
        builtAt: parsed.builtAt || null,
        startedAt: startedAt.toISOString(),
        note: 'Use this endpoint to confirm the frontend/API release version.',
        dyno: process.env.DYNO || null,
        appName: process.env.HEROKU_APP_NAME || parsed.heroku?.app || null,
        releaseVersion: process.env.HEROKU_RELEASE_VERSION || parsed.heroku?.release || null,
        releaseCreatedAt: process.env.HEROKU_RELEASE_CREATED_AT || null
      };
      return buildInfo;
    }
  } catch {}
  const sha = process.env.GIT_COMMIT || process.env.HEROKU_SLUG_COMMIT || process.env.SOURCE_VERSION || 'unknown';
  const shortSha = sha.substring(0, 7);
  buildInfo = {
    shortSha,
    fullSha: sha,
    startedAt: startedAt.toISOString(),
    note: 'Use this endpoint to confirm the frontend/API release version.',
    dyno: process.env.DYNO || null,
    appName: process.env.HEROKU_APP_NAME || null,
    releaseVersion: process.env.HEROKU_RELEASE_VERSION || null,
    releaseCreatedAt: process.env.HEROKU_RELEASE_CREATED_AT || null
  };
  return buildInfo;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const info = loadBuildInfo();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(info);
}
