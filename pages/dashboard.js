// pages/dashboard.js - TIKO Master Plan Implementation
// 🎯 Complete authentication flow with onboarding integration
// Unified Single Page: always render the provided mobile redesign login/entry page.
// Regardless of authentication state, we purposely do NOT branch to any personalized dashboard yet.
// This keeps the experience in the exact single-page mode requested.

import React, { useEffect } from 'react';
import Head from 'next/head';
import { LoginPage } from './users/dashboard-sample';

const UnifiedEntry = () => {
  // Force dark theme for consistency with provided design.
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('dark');
      return () => document.documentElement.classList.remove('dark');
    }
  }, []);

  return (
    <>
      <Head>
        <title>TIKO</title>
        <meta name="description" content="Sync Your Sound. Unlock Your Vibe." />
      </Head>
      <div data-tiko-view="unified-login" data-build={typeof window !== 'undefined' ? window.__TIKO_BUILD : ''}>
        <LoginPage onLogin={() => { /* Intentionally no navigation; unified mode */ }} />
      </div>
    </>
  );
};

export default UnifiedEntry;
