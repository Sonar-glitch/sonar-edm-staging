import Link from 'next/link';

export default function BackLink({ href = '/users/dashboard', label = '← Back to main panel', className = '' }) {
  return (
    <div className={`mb-4 ${className}`}>
      <Link href={href} legacyBehavior>
        <a
          className="inline-flex items-center gap-2 px-3 py-2 rounded-md text-sm"
          style={{
            background: '#0f1420',
            color: '#DADADA',
            border: '1px solid rgba(0,255,255,0.2)',
            boxShadow: '0 0 0 1px rgba(0,0,0,0.3) inset',
          }}
        >
          {label}
        </a>
      </Link>
    </div>
  );
}
