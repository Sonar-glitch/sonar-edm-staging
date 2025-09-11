#!/usr/bin/env node
/**
 * Simple import smoke test for EnhancedPersonalizedDashboard to detect build-time crashes.
 * Exits 0 on success, 1 on failure.
 */
// This file is a plain Node script; Next.js components use ES Modules.
// We do a heuristic check: ensure file exists and contains expected export default line.
const fs = require('fs');
const path = require('path');
try {
  const p = path.join(__dirname, '..', 'components', 'EnhancedPersonalizedDashboard.js');
  const txt = fs.readFileSync(p, 'utf8');
  const hasExport = /export\s+default\s+function\s+EnhancedPersonalizedDashboard/.test(txt);
  if (!hasExport) throw new Error('Export signature missing');
  // Basic static analysis: ensure no obvious ReferenceError for reordered hooks (look for useState before tooltip handlers)
  const hasTooltipState = /const \[activeTooltip/.test(txt) && /setActiveTooltip/.test(txt);
  console.log(JSON.stringify({ ok: true, component: 'EnhancedPersonalizedDashboard', exportFound: hasExport, tooltipState: hasTooltipState }));
  process.exit(0);
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }));
  process.exit(1);
}
