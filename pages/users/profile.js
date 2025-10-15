import React, { useEffect, useState } from 'react';
import AppLayout from '@/components/AppLayout';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Image from 'next/image';
import Link from 'next/link';
import GenreRadarChart from '@/components/GenreRadarChart';
import styles from '@/styles/Profile.module.css';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';

export default function ProfilePage() {
  const { data: session, status, update: updateSession } = useSession();
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [services, setServices] = useState({ spotify: { connected: false }, appleMusic: { connected: false }, soundcloud: { connected: false } });
  const [tracksBySource, setTracksBySource] = useState({ spotify: 0, soundcloud: 0, appleMusic: 0, total: 0 });
  const [preferences, setPreferences] = useState(null);
  const [completion, setCompletion] = useState(0);
  const [showQuickEdit, setShowQuickEdit] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', email: '', image: '' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [saveOk, setSaveOk] = useState(false);

  // Redirect if not authenticated
  useEffect(() => {
    if (status === 'unauthenticated') {
      try {
        const cb = encodeURIComponent('/users/profile');
  router.replace(`/?callbackUrl=${cb}`);
      } catch {
  router.push('/');
      }
    }
  }, [status, router]);

  // Fetch user profile data
  useEffect(() => {
    if (status === 'authenticated') {
      fetchUserProfile();
      // Restore admin controls visibility on profile
      fetch('/api/admin/status').then(r=>r.json()).then(d=> setIsAdmin(!!d?.isAdmin)).catch(()=>setIsAdmin(false));
      // Fetch connected services
      fetch('/api/user/services-status').then(r=>r.json()).then(d=> {
        if (d?.services) setServices(d.services);
      }).catch(()=>{});
      // Fetch taste + tracks analyzed aggregates
      fetch('/api/user/cached-dashboard-data').then(r=>r.json()).then(d=>{
        try {
          const sp = d?.dataSources?.spotify?.tracksAnalyzed || 0;
          const sc = d?.dataSources?.soundstat?.tracksAnalyzed || 0;
          const am = d?.dataSources?.seasonal?.tracksAnalyzed ? 0 : 0; // Apple not wired yet
          const total = Math.max(0, sp) + Math.max(0, sc) + Math.max(0, am);
          setTracksBySource({ spotify: sp, soundcloud: sc, appleMusic: am, total });
        } catch {}
      }).catch(()=>{});
      // Fetch preferences
      fetch('/api/user/preferences').then(r=>r.json()).then(d=> setPreferences(d || {})).catch(()=>{});
    }
  }, [status]);

  const fetchUserProfile = async () => {
    try {
      setLoading(true);
      setError(null);

  // Fetch taste data (legacy) and unified combined taste for final genre scores
  const tasteResponse = await fetch('/api/spotify/user-taste');
  const combinedResponse = await fetch('/api/user/taste-combined');
      
      // Fetch user events
      const eventsResponse = await fetch('/api/user/events');
      
      // Fetch user stats
      const statsResponse = await fetch('/api/user/stats');

      if (!tasteResponse.ok) {
        throw new Error('Failed to load user taste data');
      }

      const tasteData = await tasteResponse.json();
      const tasteCombined = combinedResponse.ok ? await combinedResponse.json() : null;
      let eventsData = { past: [], upcoming: [] };
      let statsData = { 
        eventCount: 0, 
        genreCount: 0,
        artistCount: 0,
        firstJoined: new Date().toISOString()
      };

      // Try to get events data if available
      if (eventsResponse.ok) {
        eventsData = await eventsResponse.json();
      }

      // Try to get stats data if available
      if (statsResponse.ok) {
        statsData = await statsResponse.json();
      }

      // Construct profile object
      setProfile({
        user: {
          name: session.user.name,
          email: session.user.email,
          image: session.user.image,
          firstJoined: statsData.firstJoined,
          location: statsData.location || 'Not set'
        },
        taste: {
          // Use taste-combined final weights to populate radar so it's consistent with Music Taste
          genreProfile: (()=>{
            try{
              const rows = Array.isArray(tasteCombined?.genres) ? tasteCombined.genres.slice(0,8) : [];
              if(!rows.length) return (tasteData.genreProfile || {});
              const out = {};
              for(const g of rows){
                const name = String(g.name||g.genre||'').toLowerCase(); if(!name) continue;
                const pct = Math.round(((g.final!=null? g.final: g.weight)||0) * 100);
                out[name] = pct;
              }
              return out;
            } catch { return (tasteData.genreProfile || {}); }
          })(),
          topArtists: tasteData.topArtists?.items || [],
          topTracks: tasteData.topTracks?.items || [],
          mood: tasteData.mood
        },
        events: {
          past: eventsData.past || [],
          upcoming: eventsData.upcoming || [],
          saved: eventsData.saved || []
        },
        stats: {
          eventCount: statsData.eventCount || 0,
          genreCount: statsData.genreCount || 0,
          artistCount: statsData.artistCount || 0
        }
      });

      setLoading(false);
    } catch (err) {
      console.error('Error fetching profile:', err);
      setError('Failed to load your profile data.');
      setLoading(false);
    }
  };

  // Format date string
  const formatDate = (dateString) => {
    if (!dateString) return '';
    
    const date = new Date(dateString);
    return new Intl.DateTimeFormat('en-US', { 
      year: 'numeric', 
      month: 'long', 
      day: 'numeric' 
    }).format(date);
  };

  if (status === 'loading' || loading) {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.loadingSpinner}></div>
        <p>Loading your profile...</p>
      </div>
    );
  }

  // Hard gate: if unauthenticated, don't render any profile/taste stats UI
  if (status !== 'authenticated') {
    return (
      <AppLayout>
        <Head>
          <title>Your Profile | TIKO</title>
          <meta name="description" content="Your TIKO profile and music taste" />
        </Head>
        <div className={styles.container}>
          <div className={styles.content}>
            <div className={styles.header}>
              <div className={styles.headingGroup}>
                <h1 className={styles.title}>Your Profile</h1>
                <p className={styles.subtitle}>Redirecting to sign in…</p>
              </div>
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  // Use only authenticated session data; avoid demo defaults
  const userData = profile?.user || {
    name: session?.user?.name || '',
    email: session?.user?.email || '',
    image: session?.user?.image,
    firstJoined: new Date().toISOString(),
    location: 'Not set'
  };

  const tasteData = profile?.taste || {
    genreProfile: {},
    topArtists: [],
    topTracks: [],
    mood: ''
  };

  const statsData = profile?.stats || {
    eventCount: 0,
    genreCount: 0,
    artistCount: 0
  };

  const upcomingEvents = profile?.events?.upcoming || [];
  const pastEvents = profile?.events?.past || [];

  // Prepare quick edit defaults and completion score
  useEffect(() => {
    setEditForm({
      name: userData.name || '',
      email: userData.email || '',
      image: userData.image || ''
    });
  }, [userData?.name, userData?.email, userData?.image]);

  useEffect(() => {
    // Heuristic completion score: services, preferences, events, profile basics
    let score = 0;
    const hasTracks = (tracksBySource.total || 0) >= 10;
    const hasPrefs = Array.isArray(preferences?.venueTypes) && preferences.venueTypes.some(v=>v.selected);
    const hasInterested = (profile?.events?.saved?.length || 0) > 0;
    const hasBasics = !!(userData?.name && userData?.email);
    if (hasTracks) score += 40;
    if (hasPrefs) score += 20;
    if (hasInterested) score += 20;
    if (hasBasics) score += 20;
    setCompletion(Math.min(100, score));
  }, [tracksBySource, preferences, profile?.events?.saved, userData]);

  return (
    <AppLayout>
      <Head>
        <title>Your Profile | TIKO</title>
        <meta name="description" content="Your TIKO profile and music taste" />
      </Head>

      <div className={styles.container}>
        <div className={styles.content}>
          <div className={styles.header}>
            <div className={styles.headingGroup}>
              <h1 className={styles.title}>Your Profile</h1>
              <p className={styles.subtitle}>Tune into your TIKO signature blend.</p>
            </div>
            <Link href="/users/dashboard" className={styles.backLink}>
              Back to Dashboard
            </Link>
          </div>

          {error && (
            <div className={styles.errorMessage}>
              {error}
              <button onClick={fetchUserProfile} className={styles.retryButton}>
                Try Again
              </button>
            </div>
          )}

          <div className={styles.profileGrid}>
            <div className={styles.userCard}>
              <div className={styles.userHeader}>
                {userData.image ? (
                  <Image
                    src={userData.image}
                    alt={userData.name}
                    width={88}
                    height={88}
                    className={styles.userImage}
                  />
                ) : (
                  <div className={styles.userImagePlaceholder}>
                    {userData.name.charAt(0)}
                  </div>
                )}
                <div className={styles.userInfo}>
                  <h2 className={styles.userName}>{userData.name} <span style={{fontSize:'0.9rem', color:'#64748B'}}>(@musiclover2024)</span></h2>
                  <p className={styles.userEmail}>{userData.email}</p>
                  <div style={{display:'flex', alignItems:'center', gap:8, margin:'6px 0'}}>
                    <span style={{width:8,height:8,borderRadius:999,background: services.spotify?.connected ? '#1DB954' : '#9CA3AF', display:'inline-block'}} />
                    <span style={{fontSize:'0.85rem', color:'#475569'}}>{services.spotify?.connected ? 'Connected via Spotify' : 'Spotify not connected'}</span>
                  </div>
                  <div style={{display:'flex', alignItems:'center', gap:10}}>
                    <div style={{flex:1, height:8, background:'#E5E7EB', borderRadius:999, overflow:'hidden'}}>
                      <div style={{width:`${completion}%`, height:'100%', background:'linear-gradient(90deg,#00CFFF,#FF00CC)'}} />
                    </div>
                    <span style={{fontSize:'0.85rem', color:'#0F172A', fontWeight:700}}>{completion}%</span>
                    <button onClick={()=>setShowQuickEdit(v=>!v)} className={styles.settingsLink} style={{padding:'6px 12px'}}>Edit</button>
                  </div>
                  <p className={styles.userLocation}>
                    <span className={styles.locationLabel}>Location</span>
                    <svg className={styles.locationIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M12 2C8.13 2 5 5.13 5 9C5 14.25 12 22 12 22C12 22 19 14.25 19 9C19 5.13 15.87 2 12 2ZM12 11.5C10.62 11.5 9.5 10.38 9.5 9C9.5 7.62 10.62 6.5 12 6.5C13.38 6.5 14.5 7.62 14.5 9C14.5 10.38 13.38 11.5 12 11.5Z" fill="currentColor" />
                    </svg>
                    <span>{userData.location}</span>
                  </p>
                </div>
              </div>
              {showQuickEdit && (
                <div style={{marginTop:12, padding:12, border:'1px solid #E5E7EB', borderRadius:12, background:'#F8FAFC'}}>
                  <div style={{display:'grid', gap:10}}>
                    <label style={{display:'grid', gap:6}}>Name<input className="input input-bordered" value={editForm.name} onChange={e=>setEditForm({...editForm, name:e.target.value})} /></label>
                    <label style={{display:'grid', gap:6}}>Email<input className="input input-bordered" value={editForm.email} onChange={e=>setEditForm({...editForm, email:e.target.value})} /></label>
                    <label style={{display:'grid', gap:6}}>Profile image URL<input className="input input-bordered" value={editForm.image} onChange={e=>setEditForm({...editForm, image:e.target.value})} /></label>
                    <label style={{display:'grid', gap:6}}>Password<input type="password" className="input input-bordered" placeholder="Set new password (placeholder)" /></label>
                    {saveError && <div style={{color:'#B91C1C', fontSize:'0.9rem'}}>{saveError}</div>}
                    {saveOk && <div style={{color:'#065F46', fontSize:'0.9rem'}}>Saved!</div>}
                    <div style={{display:'flex', gap:10, justifyContent:'flex-end'}}>
                      <button className={styles.settingsLink} onClick={()=>setShowQuickEdit(false)}>Close</button>
                      <button
                        className={styles.viewMoreLink}
                        disabled={saving}
                        onClick={async()=>{
                          try {
                            setSaving(true); setSaveError(null); setSaveOk(false);
                            const resp = await fetch('/api/user/update-profile', {
                              method: 'POST',
                              headers: { 'Content-Type':'application/json' },
                              body: JSON.stringify({ name: editForm.name, email: editForm.email, image: editForm.image })
                            });
                            if (!resp.ok) {
                              const err = await resp.json().catch(()=>({ error: 'Failed to save' }));
                              throw new Error(err.message || err.error || 'Failed to save');
                            }
                            const data = await resp.json();
                            // Update local UI state
                            const updated = data?.profile || {};
                            setProfile(prev => ({
                              ...prev,
                              user: {
                                ...prev?.user,
                                name: updated.displayName || editForm.name || prev?.user?.name,
                                email: session?.user?.email || prev?.user?.email, // canonical login email
                                image: updated.imageUrl || editForm.image || prev?.user?.image,
                                location: prev?.user?.location
                              }
                            }));
                            // Attempt to refresh NextAuth session so header/avatar reflect changes
                            try { if (typeof updateSession === 'function') { await updateSession(); } } catch(e) { /* ignore */ }
                            setSaveOk(true);
                            // Hide after a short delay
                            setTimeout(()=>{ setShowQuickEdit(false); setSaveOk(false); }, 900);
                          } catch (e) {
                            setSaveError(e?.message || 'Save failed');
                          } finally {
                            setSaving(false);
                          }
                        }}
                      >{saving ? 'Saving…' : 'Save'}</button>
                    </div>
                  </div>
                </div>
              )}
              <div className={styles.userDetails}>
                <div className={styles.userStat}>
                  <span className={styles.statValue}>{statsData.eventCount}</span>
                  <span className={styles.statLabel}>Events</span>
                </div>
                <div className={styles.userStat}>
                  <span className={styles.statValue}>{statsData.genreCount}</span>
                  <span className={styles.statLabel}>Genres</span>
                </div>
                <div className={styles.userStat}>
                  <span className={styles.statValue}>{statsData.artistCount}</span>
                  <span className={styles.statLabel}>Artists</span>
                </div>
              </div>
              <div className={styles.userFooter}>
                <p className={styles.joinDate}>
                  Member since: {formatDate(userData.firstJoined)}
                </p>
                <Link href="/users/settings" className={styles.settingsLink}>
                  Edit Profile
                </Link>
                {isAdmin && (
                  <Link href="/admin/submissions" className={styles.settingsLink}>
                    Admin Controls
                  </Link>
                )}
              </div>
            </div>

            <div className={styles.tasteCard}>
              <h2 className={styles.cardTitle}>Your Sonic Signature</h2>
              <p className={styles.moodLine}>
                Current Vibe: <span className={styles.moodValue}>{tasteData.mood}</span>
              </p>
              <div className={styles.chartContainer}>
                <GenreRadarChart genreData={tasteData.genreProfile} />
              </div>
              <div className={styles.cardFooter}>
                <Link href="/users/music-taste" className={styles.viewMoreLink}>
                  View Detailed Analysis
                </Link>
              </div>
            </div>
          </div>

          {/* Connected Services */}
          <div className={styles.eventSection}>
            <h2 className={styles.sectionTitle}>Connected Services</h2>
            <div className={styles.eventGrid}>
              <div className={styles.eventCard}>
                <h3 className={styles.eventTitle}>Spotify</h3>
                <p className={styles.eventVenue}>{services.spotify?.connected ? 'Connected' : 'Not connected'}</p>
                <p className={styles.eventLocation}><span>Tracks</span>: {tracksBySource.spotify}</p>
              </div>
              <div className={styles.eventCard}>
                <h3 className={styles.eventTitle}>Apple Music</h3>
                <p className={styles.eventVenue}>{services.appleMusic?.connected ? 'Connected' : 'Not connected'}</p>
                <button className={styles.settingsLink}>Connect</button>
              </div>
              <div className={styles.eventCard}>
                <h3 className={styles.eventTitle}>SoundCloud</h3>
                <p className={styles.eventVenue}>{services.soundcloud?.connected ? 'Connected' : 'Not connected'}</p>
                <p className={styles.eventLocation}><span>Tracks</span>: {tracksBySource.soundcloud}</p>
              </div>
            </div>
          </div>

          {/* App Settings */}
          <div className={styles.eventSection}>
            <h2 className={styles.sectionTitle}>App Settings</h2>
            <div className={styles.eventCard}>
              <div style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                <div>
                  <div style={{fontWeight:600}}>Dark Theme</div>
                  <div style={{fontSize:'0.9rem', color:'#475569'}}>Current mode</div>
                </div>
                <button
                  className={styles.settingsLink}
                  onClick={() => {
                    const root = document.documentElement;
                    const light = root.getAttribute('data-theme') === 'white';
                    if (light) root.removeAttribute('data-theme'); else root.setAttribute('data-theme','white');
                    fetch('/api/user/update-theme', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ theme: light ? 'dark' : 'light' }) }).catch(()=>{});
                  }}
                >
                  Light
                </button>
              </div>
            </div>
          </div>

          {/* Admin Controls (admins only) */}
          {isAdmin && (
            <div className={styles.eventSection}>
              <h2 className={styles.sectionTitle}>Admin Controls</h2>
              <div className={styles.eventCard}>
                <div style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                  <div>
                    <div style={{fontWeight:600}}>Manage settings</div>
                    <div style={{fontSize:'0.9rem', color:'#475569'}}>Link to ingestion health and source status</div>
                  </div>
                  <Link href="/admin/pipeline" className={styles.settingsLink}>Manage</Link>
                </div>
              </div>
            </div>
          )}

          {/* Account Actions */}
          <div className={styles.eventSection}>
            <h2 className={styles.sectionTitle}>Account Actions</h2>
            <div className={styles.eventGrid}>
              <div className={styles.eventCard}>
                <div style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                  <div>
                    <div style={{fontWeight:600}}>Sign Out</div>
                    <div style={{fontSize:'0.9rem', color:'#475569'}}>End session</div>
                  </div>
                  <Link href="/auth/signout" className={styles.settingsLink}>Logout</Link>
                </div>
              </div>
              <div className={styles.eventCard}>
                <div style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                  <div>
                    <div style={{fontWeight:600, color:'#9D174D'}}>Delete Account</div>
                    <div style={{fontSize:'0.9rem', color:'#9CA3AF'}}>Permanently remove</div>
                  </div>
                  <button
                    className={styles.viewMoreLink}
                    style={{background:'linear-gradient(135deg,#991B1B,#DC2626)'}}
                    onClick={async()=>{ try { await fetch('/api/user/delete-account',{method:'DELETE'}); router.push('/auth/signin'); } catch(e){} }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.eventSection}>
            <h2 className={styles.sectionTitle}>Your Upcoming Events</h2>
            
            {upcomingEvents.length > 0 ? (
              <div className={styles.eventGrid}>
                {upcomingEvents.slice(0, 3).map((event) => (
                  <div key={event.id} className={styles.eventCard}>
                    <div className={styles.eventHeader}>
                      <span className={styles.eventDate}>{formatDate(event.date)}</span>
                      <span className={styles.eventMatch}>{event.matchScore}% Match</span>
                    </div>
                    <h3 className={styles.eventTitle}>{event.name}</h3>
                    <p className={styles.eventVenue}>{event.venue}</p>
                    <p className={styles.eventLocation}>
                      <svg className={styles.locationIconSmall} width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 2C8.13 2 5 5.13 5 9C5 14.25 12 22 12 22C12 22 19 14.25 19 9C19 5.13 15.87 2 12 2ZM12 11.5C10.62 11.5 9.5 10.38 9.5 9C9.5 7.62 10.62 6.5 12 6.5C13.38 6.5 14.5 7.62 14.5 9C14.5 10.38 13.38 11.5 12 11.5Z" fill="currentColor" />
                      </svg>
                      <span>{event.location}</span>
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.emptyState}>
                <p>You don't have any upcoming events yet.</p>
                <Link href="/events" className={styles.findEventsLink}>
                  Find Events
                </Link>
              </div>
            )}
            
            {upcomingEvents.length > 3 && (
              <div className={styles.viewAllContainer}>
                <Link href="/users/events" className={styles.viewAllLink}>
                  View All Events
                </Link>
              </div>
            )}
          </div>

          {pastEvents.length > 0 && (
            <div className={styles.eventSection}>
              <h2 className={styles.sectionTitle}>Events You've Attended</h2>
              
              <div className={styles.eventGrid}>
                {pastEvents.slice(0, 3).map((event) => (
                  <div key={event.id} className={styles.eventCard}>
                    <div className={styles.eventHeader}>
                      <span className={styles.eventDate}>{formatDate(event.date)}</span>
                      <span className={styles.pastEvent}>Attended</span>
                    </div>
                    <h3 className={styles.eventTitle}>{event.name}</h3>
                    <p className={styles.eventVenue}>{event.venue}</p>
                    <p className={styles.eventLocation}>
                      <svg className={styles.locationIconSmall} width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 2C8.13 2 5 5.13 5 9C5 14.25 12 22 12 22C12 22 19 14.25 19 9C19 5.13 15.87 2 12 2ZM12 11.5C10.62 11.5 9.5 10.38 9.5 9C9.5 7.62 10.62 6.5 12 6.5C13.38 6.5 14.5 7.62 14.5 9C14.5 10.38 13.38 11.5 12 11.5Z" fill="currentColor" />
                      </svg>
                      <span>{event.location}</span>
                    </p>
                  </div>
                ))}
              </div>
              
              <div className={styles.viewAllContainer}>
                <Link href="/users/events?type=past" className={styles.viewAllLink}>
                  View Past Events
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}

// Enforce authentication at SSR to avoid any client-side flash of stats
export async function getServerSideProps(ctx){
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if(!session){
    const cb = encodeURIComponent('/users/profile');
  return { redirect: { destination: `/?callbackUrl=${cb}`, permanent:false } };
  }
  // Post-approval redirect: route legacy profile to Dashboard Profile tab
  try{
    const shouldRedirect = process.env.REDIRECT_PROFILE_TO_DASHBOARD === '1' || process.env.REDIRECT_PROFILE_TO_DASHBOARD === 'true';
    if(shouldRedirect){
      return { redirect: { destination: '/users/dashboard?tab=profile', permanent: false } };
    }
  } catch {}
  return { props: {} };
}