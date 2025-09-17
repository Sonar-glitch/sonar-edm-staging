#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

function write() {
  const sha = process.env.HEROKU_SLUG_COMMIT || process.env.GIT_COMMIT || process.env.SOURCE_VERSION || 'unknown';
  const info = {
    sha,
    shortSha: String(sha).substring(0, 7),
    builtAt: new Date().toISOString(),
    heroku: {
      release: process.env.HEROKU_RELEASE_VERSION || null,
      app: process.env.HEROKU_APP_NAME || null
    }
  };
  const out = path.join(process.cwd(), 'build-info.json');
  fs.writeFileSync(out, JSON.stringify(info));
  console.log('Wrote build-info.json', info);
}
write();
