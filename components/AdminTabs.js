import Link from 'next/link';
import { useRouter } from 'next/router';

export default function AdminTabs({ rightExtra = null }) {
  const router = useRouter();
  const path = router?.pathname || '';
  const tabs = [
    { href: '/admin/pipeline', label: 'Pipeline' },
    { href: '/admin/submissions', label: 'Event Submissions' },
    { href: '/admin/qa-tm', label: 'QA: Ticketmaster' },
    { href: '/admin/ocr-test', label: 'OCR Test' }
  ];

  return (
    <div className="flex items-center justify-between mb-4" style={{borderBottom:'1px solid rgba(255,255,255,0.08)'}}>
      <div className="flex items-center gap-2">
        {tabs.map(t => {
          const active = path === t.href;
          return (
            <Link key={t.href} href={t.href} className={`px-3 py-2 rounded-t-md text-sm ${active ? 'font-semibold' : ''}`}
              style={{
                background: active ? 'rgba(15,20,32,0.95)' : 'rgba(12,13,20,0.5)',
                color: '#DADADA',
                border: '1px solid rgba(0,255,255,0.18)',
                borderBottom: active ? '1px solid transparent' : '1px solid rgba(0,255,255,0.18)'
              }}>
              {t.label}
            </Link>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        {rightExtra}
        <Link href="/users/dashboard" className="px-3 py-2 rounded-md text-sm"
          style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}>
          ← Back to Dashboard
        </Link>
      </div>
    </div>
  );
}
