import { useEffect, useState } from 'react';

export default function AdminEnvBanner() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const res = await fetch('/api/auth/env-status');
        const json = await res.json();
        if (!mounted) return;
        setInfo(json);
      } catch (e) {
        if (!mounted) return;
        setError(e.message);
      }
    }
    load();
    const id = setInterval(load, 60_000);
    return () => { mounted = false; clearInterval(id); };
  }, []);

  if (!info && !error) return null;

  const db = info?.mongodbDb || 'unknown';
  const expected = info?.expectedDbName || 'n/a';
  const strict = info?.allowDbNamePrefix ?? null;
  const ok = info?.ok !== false && db && (db === expected || (strict && String(db).startsWith(String(strict))));

  const bg = ok ? '#0ea5e9' : '#ef4444';
  const color = '#fff';

  return (
    <div style={{ position: 'sticky', top: 0, zIndex: 1000, background: bg, color, fontSize: 12, padding: '4px 8px', textAlign: 'center' }}>
      <strong>DB:</strong> {db}
      {expected ? ` · expected: ${expected}` : ''}
      {strict ? ` · prefix: ${strict}` : ''}
      {error ? ` · error: ${error}` : ''}
    </div>
  );
}
