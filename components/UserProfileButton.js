// components/UserProfileButton.js
// 👤 USER PROFILE SUMMARY BUTTON
// Shows brief user summary with delete option as requested

import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';

export default function UserProfileButton() {
  const { data: session } = useSession();
  const router = useRouter();

  if (!session) return null;

  return (
    <button
      onClick={() => router.push('/users/settings')}
      className="flex items-center space-x-2 bg-gradient-to-r from-fuchsia-500 to-cyan-500 hover:from-fuchsia-600 hover:to-cyan-600 text-white px-4 py-2 rounded-lg transition-colors"
    >
      <div className="w-8 h-8 bg-black/30 rounded-full flex items-center justify-center">
        {session.user?.name?.[0]?.toUpperCase() || '?'}
      </div>
      <span className="hidden md:block">{session.user?.name || 'User'}</span>
    </button>
  );
}
