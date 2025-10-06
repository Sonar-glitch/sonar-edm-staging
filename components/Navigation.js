// /c/sonar/users/sonar-edm-user/components/Navigation.js
import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useSession, signOut } from 'next-auth/react';
import Image from 'next/image';
import { useTheme } from '../contexts/ThemeContext';
// Lightweight location pill placeholder (can later read from LocationProvider)

const LocationPill = ({ city='Toronto' }) => (
  <div className="hidden sm:flex items-center gap-1 text-xs px-3 py-1.5 rounded-full border" style={{ background:'var(--glass-bg)', borderColor:'var(--glass-border)', color:'var(--tiko-interactive)' }}>
    <span style={{ width:6, height:6, borderRadius:3, background:'var(--tiko-interactive)', display:'inline-block' }} /> {city}
  </div>
);

const Navigation = () => {
  const router = useRouter();
  const { data: session } = useSession();
  
  // Determine active route
  const isActive = (path) => {
    return router.pathname === path ? 'text-cyan-400 font-medium' : 'text-white hover:text-fuchsia-400';
  };
  const { theme } = useTheme();
  const gradientText = {
    background: 'linear-gradient(135deg,var(--tiko-gradient-start),var(--tiko-gradient-end))',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent'
  };
  return (
    <header className="p-4 flex justify-between items-center" style={{ background:'var(--tiko-page-bg)', color:'var(--tiko-text-primary)', borderBottom:'1px solid var(--glass-border)' }}>
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background:'radial-gradient(100% 100% at 30% 30%, rgba(0,255,255,0.95) 0%, rgba(139,92,246,0.8) 55%, rgba(255,0,204,0.85) 100%)', boxShadow:'0 4px 14px rgba(0,0,0,0.4), inset 0 0 10px rgba(0,255,255,0.25)' }}>
          <span className="font-black" style={{ color:'#0B0B12' }}>♪</span>
        </div>
        <div className="text-2xl font-black tracking-tight" style={gradientText}>TIKO</div>
        <LocationPill />
      </div>
      
      <nav className="flex items-center space-x-6 text-sm">
  <Link href="/dashboard" className={isActive('/dashboard')}>Dashboard</Link>
  <Link href="/users/music-taste" className={isActive('/users/music-taste')}>Music Taste</Link>
  <Link href="/users/events" className={isActive('/users/events')}>Events</Link>
        
        {session ? (
          <div className="ml-4 relative group">
            <div className="flex items-center border rounded-full px-3 py-1.5 cursor-pointer" style={{ background:'var(--glass-bg)', borderColor:'var(--glass-border)' }}>
              {session.user?.image ? (
                <div className="w-8 h-8 rounded-full overflow-hidden mr-2">
                  <Image 
                    src={session.user.image}
                    alt={session.user.name || "User"}
                    width={32}
                    height={32}
                    className="rounded-full"
                    unoptimized={true}
                  />
                </div>
              ) : (
                <div className="w-8 h-8 rounded-full bg-gradient-to-r from-fuchsia-500 to-cyan-500 flex items-center justify-center mr-2">
                  {session.user?.name?.charAt(0) || "U"}
                </div>
              )}
              <span className="truncate max-w-[140px]">{session.user?.name || session.user?.email || 'User'}</span>
            </div>
            
            {/* Dropdown menu */}
            <div className="absolute right-0 mt-2 w-48 border rounded-lg shadow-lg overflow-hidden z-10 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-300" style={{ background:'var(--glass-bg)', borderColor:'var(--glass-border)', backdropFilter:'blur(14px)' }}>
              <div className="py-1">
                <Link href="/users/profile" className="block px-4 py-2 hover:bg-white/5">Profile</Link>
                <Link href="/users/settings" className="block px-4 py-2 hover:bg-white/5">Settings</Link>
                <button 
                  onClick={() => signOut()}
                  className="block w-full text-left px-4 py-2 hover:bg-white/5"
                >
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        ) : (
          <Link href="/auth/signin" className="ml-4 px-4 py-2 rounded-full font-medium" style={{ background:'linear-gradient(135deg,var(--tiko-gradient-start),var(--tiko-gradient-end))', color:'#0B0B12' }}>Sign In</Link>
        )}
      </nav>
    </header>
  );
};

export default Navigation;
