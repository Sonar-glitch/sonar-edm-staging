// Self-contained snapshot page for TIKO-style dashboard/login prototype
// Route: /users/dashboard-sample
// Notes:
// - Uses minimal in-file UI primitives (Card/Badge/Button/Tabs/Input) and icon stubs
// - Provides a small localStorage-backed useKV hook
// - Avoids external deps so it compiles in this repo without additional installs
// - Pure JS (no TypeScript) for compatibility with current project setup

import React, { useState, useEffect, useContext } from 'react';
import Orb from '../../components/Orb';
import { signIn } from 'next-auth/react';

// ---------- tiny helpers ----------
const cn = (...xs) => xs.filter(Boolean).join(' ');

// ---------- minimal UI primitives ----------
const Card = ({ className = '', children }) => (
  <div className={cn('rounded-2xl border border-gray-200 dark:border-[rgba(255,255,255,0.12)] bg-white dark:bg-[#0B0B12] dark:text-white', className)}>{children}</div>
);
const CardHeader = ({ className = '', children }) => (
  <div className={cn('p-4', className)}>{children}</div>
);
const CardContent = ({ className = '', children }) => (
  <div className={cn('p-4', className)}>{children}</div>
);
const CardTitle = ({ className = '', children }) => (
  <h3 className={cn('text-lg font-semibold', className)}>{children}</h3>
);
const Badge = ({ className = '', children }) => (
  <span className={cn('inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border border-gray-200 dark:border-[rgba(255,255,255,0.12)]', className)}>{children}</span>
);
const Button = ({ className = '', variant, size, children, ...props }) => (
  <button
    className={cn(
      'inline-flex items-center justify-center rounded-md border px-3 py-2 text-sm font-medium transition-colors',
      variant === 'outline'
        ? 'bg-transparent border-gray-300 dark:border-[rgba(255,255,255,0.16)] text-inherit'
        : 'bg-[#111827] text-white border-[#111827] hover:opacity-90',
      className
    )}
    {...props}
  >
    {children}
  </button>
);
const Label = (props) => <label {...props} />;
const Input = ({ className = '', ...props }) => (
  <input className={cn('border rounded-md px-3 py-2 w-full border-gray-300 dark:border-[rgba(255,255,255,0.16)] bg-white dark:bg-[#131322] text-inherit', className)} {...props} />
);

