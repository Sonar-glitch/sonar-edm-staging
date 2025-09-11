#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Minimal harness to run the same extraction logic in Node without Next.js runtime
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

// Dynamic import of the validator (CommonJS transpiled by Next still works under Node >=18)
const mod = await import(path.resolve(root, 'lib', 'eventLinkValidator.js'));
const { validateEventLink } = mod;

const urls = process.argv.slice(2);
if (!urls.length) {
  console.error('Usage: node scripts/selftest-validate-link.mjs <url1> [url2 ...]');
  process.exit(1);
}

for (const url of urls) {
  console.log(`\n=== Validating: ${url} ===`);
  try {
    const res = await validateEventLink(url);
    console.log('isValid:', res.isValid, 'host:', res.host);
    const d = res.details || {};
    const out = {
      title: d.title,
      date: d.date,
      dateISO: d.dateISO,
      venueName: d.venueName,
      city: d.city,
      region: d.region,
      country: d.country,
      address: d.address,
      artistNames: d.artistNames,
      externalIds: d.externalIds,
      eventKey: d.eventKey
    };
    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error('Error:', e.message);
  }
}
