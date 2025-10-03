import React from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import UserProfileButton from './UserProfileButton';
import styles from '../styles/DashboardPage.module.css';

// Unified AppLayout: provides top header + tabs across dashboard, music taste, favourites
const AppLayout = ({ children }) => {
  const router = useRouter();
  const { pathname } = router;

  // Respect ?theme=light like the snapshot for quick QA across authenticated pages
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('theme');
    const root = document.documentElement;
    if (t === 'light' || t === 'white') root.setAttribute('data-theme', 'white');
    else root.removeAttribute('data-theme');
  }, []);

  // Expose a lightweight runtime version stamp for quick visual confirmation of what build is deployed.
  const versionStamp = React.useMemo(() => {
    if (typeof window === 'undefined') return '';
    // Optionally pull from a global injected at build; fallback to timestamp
    return window.__TIKO_BUILD || process.env.NEXT_PUBLIC_BUILD_ID || '';
  }, []);

  return (
    <div className={styles.pageContainer}>
      <Head>
        <title>TIKO - Your Music Universe</title>
        <meta name="description" content="Your personalized EDM event discovery platform" />
  {/* Google Maps script removed here to prevent duplicate loads. Now loaded once in _document.js */}
      </Head>

      <header className={styles.mainHeader}>
        <div className={styles.headerContent}>
          <div className={styles.logoSection}>
            <div style={{display:'inline-flex', alignItems:'center', gap:8}}>
              <span aria-hidden style={{width:22,height:22,borderRadius:10,boxShadow:'0 6px 22px rgba(0,0,0,0.35), inset 0 0 18px rgba(0,255,255,0.25)', background:'radial-gradient(100% 100% at 30% 30%, rgba(0,255,255,0.95) 0%, rgba(139,92,246,0.8) 55%, rgba(255,0,204,0.85) 100%)'}} />
              <h1 className={styles.mainLogo} style={{margin:0}}>TIKO</h1>
              {versionStamp && (
                <span style={{
                  marginLeft:8,
                  fontSize:11,
                  padding:'2px 6px',
                  borderRadius:6,
                  background:'rgba(255,255,255,0.08)',
                  color:'#90e0ff',
                  letterSpacing:0.5,
                  fontWeight:500,
                  border:'1px solid rgba(255,255,255,0.15)'
                }} title="Runtime build identifier (helps confirm what version is deployed)">
                  {versionStamp}
                </span>
              )}
            </div>
            <p className={styles.platformSubtitle}>Your personalized EDM event discovery platform</p>
          </div>
        </div>
        <div className={styles.headerRow}>
          {/* Left spacer to ensure tabs are mathematically centered between equal columns */}
          <div className={styles.headerSpacer} aria-hidden="true" />
          <nav className={styles.tabNavigation} aria-label="Primary">
            <Link href="/users/dashboard" legacyBehavior>
              <a className={`${styles.tabButton} ${pathname === '/users/dashboard' ? styles.activeTabButton : ''}`}>Events</a>
            </Link>
            <Link href="/music-taste" legacyBehavior>
              <a className={`${styles.tabButton} ${pathname === '/music-taste' ? styles.activeTabButton : ''}`}>Music Taste</a>
            </Link>
            <Link href="/users/profile" legacyBehavior>
              <a className={`${styles.tabButton} ${pathname === '/users/profile' ? styles.activeTabButton : ''}`}>Profile</a>
            </Link>
          </nav>
          <div className={styles.profileSection}>
            <UserProfileButton />
          </div>
        </div>
      </header>

      <main className={styles.tabContentArea}>
        {children}
      </main>
    </div>
  );
};

export default AppLayout;