// ---------- very small Tabs implementation ----------
const TabsContext = React.createContext(null);
function Tabs({ defaultValue, children }) {
  const [value, setValue] = useState(defaultValue);
  return <TabsContext.Provider value={{ value, setValue }}>{children}</TabsContext.Provider>;
}
function TabsList({ className = '', children }) {
  return <div className={cn('flex w-full gap-2', className)}>{children}</div>;
}
function TabsTrigger({ value, className = '', children, ...props }) {
  const ctx = useContext(TabsContext);
  const active = ctx?.value === value;
  import { signIn, useSession } from 'next-auth/react';
  import { useRouter } from 'next/router';
  return (
    <button
      data-state={active ? 'active' : 'inactive'}
      onClick={() => ctx?.setValue(value)}
      className={cn(
        'px-3 py-2 rounded-md border text-sm',
    const { data: session, status } = useSession();
    const router = useRouter();
    // If already authed, route away (prevents bounce back)
    useEffect(() => {
      if (status === 'authenticated' && session?.user) {
        router.replace('/users/dashboard');
      }
    }, [status, session, router]);
        active
          ? 'bg-[rgba(0,255,255,0.12)] border-[rgba(0,255,255,0.25)] text-[#00FFFF]'
          : 'bg-transparent border-gray-300 dark:border-[rgba(255,255,255,0.16)]',
        className
      )}
      {...props}
    >
      {children}
    </button>
      if (service === 'spotify') {
        setIsLoading(true);
        setAuthMethod('social');
        // Leverage next-auth; rely on callback URL default or root redirect then our effect.
        await signIn('spotify', { callbackUrl: '/users/dashboard' });
        return; // further UI handled by redirect
      }
      // Placeholder for other providers until configured
      setIsLoading(true); setAuthMethod('social'); await new Promise(r=>setTimeout(r,900)); setIsLoading(false); onLogin();
  return <div className={className}>{children}</div>;
}

// ---------- icon stubs (simple colored squares sized via `size`) ----------
const makeIcon = (label) => ({ size = 16, className = '' }) => (
  <span
    aria-label={label}
    className={cn('inline-block align-middle', className)}
    style={{ width: size, height: size, background: 'currentColor', borderRadius: 3 }}
  />
);
const Music = makeIcon('Music');
const Calendar = makeIcon('Calendar');
const MapPin = makeIcon('MapPin');
const TrendingUp = makeIcon('TrendingUp');
const Volume2 = makeIcon('Volume2');
const Zap = makeIcon('Zap');
const Heart = makeIcon('Heart');
const Clock = makeIcon('Clock');
const Users = makeIcon('Users');
const Star = makeIcon('Star');
const Fire = makeIcon('Fire');
const Waveform = makeIcon('Waveform');
const Radio = makeIcon('Radio');
const Dot = makeIcon('Dot');
const Activity = makeIcon('Activity');
const Sliders = makeIcon('Sliders');
const Plus = makeIcon('Plus');
const Minus = makeIcon('Minus');
const ArrowCounterClockwise = makeIcon('ArrowCounterClockwise');
const CloudArrowDown = makeIcon('CloudArrowDown');
const CheckCircle = makeIcon('CheckCircle');
const XCircle = makeIcon('XCircle');
const SpinnerGap = makeIcon('SpinnerGap');
const Play = makeIcon('Play');
const Headphones = makeIcon('Headphones');
const Timer = makeIcon('Timer');
const ChartLine = makeIcon('ChartLine');
const LinkSimple = makeIcon('LinkSimple');
const MagnifyingGlass = makeIcon('MagnifyingGlass');
const BookmarkSimple = makeIcon('BookmarkSimple');
const PaperPlaneTilt = makeIcon('PaperPlaneTilt');
const Globe = makeIcon('Globe');
const CaretDown = makeIcon('CaretDown');
const CaretRight = makeIcon('CaretRight');

// ---------- holo mini logo ----------
const HoloMiniLogo = ({ size = 24, className = '' }) => (
  <div
    className={cn('rounded-xl shadow-md flex items-center justify-center select-none', className)}
    style={{
      width: size,
      height: size,
      background:
        'radial-gradient(100% 100% at 30% 30%, rgba(0,255,255,0.95) 0%, rgba(139,92,246,0.8) 55%, rgba(255,0,204,0.85) 100%)',
      boxShadow: '0 6px 22px rgba(0,0,0,0.35), inset 0 0 18px rgba(0,255,255,0.25)'
    }}
    aria-hidden
  >
    <span style={{ fontSize: size * 0.5, color: '#0B0B12', fontWeight: 800, lineHeight: 1 }}>♪</span>
  </div>
);

// ---------- tiny replacement for @github/spark/hooks useKV ----------
function useKV(key, initialValue) {
  const [val, setVal] = useState(() => {
    if (typeof window === 'undefined') return initialValue;
    try {
      const raw = window.localStorage.getItem(key);
      return raw != null ? JSON.parse(raw) : initialValue;
    } catch {
      return initialValue;
    }
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }, [key, val]);
  return [val, setVal];
}

// (Legacy Orb placeholder removed – real shader Orb imported from components/Orb)

// Respect ?theme=light by toggling data-theme on root for snapshot review
function ThemeQueryEffect() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('theme');
    const root = document.documentElement;
    if (t === 'light' || t === 'white') {
      root.setAttribute('data-theme', 'white');
    } else {
      root.removeAttribute('data-theme');
    }
  }, []);
  return null;
}

