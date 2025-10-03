// pages/dashboard.js - TIKO Master Plan Implementation
// 🎯 Complete authentication flow with onboarding integration
import React, { useState, useEffect } from 'react';
import { useSession, signIn } from 'next-auth/react';
import { useRouter } from 'next/router';
import AppLayout from '../components/AppLayout';
import EnhancedPersonalizedDashboard from '@/components/EnhancedPersonalizedDashboard';
// For unauthenticated users, render the full TIKO snapshot UI so all elements are visible without login friction
import TikoSnapshot from './users/dashboard-sample';
import TasteCollectionProgress from '../components/TasteCollectionProgress';
import Head from 'next/head';

const DashboardPage = () => {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [dashboardStatus, setDashboardStatus] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const checkDashboardStatus = async () => {
      if (status === 'loading') return;
      
      if (!session) {
        // Unauthenticated users: Show Spotify sign-in
        setDashboardStatus({ authenticated: false });
        setLoading(false);
        try { console.log('[Dashboard] unauthenticated -> rendering snapshot path (version:', window.__TIKO_BUILD, ')'); } catch {}
        return;
      }

      try {
        // Check user's dashboard status
  const response = await fetch('/api/user/dashboard-status');
        const data = await response.json();
        setDashboardStatus(data);
        
        // If first-time user, redirect to dedicated onboarding page
        if (data.isFirstLogin && data.authenticated) {
          router.push('/onboarding');
          return;
        }
        
        setLoading(false);
        try { console.log('[Dashboard] authenticated -> personalized dashboard (version:', window.__TIKO_BUILD, ')'); } catch {}
      } catch (error) {
        console.error('Dashboard status check failed:', error);
        setDashboardStatus({ authenticated: !!session, error: true });
        setLoading(false);
      }
    };

    checkDashboardStatus();
  }, [session, status, router]);

  // Loading state
  if (loading || status === 'loading') {
    return (
      <div style={{ 
        display: 'flex', 
        justifyContent: 'center', 
        alignItems: 'center', 
        height: '100vh',
        background: 'linear-gradient(135deg, #0a0a0f 0%, #1a1a2e 50%, #16213e 100%)',
        color: '#fff'
      }}>
        <div>Loading TIKO...</div>
      </div>
    );
  }

  // Small wrapper to force dark mode class on <html> to match the requested black theme
  const DarkWrapper = ({ children }) => {
    useEffect(() => {
      if (typeof document !== 'undefined') {
        document.documentElement.classList.add('dark');
      }
      return () => {
        if (typeof document !== 'undefined') {
          document.documentElement.classList.remove('dark');
        }
      };
    }, []);
    return children;
  };

  // Unauthenticated users: show the full snapshot UI (retains all elements) instead of a sign-in hero
  if (!dashboardStatus?.authenticated) {
    return (
      <>
        <Head>
          <title>TIKO - Events Matching Your Vibe</title>
          <meta name="description" content="Explore the full TIKO UI snapshot without signing in" />
        </Head>
        <DarkWrapper>
          <TikoSnapshot />
        </DarkWrapper>
      </>
    );
  }

  // Authenticated users with completed onboarding: Show main dashboard
  return (
    <AppLayout>
      <EnhancedPersonalizedDashboard />
    </AppLayout>
  );
};

export default DashboardPage;
