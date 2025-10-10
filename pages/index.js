import React, { useState, useEffect } from 'react';
import { signIn, useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Orb from '../components/Orb';

function ThemeQueryEffect() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('theme');
    const root = document.documentElement;
    if (t === 'light' || t === 'white') root.setAttribute('data-theme', 'white');
    else root.removeAttribute('data-theme');
  }, []);
  return null;
}

export default function RootLogin() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [authMethod, setAuthMethod] = useState(null); // 'social' | 'magic'
  const [email, setEmail] = useState('');
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [userExists, setUserExists] = useState(null);
  const [isCheckingUser, setIsCheckingUser] = useState(false);
  const [authError, setAuthError] = useState(null);

  // Redirect authenticated users
  useEffect(() => {
    if (status === 'authenticated' && session?.user) {
      router.replace('/users/dashboard');
    }
  }, [status, session, router]);

  // Surface auth error codes if NextAuth bounced back with an error
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const err = params.get('error');
    setAuthError(err || null);
  }, [router.asPath]);

  const handleSocialLogin = async (service) => {
    setIsLoading(true);
    setAuthMethod('social');
    try {
      if (service === 'spotify') {
        // Robust path: fetch CSRF, then submit a form POST to NextAuth provider route
        if (authError) setAuthError(null);
        const res = await fetch('/api/auth/csrf');
        const { csrfToken } = await res.json();
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = '/api/auth/signin/spotify';
        const csrf = document.createElement('input');
        csrf.type = 'hidden'; csrf.name = 'csrfToken'; csrf.value = csrfToken;
        const cb = document.createElement('input');
        cb.type = 'hidden'; cb.name = 'callbackUrl'; cb.value = '/users/dashboard';
        form.appendChild(csrf); form.appendChild(cb);
        document.body.appendChild(form);
        form.submit();
        return;
      }
      await new Promise(r => setTimeout(r, 900));
    } finally { setIsLoading(false); }
  };

  const checkUserExists = async (addr) => {
    setIsCheckingUser(true);
    await new Promise(r => setTimeout(r, 600));
    const cached = typeof window !== 'undefined' ? window.localStorage.getItem(`user-${addr}`) : null;
    const exists = !!cached;
    setUserExists(exists);
    setIsCheckingUser(false);
    if (exists) setTimeout(()=> router.replace('/users/dashboard'), 400);
    return exists;
  };

  const handleMagicLogin = async () => {
    if (!email) return;
    const exists = await checkUserExists(email); if (exists) return;
    setIsLoading(true); setAuthMethod('magic'); await new Promise(r=>setTimeout(r,900)); setIsLoading(false); setMagicLinkSent(true);
    setTimeout(()=>{ try { window.localStorage.setItem(`user-${email}`, JSON.stringify({ email, createdAt: new Date().toISOString(), isNew: true })); } catch {} router.replace('/users/dashboard'); }, 2000);
  };

  const SpotifyIcon = ({ size = 24 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#1DB954" />
      <path d="M8 9.5c2.6-.4 5.4 0 7.9 1.1" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M8.5 12.2c2.2-.3 4.6 0 6.7.9" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M9 14.7c1.7-.2 3.5.1 5 .7" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
  const SoundCloudIcon = ({ size = 22 }) => (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <path fill="#FF5500" d="M29 19a16 16 0 0 1 15.4 11.6A7 7 0 1 1 49 49H18a9 9 0 1 1 3.5-17.3A16 16 0 0 1 29 19Z" />
    </svg>
  );
  const AppleMusicIcon = ({ size = 22 }) => (
    <svg width={size} height={size} viewBox="0 0 60 60" aria-hidden>
      <defs>
        <linearGradient id="amg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FA233B" />
          <stop offset="100%" stopColor="#C549C5" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="52" height="52" rx="12" fill="url(#amg)" />
      <path d="M37 17 25 20.2a2 2 0 0 0-1.5 1.9V38a3.6 3.6 0 1 0 2.8 3.5V28.4l10.7-2.9V35a3.6 3.6 0 1 0 2.8 3.5V19a2 2 0 0 0-2.5-2Z" fill="#fff" />
    </svg>
  );

  return (
    <div className="min-h-screen text-white relative overflow-hidden flex items-center justify-center aurora-bg">
      <Head>
        <title>TIKO</title>
        <meta name="description" content="Sync Your Sound. Unlock Your Vibe." />
      </Head>
      <ThemeQueryEffect />
      <div className="aurora-layer aurora-layer-1" />
      <div className="aurora-layer aurora-layer-2" />
      <div className="aurora-layer aurora-layer-3" />
      <div className="aurora-layer aurora-layer-4" />
      <div className="relative z-10 w-full max-w-xl mx-4">
        <div className="p-[2px] rounded-2xl" style={{background:'linear-gradient(140deg,rgba(0,255,255,0.55),rgba(255,0,204,0.45) 55%,rgba(0,255,255,0.35))', boxShadow:'0 0 32px -8px rgba(255,0,204,0.35), 0 0 24px -6px rgba(0,255,255,0.35)'}}>
          <div className="rounded-[18px] bg-[#0B0F17] relative overflow-hidden" style={{boxShadow:'inset 0 0 24px rgba(0,255,255,0.07), inset 0 0 32px rgba(255,0,204,0.05)'}}>
            <div className="pt-10 px-10 pb-10 flex flex-col items-center" data-login-surface>
              <div className="relative mb-6 orb-container" style={{ width: '268px', height: '268px' }}>
                <Orb hue={20} hoverIntensity={0.3} rotateOnHover />
                <h1 className="absolute inset-0 flex items-center justify-center text-6xl font-black tracking-tight select-none tiko-gradient-text">TIKO</h1>
              </div>
              <div className="text-center space-y-4 w-full">
                <div className="space-y-3">
                  <p className="text-[#00E8FF] text-xl font-semibold tracking-wide">Sync Your Sound. Unlock Your Vibe.</p>
                  {authError && (
                    <div className="text-sm rounded-md px-3 py-2 mx-auto max-w-sm flex items-start gap-2" style={{background:'rgba(255,0,0,0.08)', border:'1px solid rgba(255,0,0,0.25)'}}>
                      <div className="flex-1">
                        <span className="font-semibold text-red-300">Sign-in failed</span>
                        <span className="text-red-200"> — please try again.</span>
                        <div className="opacity-70 text-red-200 mt-0.5">{authError}</div>
                      </div>
                      <button aria-label="Dismiss" className="text-red-200 opacity-70 hover:opacity-100 text-xs" onClick={() => { setAuthError(null); try { const url = new URL(window.location.href); url.searchParams.delete('error'); window.history.replaceState({}, '', url.toString()); } catch {} }}>✕</button>
                    </div>
                  )}
                  <div className="flex items-center justify-center gap-6 text-xs font-medium tracking-wide">
                    {['Connect','Find','Experience'].map((label,i,arr)=> (
                      <React.Fragment key={label}>
                        <div className="flex items-center gap-2 text-[rgba(255,255,255,0.65)]">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[rgba(255,255,255,0.35)]" />
                          <span>{label}</span>
                        </div>
                        {i < arr.length-1 && <div className="w-14 h-px bg-gradient-to-r from-[#00FFFF] to-[#FF00CC] opacity-50" />}
                      </React.Fragment>
                    ))}
                  </div>
                  <p className="text-sm text-[rgba(255,255,255,0.75)] font-medium tracking-wide mt-3">Unlock events that feel like they were made for you.</p>
                </div>
                <button disabled={isLoading && authMethod==='social'} onClick={()=>handleSocialLogin('spotify')} className="group relative w-full h-14 mt-4 rounded-lg font-medium tracking-wide text-[15px] flex items-center justify-center overflow-hidden focus:outline-none focus:ring-2 focus:ring-[#1DB954]/40" style={{background:'linear-gradient(145deg,rgba(0,255,170,0.08),rgba(0,255,255,0.05))', border:'1px solid rgba(0,255,170,0.25)'}}>
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity" style={{background:'linear-gradient(145deg,rgba(0,255,170,0.20),rgba(0,255,255,0.12))'}} />
                  <div className="relative flex items-center gap-3">
                    <SpotifyIcon size={30} />
                    <span className="text-[#1DB954]">{isLoading && authMethod==='social' ? 'Connecting…' : 'Connect with Spotify'}</span>
                  </div>
                </button>
                <div className="flex gap-4 w-full mt-4">
                  <button disabled={isLoading && authMethod==='social'} onClick={()=>handleSocialLogin('soundcloud')} className="flex-1 h-12 rounded-md text-sm font-medium flex items-center justify-center gap-2 border transition-colors focus:outline-none focus:ring-1 focus:ring-[#FF5500]/40" style={{background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.15)'}}>
                    <SoundCloudIcon size={24} />
                    <span className="text[rgba(255,255,255,0.85)]">SoundCloud</span>
                  </button>
                  <button disabled={isLoading && authMethod==='social'} onClick={()=>handleSocialLogin('applemusic')} className="flex-1 h-12 rounded-md text-sm font-medium flex items-center justify-center gap-2 border transition-colors focus:outline-none focus:ring-1 focus:ring-[#FA233B]/40" style={{background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.15)'}}>
                    <AppleMusicIcon size={24} />
                    <span className="text[rgba(255,255,255,0.85)]">Apple Music</span>
                  </button>
                </div>
                <div className="flex items-center gap-4 my-6">
                  <div className="flex-1 h-px bg[rgba(255,255,255,0.12)]" />
                  <span className="px-4 py-1 rounded-sm text-[11px] tracking-widest font-semibold" style={{background:'#101620', color:'rgba(255,255,255,0.65)', letterSpacing:'0.15em'}}>or</span>
                  <div className="flex-1 h-px bg[rgba(255,255,255,0.12)]" />
                </div>
                {!magicLinkSent ? (
                  <div className="space-y-4 w-full">
                    <div className="relative">
                      <input type="email" value={email} onChange={(e)=>{setEmail(e.target.value); setUserExists(null);}} placeholder="youremail@email.com" className="w-full h-12 rounded-md px-4 text-sm bg-[#0F141D] border border-[rgba(255,255,255,0.15)] focus:outline-none focus:border-[rgba(0,255,255,0.55)] placeholder:text-[rgba(255,255,255,0.35)]" />
                    </div>
                    {userExists === true ? (
                      <div className="text-center text-[#00FFFF] text-sm">Logging you in…</div>
                    ) : (
                      <button onClick={handleMagicLogin} disabled={isLoading || !email || isCheckingUser} className="group relative w-full h-12 rounded-md font-medium text-sm flex items-center justify-center overflow-hidden disabled:opacity-60" style={{background: email? 'linear-gradient(125deg,#01202A,#01131A)' : 'linear-gradient(120deg,rgba(0,255,255,0.05),rgba(255,0,204,0.05))', border:'1px solid rgba(0,255,255,0.25)'}}>
                        <div className="absolute inset-0 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity" style={{background:'linear-gradient(125deg,rgba(0,255,255,0.18),rgba(255,0,204,0.15))'}} />
                        <div className="relative flex items-center gap-2">
                          <span style={{color: email? '#00E8FF':'rgba(255,255,255,0.55)'}}>{isCheckingUser ? 'Checking…' : isLoading && authMethod==='magic' ? 'Sending…' : 'Continue with Email'}</span>
                        </div>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4 text-center">
                    <div className="w-14 h-14 rounded-full mx-auto" style={{background:'linear-gradient(145deg,rgba(0,255,255,0.35),rgba(255,0,204,0.35))'}} />
                    <div className="space-y-1">
                      <h4 className="font-semibold text-[#00FFFF]">Confirmation email sent!</h4>
                      <p className="text-sm text[rgba(255,255,255,0.75)]">Check your email ({email}) and click the link.</p>
                    </div>
                  </div>
                )}
                <div className="pt-10 flex flex-col items-center gap-3 w-full text-[11px] font-medium tracking-wide">
                  <div className="flex gap-8 flex-wrap items-center justify-center text-[rgba(255,255,255,0.65)]">
                    <span className="hover:text-[#00FFFF] transition-colors cursor-default">⚡ Curated For You</span>
                    <span className="hover:text-[#FF00CC] transition-colors cursor-default">🎧 Your Live Music Hub</span>
                  </div>
                  <div className="text-[rgba(255,255,255,0.45)] flex items-center gap-2">⚡ <span>Join 50K+ Music Explorers</span></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

