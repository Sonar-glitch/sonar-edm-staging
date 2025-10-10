import React from "react";
// Global error boundary to surface runtime render crashes (previous silent React #31 style issues)
class GlobalErrorBoundary extends React.Component { 
  constructor(props){ super(props); this.state = { hasError:false, err:null }; }
  static getDerivedStateFromError(err){ return { hasError:true, err }; }
  componentDidCatch(err,info){ console.error('GlobalErrorBoundary caught', err, info); }
  render(){
    if (this.state.hasError){
      return <div style={{padding:'2rem', color:'#fff', background:'#1a1a1f', fontFamily:'sans-serif'}}>
        <h2 style={{fontSize:'1.25rem', fontWeight:600, marginBottom:'0.5rem'}}>App Error</h2>
        <div style={{fontSize:'0.8rem', opacity:0.8, whiteSpace:'pre-wrap'}}>{this.state.err?.message || 'Unknown error'}</div>
        <button onClick={()=>{ this.setState({ hasError:false, err:null }); if (typeof window!=='undefined') window.location.reload(); }} style={{marginTop:'1rem', background:'linear-gradient(90deg,#06f,#a0f)', border:'none', color:'#fff', padding:'6px 14px', borderRadius:8, cursor:'pointer'}}>Reload</button>
      </div>;
    }
    return this.props.children;
  }
}
import { SessionProvider, useSession } from "next-auth/react";
import LocationProvider from "../components/LocationProvider";
import { useRouter } from "next/router";
import { useEffect } from "react";
import "../styles/globals.css";
import { ThemeProvider } from "../contexts/ThemeContext";

// Component to handle protected routes and redirects
function Auth({ children, requiredAuth }) {
  const { data: session, status } = useSession();
  const router = useRouter();
  const isUser = !!session?.user;
  const loading = status === "loading";
  const currentPath = router.pathname;

  useEffect(() => {
    // Only run on client side
    if (typeof window === "undefined") return;

    // Defense-in-depth: block any /users/* route on client when unauthenticated
    // even if a page forgot to set Component.auth. SSR also enforces this.
    if (!isUser && !loading && currentPath.startsWith('/users')) {
      const cb = encodeURIComponent(currentPath);
      router.push(`/?callbackUrl=${cb}`);
      return;
    }

    // If authentication is required but user is not logged in, redirect to login
    if (requiredAuth && !loading && !isUser) {
      router.push("/");
      return;
    }

    // If user is logged in and on the root path, redirect to dashboard
    if (isUser && currentPath === "/") {
      router.push("/users/dashboard");
      return;
    }

    // If user is logged in and on the music-taste path, allow access
    if (isUser && currentPath.includes("/users/music-taste")) {
      return;
    }

    // If user is logged in and on any other path, allow access
    if (isUser) {
      return;
    }
  }, [isUser, loading, requiredAuth, router, currentPath]);

  // Show loading state while checking authentication
  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ background: 'var(--app-page-bg)', color: 'var(--text-dark)' }}>
        <div className="w-12 h-12 border-t-4 rounded-full animate-spin" style={{ borderColor: 'var(--dm-interactive)' }}></div>
      </div>
    );
  }

  // If authentication is required and user is not logged in, show nothing
  if (requiredAuth && !isUser) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ background: 'var(--app-page-bg)', color: 'var(--text-dark)' }}>
        <div className="w-12 h-12 border-t-4 rounded-full animate-spin" style={{ borderColor: 'var(--dm-interactive)' }}></div>
      </div>
    );
  }

  // If we get here, show the page
  return children;
}

function MyApp({ Component, pageProps: { session, ...pageProps } }) {
  // Check if the page requires authentication
  const requiredAuth = Component.auth?.requiredAuth;

  // Client-side safety shim: ensure global React exists for any legacy/classic-runtime chunks
  // This avoids ReferenceError: React is not defined in rare cases where a bundle expects React global.
  if (typeof window !== "undefined" && !window.React) {
    // Assign once; do not overwrite if already present
    window.React = React;
    // Inject a runtime build identifier (timestamp + short random) for visual + console verification.
    if (!window.__TIKO_BUILD) {
      const ts = new Date().toISOString().replace(/[-:T.Z]/g,'').slice(0,12); // yyyymmddhhmm
      const rand = Math.random().toString(36).slice(2,6);
      window.__TIKO_BUILD = `${ts}-${rand}`;
      try {
        console.log('%cTIKO Build','background:linear-gradient(90deg,#06f,#a0f);color:#fff;padding:2px 8px;border-radius:4px',window.__TIKO_BUILD);
      } catch {}
    }
  }

  return (
    <SessionProvider session={session}>
      <ThemeProvider>
        <LocationProvider>
          <GlobalErrorBoundary>
            {requiredAuth ? (
              <Auth requiredAuth={requiredAuth}>
                <Component {...pageProps} />
              </Auth>
            ) : (
              <Component {...pageProps} />
            )}
          </GlobalErrorBoundary>
        </LocationProvider>
      </ThemeProvider>
    </SessionProvider>
  );
}

export default MyApp;