// ---------- Login Page (exported for unified public view) ----------
export const LoginPage = ({ onLogin }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [authMethod, setAuthMethod] = useState(null); // 'social' | 'magic'
  const [email, setEmail] = useState('');
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [userExists, setUserExists] = useState(null);
  const [isCheckingUser, setIsCheckingUser] = useState(false);

  // Real social login: Spotify uses next-auth provider; others remain simulated placeholders.
  const handleSocialLogin = async (service) => {
    setIsLoading(true);
    setAuthMethod('social');
    try {
      if (service === 'spotify') {
        // Redirect to next-auth sign in. This will leave page; no need to call onLogin here.
        await signIn('spotify');
        return;
      }
      // Placeholder delay for non-configured providers
      await new Promise((r) => setTimeout(r, 900));
      onLogin && onLogin();
    } finally {
      setIsLoading(false);
    }
  };

  const checkUserExists = async (addr) => {
    setIsCheckingUser(true);
    await new Promise((r) => setTimeout(r, 600));
    const cachedUser = typeof window !== 'undefined' ? window.localStorage.getItem(`user-${addr}`) : null;
    const exists = !!cachedUser;
    setUserExists(exists);
    setIsCheckingUser(false);
    if (exists) setTimeout(() => onLogin(), 400);
    return exists;
  };

  const handleMagicLogin = async () => {
    if (!email) return;
    const exists = await checkUserExists(email);
    if (exists) return;
    setIsLoading(true);
    setAuthMethod('magic');
    await new Promise((r) => setTimeout(r, 900));
    setIsLoading(false);
    setMagicLinkSent(true);
    setTimeout(() => {
      try {
        window.localStorage.setItem(
          `user-${email}`,
          JSON.stringify({ email, createdAt: new Date().toISOString(), isNew: true })
        );
      } catch {}
      onLogin();
          // apply theme from query if present
          ThemeQueryEffect();
    }, 2000);
  };

  // Brand SVG icons (authentic minimal shapes – avoids external dependencies)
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
      {/* Aurora background layers from design system */}
      <div className="aurora-layer aurora-layer-1" />
      <div className="aurora-layer aurora-layer-2" />
      <div className="aurora-layer aurora-layer-3" />
      <div className="aurora-layer aurora-layer-4" />
      <div className="relative z-10 w-full max-w-xl mx-4">
        {/* Gradient border wrapper */}
        <div className="p-[2px] rounded-2xl" style={{background:'linear-gradient(140deg,rgba(0,255,255,0.55),rgba(255,0,204,0.45) 55%,rgba(0,255,255,0.35))', boxShadow:'0 0 32px -8px rgba(255,0,204,0.35), 0 0 24px -6px rgba(0,255,255,0.35)'}}>
          <div className="rounded-[18px] bg-[#0B0F17] relative overflow-hidden" style={{boxShadow:'inset 0 0 24px rgba(0,255,255,0.07), inset 0 0 32px rgba(255,0,204,0.05)'}}>
            <div className="pt-10 px-10 pb-10 flex flex-col items-center" data-login-surface>
              {/* Orb shader (authentic design system) */}
              <div className="relative mb-6 orb-container" style={{ width: '268px', height: '268px' }}> {/* 20% larger vs prior 224px */}
                <Orb hue={20} hoverIntensity={0.3} rotateOnHover />
                <h1 className="absolute inset-0 flex items-center justify-center text-6xl font-black tracking-tight select-none tiko-gradient-text">TIKO</h1>
              </div>
              <div className="text-center space-y-4 w-full">
                <div className="space-y-3">
                  <p className="text-[#00E8FF] text-xl font-semibold tracking-wide">Sync Your Sound. Unlock Your Vibe.</p>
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
                {/* Spotify Button */}
                <button disabled={isLoading && authMethod==='social'} onClick={()=>handleSocialLogin('spotify')} className="group relative w-full h-14 mt-4 rounded-lg font-medium tracking-wide text-[15px] flex items-center justify-center overflow-hidden focus:outline-none focus:ring-2 focus:ring-[#1DB954]/40" style={{background:'linear-gradient(145deg,rgba(0,255,170,0.08),rgba(0,255,255,0.05))', border:'1px solid rgba(0,255,170,0.25)'}}>
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity" style={{background:'linear-gradient(145deg,rgba(0,255,170,0.20),rgba(0,255,255,0.12))'}} />
                  <div className="relative flex items-center gap-3">
                    <SpotifyIcon size={30} />
                    <span className="text-[#1DB954]">{isLoading && authMethod==='social' ? 'Connecting…' : 'Connect with Spotify'}</span>
                  </div>
                </button>
                {/* Secondary Providers */}
                <div className="flex gap-4 w-full mt-4">
                  <button disabled={isLoading && authMethod==='social'} onClick={()=>handleSocialLogin('soundcloud')} className="flex-1 h-12 rounded-md text-sm font-medium flex items-center justify-center gap-2 border transition-colors focus:outline-none focus:ring-1 focus:ring-[#FF5500]/40" style={{background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.15)'}}>
                    <SoundCloudIcon size={24} />
                    <span className="text-[rgba(255,255,255,0.85)]">SoundCloud</span>
                  </button>
                  <button disabled={isLoading && authMethod==='social'} onClick={()=>handleSocialLogin('applemusic')} className="flex-1 h-12 rounded-md text-sm font-medium flex items-center justify-center gap-2 border transition-colors focus:outline-none focus:ring-1 focus:ring-[#FA233B]/40" style={{background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.15)'}}>
                    <AppleMusicIcon size={24} />
                    <span className="text-[rgba(255,255,255,0.85)]">Apple Music</span>
                  </button>
                </div>
                {/* Divider */}
                <div className="flex items-center gap-4 my-6">
                  <div className="flex-1 h-px bg-[rgba(255,255,255,0.12)]" />
                  <span className="px-4 py-1 rounded-sm text-[11px] tracking-widest font-semibold" style={{background:'#101620', color:'rgba(255,255,255,0.65)', letterSpacing:'0.15em'}}>or</span>
                  <div className="flex-1 h-px bg-[rgba(255,255,255,0.12)]" />
                </div>
                {/* Email section */}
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
                      <p className="text-sm text-[rgba(255,255,255,0.75)]">Check your email ({email}) and click the link.</p>
                    </div>
                  </div>
                )}
                {/* Footer micro-links */}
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
};

