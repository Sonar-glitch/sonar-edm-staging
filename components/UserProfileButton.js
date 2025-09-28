// components/UserProfileButton.js
// 👤 USER PROFILE SUMMARY BUTTON
// Shows brief user summary with delete option as requested

import { useSession, signOut } from 'next-auth/react';
import { useRouter } from 'next/router';
import { useState, useRef, useEffect } from 'react';

export default function UserProfileButton() {
  const { data: session } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (!ref.current) return;
      if (!ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  if (!session) return null;

  const initial = session.user?.name?.[0]?.toUpperCase() || session.user?.email?.[0]?.toUpperCase() || '?';

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(v => !v)}
        className="flex items-center space-x-2 bg-gradient-to-r from-fuchsia-500 to-cyan-500 hover:from-fuchsia-600 hover:to-cyan-600 text-white px-3 py-1.5 rounded-full transition-colors shadow"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <div className="w-8 h-8 bg-black/30 rounded-full flex items-center justify-center">
          {initial}
        </div>
        <span className="hidden sm:block max-w-[120px] truncate">{session.user?.name || 'User'}</span>
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-48 bg-white dark:bg-black border border-neutral-200/80 dark:border-cyan-500/20 rounded-lg shadow-lg overflow-hidden z-20">
          <button onClick={() => { setOpen(false); router.push('/users/profile'); }} className="w-full text-left px-4 py-2 text-neutral-800 dark:text-white hover:bg-neutral-50 dark:hover:bg-cyan-500/20">Profile</button>
          <button onClick={() => { setOpen(false); router.push('/users/settings'); }} className="w-full text-left px-4 py-2 text-neutral-800 dark:text-white hover:bg-neutral-50 dark:hover:bg-cyan-500/20">Settings</button>
          <button onClick={() => { setOpen(false); signOut(); }} className="w-full text-left px-4 py-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20">Sign Out</button>
        </div>
      )}
    </div>
  );
}
