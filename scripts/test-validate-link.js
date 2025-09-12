// Quick smoke test for /api/events/validate-link on staging
// Usage: node scripts/test-validate-link.js [url]

const BASE = process.env.BASE || 'https://sonar-edm-staging-ef96efd71e8e.herokuapp.com';
const URL = process.argv[2] || 'https://ra.co/events/1877372';

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { status: res.status, text };
  }
}

(async () => {
  console.log('Testing default mode...');
  const r1 = await post('/api/events/validate-link', { url: URL });
  console.log(JSON.stringify(r1, null, 2));

  console.log('\nTesting robust mode...');
  const r2 = await post('/api/events/validate-link', { url: URL, mode: 'robust' });
  console.log(JSON.stringify(r2, null, 2));
})();
