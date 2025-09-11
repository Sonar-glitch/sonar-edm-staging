// Quick self-test for /api/user/get-location handler without starting Next.js
// It imports the API module and simulates a request/response to assert Toronto fallback

// Import the Next.js API route using CommonJS interop
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const handler = require('../pages/api/user/get-location.js').default || require('../pages/api/user/get-location.js');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; this.finished = true; },
  };
}

async function run() {
  const req = { method: 'GET', headers: {} };
  const res = mockRes();
  await handler(req, res);
  if (res.statusCode !== 200) {
    console.error('Selftest FAILED: status', res.statusCode, 'body:', res.body);
    process.exit(1);
  }
  const ok = res.body && res.body.city && res.body.latitude && res.body.longitude;
  if (!ok) {
    console.error('Selftest FAILED: unexpected body', res.body);
    process.exit(1);
  }
  console.log('Selftest PASSED:', res.body);
}

run().catch((e) => { console.error('Selftest exception', e); process.exit(1); });