// ---------- App (dashboard snapshot) ----------
function App() {
  // top-level state
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentLocation, setCurrentLocation] = useKV('user-location', 'Toronto, ON');
  const [isDarkMode, setIsDarkMode] = useKV('theme-mode', true);
  const [activeFilters, setActiveFilters] = useState(['all']);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSections, setExpandedSections] = useState({ 'must-see': true, tonight: true, 'coming-soon': false });

  const [expandedProfileSections, setExpandedProfileSections] = useState({
    'account-settings': false,
    'venue-preferences': false,
    'genre-preferences': false,
    'favorite-artists': false,
    'sound-profile': false
  });

  const [userProfile] = useKV('user-profile', {
    email: 'you@spotify.com',
    username: 'musiclover2024',
    fromService: 'Spotify'
  });

  const [userPreferences, setUserPreferences] = useKV('user-preferences', {
    venueTypes: [
      { type: 'Club', selected: true, category: 'venue' },
      { type: 'Bar', selected: true, category: 'venue' },
      { type: 'Warehouse', selected: false, category: 'venue' },
      { type: 'Concert Hall', selected: true, category: 'venue' },
      { type: 'Outdoor Venue', selected: false, category: 'venue' },
      { type: 'Rooftop', selected: true, category: 'venue' },
      { type: 'Underground', selected: false, category: 'venue' },
      { type: 'Beachside', selected: false, category: 'venue' },
      { type: 'Arena', selected: false, category: 'venue' },
      // event types
      { type: 'Rave', selected: true, category: 'event-type' },
      { type: 'Concert', selected: true, category: 'event-type' },
      { type: 'Festival', selected: true, category: 'event-type' },
      { type: 'DJ Set', selected: true, category: 'event-type' },
      { type: 'Live Performance', selected: false, category: 'event-type' },
      { type: 'Open Air', selected: false, category: 'event-type' },
      { type: 'Pool Party', selected: false, category: 'event-type' },
      { type: 'Intimate Session', selected: false, category: 'event-type' },
      { type: 'Silent Disco', selected: false, category: 'event-type' }
    ],
    maxDistance: 25,
    selectedTopArtists: [
      { name: 'ARTBAT', selected: true, fromService: 'Spotify' },
      { name: 'Hayden James', selected: false, fromService: 'Spotify' },
      { name: 'Lane 8', selected: true, fromService: 'Spotify' },
      { name: 'Boris Brejcha', selected: false, fromService: 'Spotify' },
      { name: 'Amelie Lens', selected: true },
      { name: 'Charlotte de Witte', selected: false },
      { name: 'Maceo Plex', selected: false },
      { name: 'Tale Of Us', selected: true }
    ]
  });

  const [musicProfile, setMusicProfile] = useKV('music-profile', {
    topGenres: [
      { name: 'Melodic Techno', percentage: 30 },
      { name: 'Progressive House', percentage: 25 },
      { name: 'Organic House', percentage: 20 },
      { name: 'Melodic House', percentage: 15 },
      { name: 'Deep House', percentage: 10 }
    ],
    soundCharacteristics: [
      { name: 'Energy', value: 81, description: 'High energetic and intense music', icon: Zap },
      { name: 'Danceability', value: 82, description: 'How suitable your music is for dancing', icon: Users },
      { name: 'Positivity', value: 50, description: 'The mood of positivity conveyed by tracks', icon: Heart },
      { name: 'Acoustic', value: 30, description: 'How acoustic vs electronic your music is', icon: Volume2 }
    ],
    seasonalVibes: [
      { season: 'Spring', genre: 'Progressive House', description: 'Fresh beats & uplifting vibes' },
      { season: 'Summer', genre: 'Tech House', description: 'High energy, open air sounds', current: true },
      { season: 'Fall', genre: 'Organic House', description: 'Deep House, Organic House' },
      { season: 'Winter', genre: 'Deep House', description: 'Deep Techno, Ambient Techno' }
    ],
    streamingServices: [
      { id: 'spotify', name: 'Spotify', connected: true, lastSync: '2 minutes ago', tracksAnalyzed: 1247, icon: '🎵', color: '#1DB954', status: 'connected' },
      { id: 'applemusic', name: 'Apple Music', connected: false, lastSync: 'Never', tracksAnalyzed: 0, icon: '🍎', color: '#FA233B', status: 'disconnected' },
      { id: 'soundcloud', name: 'SoundCloud', connected: true, lastSync: '1 hour ago', tracksAnalyzed: 892, icon: '☁️', color: '#FF5500', status: 'connected' }
    ],
    listeningStats: {
      totalMinutes: 12847,
      topArtists: [
        { name: 'ARTBAT', playCount: 234, imageUrl: '' },
        { name: 'Hayden James', playCount: 198, imageUrl: '' },
        { name: 'Lane 8', playCount: 176, imageUrl: '' },
        { name: 'Boris Brejcha', playCount: 145, imageUrl: '' }
      ],
      recentTracks: [
        { name: 'For A Feeling', artist: 'ARTBAT', playedAt: '3 minutes ago', imageUrl: '' },
        { name: 'Something About You', artist: 'Hayden James', playedAt: '12 minutes ago', imageUrl: '' },
        { name: 'Brightest Lights', artist: 'Lane 8', playedAt: '18 minutes ago', imageUrl: '' }
      ],
      discoveryScore: 87
    }
  });

  const [events] = useKV('matched-events', [
    {
      id: '1',
      title: 'Polo & Pan - Americas Tour 2025',
      artist: 'Polo & Pan',
      date: 'Sep 4',
      time: '8:00 PM',
      venue: 'CODA',
      location: '798 Bathurst Street, Toronto, ON',
      vibeMatch: 82,
      genres: ['Future House', 'Progressive House'],
      price: 'TBA',
      attendees: 1200,
      capacity: 1500,
      vibe: 'high-energy',
      popularity: 92,
      isHot: true,
      category: 'international',
      features: ['Perfect vibe match', 'Features Polo & Pan, Tycho', 'Dance/Electronic & Witchstep vibes'],
      daysAway: 1,
      isSaved: false,
      eventType: 'Concert',
      venueType: 'Club'
    },
    {
      id: '2',
      title: 'Gui Boratto',
      artist: 'Gui Boratto',
      date: 'Sep 5',
      time: '8:00 PM',
      venue: 'CODA',
      location: '798 Bathurst Street, Toronto, ON',
      vibeMatch: 81,
      genres: ['Melodic Techno', 'Progressive House'],
      price: '$33.70',
      attendees: 800,
      capacity: 1200,
      vibe: 'underground',
      popularity: 88,
      isHot: false,
      category: 'international',
      features: ['Perfect vibe match', 'Dance/Electronic vibes'],
      daysAway: 1,
      isSaved: false,
      eventType: 'DJ Set',
      venueType: 'Club'
    },
    {
      id: '3',
      title: 'Prism Presents: 8th Annual White Party - a Lady Gaga After Party',
      artist: 'Various Artists',
      date: 'Sep 7',
      time: '8:00 PM',
      venue: 'The Opera House',
      location: '11 Polson Street, Toronto, ON',
      vibeMatch: 74,
      genres: ['Dance/Electronic', 'Pop'],
      price: 'TBA',
      attendees: 2800,
      capacity: 4500,
      vibe: 'mainstream',
      popularity: 96,
      isHot: true,
      category: 'national',
      features: ['Strong music compatibility', 'Dance/Electronic & Witchstep vibes'],
      daysAway: 1,
      isSaved: false,
      eventType: 'Rave',
      venueType: 'Concert Hall'
    }
  ]);

  // theme class toggle
  useEffect(() => {
    if (isDarkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [isDarkMode]);
  // Force dark theme when unauthenticated to match TIKO spec (no accidental white card)
  useEffect(() => {
    if (!isLoggedIn) setIsDarkMode(true);
  }, [isLoggedIn, setIsDarkMode]);

  const toggleFilter = (filter) => {
    if (filter === 'all') {
      setActiveFilters(['all']);
    } else {
      setActiveFilters((prev) => {
        const filtered = prev.filter((f) => f !== 'all');
        if (filtered.includes(filter)) {
          const next = filtered.filter((f) => f !== filter);
          return next.length === 0 ? ['all'] : next;
        }
        return [...filtered, filter];
      });
    }
  };

  const groupEventsByTime = (arr) => {
    const tomorrow = arr.filter((e) => e.daysAway === 1);
    const thisWeekend = arr.filter((e) => e.daysAway > 1 && e.daysAway <= 7);
    const later = arr.filter((e) => e.daysAway > 7);
    return { tomorrow, thisWeekend, later };
  };

  const filteredEvents = (events || []).filter((event) => {
    const q = searchQuery.toLowerCase();
    const matches =
      event.title.toLowerCase().includes(q) ||
      event.artist.toLowerCase().includes(q) ||
      event.venue.toLowerCase().includes(q);
    if (!matches) return false;
    if (activeFilters.includes('all')) return true;
    const m = activeFilters.some((f) => {
      switch (f) {
        case 'favourites':
          return event.isSaved;
        case 'national':
          return event.category === 'national';
        case 'international':
          return event.category === 'international';
        case 'edm-only':
          return event.category === 'edm-only';
        default:
          return false;
      }
    });
    return m;
  });

  const { tomorrow, thisWeekend, later } = groupEventsByTime(filteredEvents);

  const calculateVibeMatch = (event, profile) => {
    let matchScore = 0;
    const userGenres = (profile.topGenres || []).map((g) => g.name.toLowerCase());
    const eventGenres = (event.genres || []).map((g) => g.toLowerCase());
    const genreMatches = eventGenres.filter((eg) => userGenres.some((ug) => ug.includes(eg.split(' ')[0]) || eg.includes(ug.split(' ')[0])));
    const genreScore = (genreMatches.length / Math.max(eventGenres.length, 1)) * 40;
    matchScore += genreScore;
    const soundCharScore = (profile.soundCharacteristics || []).reduce((acc, char) => {
      if (char.name === 'Energy' && event.vibe === 'high-energy') return acc + 10;
      if (char.name === 'Danceability' && ['rave', 'dj set'].includes((event.eventType || '').toLowerCase())) return acc + 10;
      if (char.name === 'Positivity' && event.vibe === 'mainstream') return acc + 5;
      if (char.name === 'Acoustic' && (event.eventType || '').toLowerCase().includes('live')) return acc + 5;
      return acc;
    }, 0);
    matchScore += soundCharScore;
    const venueMatch = (userPreferences.venueTypes || []).find((v) => v.type === event.venueType && v.selected);
    if (venueMatch) matchScore += 20;
    const eventTypeMatch = (userPreferences.venueTypes || []).find((v) => v.type === event.eventType && v.selected);
    if (eventTypeMatch) matchScore += 10;
    return Math.min(Math.round(matchScore), 100);
  };

  const EventCard = ({ event }) => {
    const realVibeMatch = calculateVibeMatch(event, musicProfile || { topGenres: [], soundCharacteristics: [] });
    const platforms = (musicProfile.streamingServices || []).filter((s) => s.connected).map((s) => ({ name: s.name }));
    const isToday = event.daysAway === 0;
    return (
      <Card className="rounded-2xl hover:shadow transition-all">
        <CardContent className="p-6">
          <div className="flex items-start justify-between gap-6">
            <div className="flex-1 space-y-3">
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-bold">{event.artist}</h3>
                {isToday && <Badge className="bg-red-100 text-red-600 border-0">Today</Badge>}
              </div>
              <div className="opacity-80 font-medium">{event.date} • {event.time} • {event.venue}</div>
              <div className="flex items-center gap-2">
                {event.genres.slice(0, 1).map((genre) => (
                  <Badge key={genre} className="bg-orange-100 text-orange-700 border-0">{genre}</Badge>
                ))}
                <div className="flex items-center gap-2">
                  {platforms.map((p, i) => (
                    <Badge key={i} className="bg-transparent border-0 font-semibold opacity-80">{p.name}</Badge>
                  ))}
                </div>
              </div>
              <div className="text-lg font-bold text-blue-600">{event.price === 'TBA' ? 'Free' : event.price}</div>
            </div>
            <div className="flex flex-col items-center">
              <div className="relative w-20 h-20">
                <svg width="80" height="80" className="-rotate-90">
                  <circle cx="40" cy="40" r="32" stroke="#E5E7EB" strokeWidth="6" fill="transparent" />
                  <circle cx="40" cy="40" r="32" strokeWidth="6" fill="transparent" strokeDasharray={`${(realVibeMatch / 100) * 201.06} 201.06`} className="stroke-pink-500 transition-all" strokeLinecap="round" />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="text-xl font-bold">{realVibeMatch}%</div>
                </div>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-3 mt-6">
            <Button variant="outline" className="rounded-full px-6">Interested</Button>
            <Button className="rounded-full px-6">Tickets</Button>
          </div>
        </CardContent>
      </Card>
    );
  };

  const toggleSection = (section) => setExpandedSections((p) => ({ ...p, [section]: !p[section] }));
  const toggleTheme = () => setIsDarkMode((v) => !v);

  // For unified mode we may want to only show the login hero.
  if (!isLoggedIn) return <LoginPage onLogin={() => setIsLoggedIn(true)} />;

  return (
    <div className={cn('min-h-screen transition-colors', isDarkMode ? 'dark bg-[#0B0B12] text-white' : 'bg-white text-[#111827]')}>
      {/* Header with holo mini logo and gradient brand */}
      <div className={cn('border-b sticky top-0 z-20', isDarkMode ? 'border-[rgba(255,255,255,0.12)] bg-[#0B0B12]/80 backdrop-blur' : 'border-gray-200 bg-white/80 backdrop-blur')}> 
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <HoloMiniLogo />
            <h1 className="text-xl font-black tracking-tight select-none" style={{
              background: 'linear-gradient(135deg, #00CFFF 0%, #8B5CF6 55%, #FF00CC 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent'
            }}>TIKO</h1>
            <p className="ml-2 text-sm font-semibold tracking-wide" style={{ color: '#00FFFF' }}>Sync Your Sound. Unlock Your Vibe.</p>
          </div>
          <div className="flex items-center gap-2 text-sm px-3 py-2 rounded-full border">
            <MapPin size={14} className="text-[#00FFFF]" />
            <span className="font-medium">{currentLocation}</span>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 pt-2 pb-6 space-y-4">
        <Tabs defaultValue="events">
          <TabsList className="grid grid-cols-3 h-12">
            <TabsTrigger value="events" className="text-sm px-2 py-3">
              <Music size={18} />
              <span className="ml-2">Events</span>
            </TabsTrigger>
            <TabsTrigger value="music-taste" className="text-sm px-2 py-3">
              <Headphones size={18} />
              <span className="ml-2">Music Taste</span>
            </TabsTrigger>
            <TabsTrigger value="profile" className="text-sm px-2 py-3">
              <Users size={18} />
              <span className="ml-2">Profile</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="events" className="space-y-4 mt-4">
            {/* Search */}
            <div className="relative">
              <Input placeholder="Search events, artists…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-12" />
              <div className="absolute left-4 top-1/2 -translate-y-1/2 opacity-60"><MagnifyingGlass size={18} /></div>
            </div>

            {/* Add Event CTA (compact) */}
            <Card className="rounded-2xl">
              <CardContent className="py-2 px-3 flex items-center justify-between min-h-0">
                <div className="flex-1 text-sm">
                  <span className="font-medium">Missing an event? </span>
                  <span className="opacity-75">Share the link.</span>
                </div>
                <Button className="rounded-full px-4 py-1 text-sm h-8">Add event</Button>
              </CardContent>
            </Card>

            {/* Filter tags */}
            <div className="flex gap-2 overflow-x-auto pb-2">
              {['favourites', 'my-submissions', 'national', 'international', 'edm-only'].map((f) => (
                <Button key={f} variant={activeFilters.includes(f) ? undefined : 'outline'} onClick={() => toggleFilter(f)} className="rounded-full px-4">
                  {f}
                </Button>
              ))}
            </div>

            {/* Events header */}
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-bold">Events Matching Your Vibe</h2>
              <Badge className="bg-green-100 text-green-700 border-0">Real Data</Badge>
            </div>

            {/* Must See */}
            {tomorrow.length > 0 && (
              <div className="space-y-4">
                <div className="rounded-2xl p-4 cursor-pointer" onClick={() => toggleSection('must-see')} style={{ background: 'linear-gradient(90deg, rgba(59,130,246,0.08), rgba(6,182,212,0.08))' }}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-bold">Must See</h3>
                    <div className="opacity-60">{expandedSections['must-see'] ? <CaretDown size={20} /> : <CaretRight size={20} />}</div>
                  </div>
                </div>
                {expandedSections['must-see'] && (
                  <div className="space-y-6">{tomorrow.map((e) => (<EventCard key={e.id} event={e} />))}</div>
                )}
              </div>
            )}

            {/* Tonight */}
            {thisWeekend.length > 0 && (
              <div className="space-y-4">
                <div className="rounded-2xl p-4 cursor-pointer" onClick={() => toggleSection('tonight')} style={{ background: 'linear-gradient(90deg, rgba(59,130,246,0.08), rgba(6,182,212,0.08))' }}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-bold">Tonight</h3>
                    <div className="opacity-60">{expandedSections['tonight'] ? <CaretDown size={20} /> : <CaretRight size={20} />}</div>
                  </div>
                </div>
                {expandedSections['tonight'] && (
                  <div className="space-y-6">{thisWeekend.map((e) => (<EventCard key={e.id} event={e} />))}</div>
                )}
              </div>
            )}

            {/* Coming Soon */}
            {later.length > 0 && (
              <div className="space-y-4">
                <div className="rounded-2xl p-4 cursor-pointer" onClick={() => toggleSection('coming-soon')} style={{ background: 'linear-gradient(90deg, rgba(59,130,246,0.08), rgba(6,182,212,0.08))' }}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-bold">Coming Soon</h3>
                    <div className="opacity-60">{expandedSections['coming-soon'] ? <CaretDown size={20} /> : <CaretRight size={20} />}</div>
                  </div>
                </div>
                {expandedSections['coming-soon'] && (
                  <div className="space-y-6">{later.map((e) => (<EventCard key={e.id} event={e} />))}</div>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent value="music-taste" className="space-y-4 mt-4">
            <h2 className="text-lg font-bold" style={{ color: '#00FFFF' }}>Your Music Taste & Preferences</h2>
            {/* Minimal placeholder content to keep snapshot small */}
            <Card>
              <CardContent>
                <div className="opacity-80">This snapshot focuses on the Events tab. Expand to wire real taste UI.</div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="profile" className="space-y-4 mt-4">
            <h2 className="text-lg font-bold" style={{ color: '#00FFFF' }}>Profile Settings</h2>
            <Card>
              <CardContent className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-6 h-6 rounded-lg" style={{ background: isDarkMode ? 'rgba(0,255,255,0.25)' : '#E5E7EB' }} />
                  <div>
                    <div className="font-medium">{isDarkMode ? 'Dark Theme' : 'Light Theme'}</div>
                    <div className="text-xs opacity-70">Current mode</div>
                  </div>
                </div>
                <Button variant="outline" onClick={toggleTheme} className="text-xs h-8">{isDarkMode ? 'Light' : 'Dark'}</Button>
              </CardContent>
            </Card>
          </TabsContent>

        </Tabs>
      </div>
    </div>
  );
}

export default App;
