import React, { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Image from 'next/image';
import Link from 'next/link';
import styles from '@/styles/Settings.module.css';
import EnhancedLocationSearch from '@/components/EnhancedLocationSearch';
import { useTheme, THEMES } from '@/contexts/ThemeContext';

export default function SettingsPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { theme, changeTheme } = useTheme();
  
  const [formData, setFormData] = useState({
    displayName: '',
    email: '',
    // Stored for backward compatibility, but UI uses defaultLocation selector
    location: '',
    defaultLocation: null,
    notifyEvents: true,
    notifyMatches: true,
    notifyUpdates: false,
    theme: 'dark',
    maxPrice: 100,
    // Legacy fields kept for compatibility but not exposed in UI
    preferredGenres: [],
    preferredVenues: []
  });

  
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [services, setServices] = useState({ spotify: { connected: false }, soundcloud: { connected: false }, appleMusic: { connected: false } });
  
  // Redirect if not authenticated
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/auth/signin');
    }
  }, [status, router]);
  
  // Load user data
  useEffect(() => {
    if (session?.user) {
      // Initialize form with user data
      setFormData(prev => ({
        ...prev,
        displayName: session.user.name || '',
        email: session.user.email || ''
      }));
      
      // Fetch user preferences
      fetchUserPreferences();
    }
  }, [session]);
  
  const fetchUserPreferences = async () => {
    try {
      const response = await fetch('/api/user/preferences');
      if (response.ok) {
        const data = await response.json();
        setFormData(prev => ({
          ...prev,
          ...data
        }));
  // Apply theme immediately (normalize known values)
  if (data?.theme) changeTheme(data.theme);
      }
    } catch (error) {
      console.error('Error fetching user preferences:', error);
    }
  };

  // Fetch service connection status (connected means we have collected data)
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const r = await fetch('/api/user/services-status');
        if (r.ok) {
          const d = await r.json();
          if (mounted && d?.services) setServices(d.services);
        }
      } catch {}
    })();
    return () => { mounted = false; };
  }, []);
  
  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };
  
  // Default location selection
  const handleDefaultLocation = (loc) => {
    if (!loc) return;
    const label = loc.formattedAddress || [loc.city, loc.region || loc.stateCode, loc.country].filter(Boolean).join(', ');
    setFormData(prev => ({
      ...prev,
      defaultLocation: loc,
      location: label
    }));
    // Persist cookie for immediate dashboard usage
    try {
      fetch('/api/user/set-location', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        latitude: loc.latitude || loc.lat,
        longitude: loc.longitude || loc.lon,
        city: loc.city,
        region: loc.region || loc.stateCode,
        country: loc.country
      })}).catch(()=>{});
    } catch {}
  };
  
  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage({ type: '', text: '' });
    
    try {
      const response = await fetch('/api/user/update-preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(formData)
      });
      
      if (response.ok) {
        setMessage({ 
          type: 'success', 
          text: 'Your preferences have been updated successfully.' 
        });
      } else {
        const error = await response.json();
        setMessage({ 
          type: 'error', 
          text: error.message || 'Failed to update preferences.' 
        });
      }
    } catch (error) {
      setMessage({ 
        type: 'error', 
        text: 'An error occurred. Please try again.' 
      });
      console.error('Error updating preferences:', error);
    } finally {
      setLoading(false);
    }
  };
  
  if (status === 'loading') {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.loadingSpinner}></div>
        <p>Loading your settings...</p>
      </div>
    );
  }
  
  return (
    <>
      <Head>
        <title>Settings | TIKO</title>
        <meta name="description" content="Manage your TIKO account settings" />
      </Head>
      
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>Settings</h1>
          <Link href="/users/dashboard" className={styles.backLink}>
            Back to Dashboard
          </Link>
        </div>
        
        {message.text && (
          <div className={`${styles.message} ${styles[message.type]}`}>
            {message.text}
          </div>
        )}
        
        <form onSubmit={handleSubmit} className={styles.form}>
          <div className={styles.formSection}>
            <h2 className={styles.sectionTitle}>Profile Settings</h2>
            
            <div className={styles.profileHeader}>
              {session?.user?.image ? (
                <Image 
                  src={session.user.image} 
                  alt="Profile" 
                  width={80} 
                  height={80} 
                  className={styles.profileImage}
                />
              ) : (
                <div className={styles.profileImagePlaceholder}>
                  {formData.displayName.charAt(0) || 'U'}
                </div>
              )}
              <div>
                {services.spotify?.connected ? (
                  <>
                    <p className={styles.spotifyConnected}>
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                        <path d="M8 0C3.6 0 0 3.6 0 8C0 12.4 3.6 16 8 16C12.4 16 16 12.4 16 8C16 3.6 12.4 0 8 0ZM11.7 11.5C11.6 11.7 11.3 11.8 11.1 11.7C9.2 10.5 6.8 10.3 4 10.9C3.8 11 3.6 10.8 3.5 10.6C3.4 10.4 3.6 10.2 3.8 10.1C6.8 9.4 9.5 9.7 11.6 11C11.8 11.1 11.8 11.4 11.7 11.5ZM12.7 9.3C12.5 9.5 12.2 9.6 12 9.4C9.8 8 6.6 7.6 4 8.4C3.7 8.5 3.4 8.3 3.3 8C3.2 7.7 3.4 7.4 3.7 7.3C6.7 6.5 10.2 6.8 12.7 8.5C12.9 8.6 13 9 12.7 9.3ZM12.8 7C10.2 5.5 5.9 5.3 3.5 6.1C3.2 6.2 2.8 6 2.7 5.7C2.6 5.4 2.8 5 3.1 4.9C5.9 4 10.6 4.2 13.6 6C13.9 6.2 14 6.6 13.8 6.9C13.6 7.1 13.2 7.2 12.8 7Z" fill="#1DB954"/>
                      </svg>
                      Connected to Spotify
                    </p>
                    <p className={styles.note}>
                      Profile picture is linked to your Spotify account
                    </p>
                  </>
                ) : (
                  <p className={styles.note}>
                    Connect a service below to build your taste profile.
                  </p>
                )}
              </div>
            </div>
            
            <div className={styles.inputGroup}>
              <label htmlFor="displayName">Display Name</label>
              <input
                type="text"
                id="displayName"
                name="displayName"
                value={formData.displayName}
                onChange={handleChange}
                placeholder="Your display name"
              />
            </div>
            
            <div className={styles.inputGroup}>
              <label htmlFor="email">Email</label>
              <input
                type="email"
                id="email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="your@email.com"
                disabled
              />
              <p className={styles.note}>
                Email is managed through your Spotify account
              </p>
            </div>

            <div className={styles.inputGroup}>
              <label>Default Location</label>
              <EnhancedLocationSearch
                selectedLocation={formData.defaultLocation}
                onLocationSelect={handleDefaultLocation}
              />
              <p className={styles.note}>This location will be used on your dashboard by default. You can change it any time.</p>
            </div>
          </div>
          
          <div className={styles.formSection}>
            <h2 className={styles.sectionTitle}>Event Preferences</h2>
            <div className={styles.inputGroup}>
              <label htmlFor="maxPrice">
                Maximum Ticket Price: ${formData.maxPrice}
              </label>
              <input
                type="range"
                id="maxPrice"
                name="maxPrice"
                min="0"
                max="300"
                step="10"
                value={formData.maxPrice}
                onChange={handleChange}
                className={styles.rangeInput}
              />
              <div className={styles.rangeLabels}>
                <span>$0</span>
                <span>$150</span>
                <span>$300+</span>
              </div>
            </div>
          </div>
          
          <div className={styles.formSection}>
            <h2 className={styles.sectionTitle}>Notifications</h2>
            
            <div className={styles.checkboxGroup}>
              <input
                type="checkbox"
                id="notifyEvents"
                name="notifyEvents"
                checked={formData.notifyEvents}
                onChange={handleChange}
              />
              <label htmlFor="notifyEvents">
                Event Recommendations
                <span className={styles.checkboxDescription}>
                  Get notified when we find events that match your taste
                </span>
              </label>
            </div>
            
            <div className={styles.checkboxGroup}>
              <input
                type="checkbox"
                id="notifyMatches"
                name="notifyMatches"
                checked={formData.notifyMatches}
                onChange={handleChange}
              />
              <label htmlFor="notifyMatches">
                High Match Events
                <span className={styles.checkboxDescription}>
                  Get notified for events with 90%+ match to your taste
                </span>
              </label>
            </div>
            
            <div className={styles.checkboxGroup}>
              <input
                type="checkbox"
                id="notifyUpdates"
                name="notifyUpdates"
                checked={formData.notifyUpdates}
                onChange={handleChange}
              />
              <label htmlFor="notifyUpdates">
                TIKO Updates
                <span className={styles.checkboxDescription}>
                  Get notified about new features and updates
                </span>
              </label>
            </div>
          </div>
          
          <div className={styles.formSection}>
            <h2 className={styles.sectionTitle}>Appearance</h2>
            
            <div className={styles.themeSection}>
              <label>Theme</label>
              <div className={styles.themeOptions}>
                <label className={`${styles.themeOption} ${(formData.theme === 'black' || theme === 'black') ? styles.themeSelected : ''}`}>
                  <input
                    type="radio"
                    name="theme"
                    value="black"
                    checked={(formData.theme || theme) === 'black'}
                    onChange={(e) => { handleChange(e); changeTheme('black'); }}
                  />
                  <div className={styles.themeSwatch} style={{background: '#000000', borderColor:'#111111'}}></div>
                  <span>Black</span>
                </label>

                <label className={`${styles.themeOption} ${(formData.theme === 'dark' || theme === 'dark') ? styles.themeSelected : ''}`}>
                  <input
                    type="radio"
                    name="theme"
                    value="dark"
                    checked={(formData.theme || theme) === 'dark'}
                    onChange={(e) => { handleChange(e); changeTheme('dark'); }}
                  />
                  <div className={styles.themeSwatch} style={{background: '#121212'}}></div>
                  <span>Dark</span>
                </label>
                
                <label className={`${styles.themeOption} ${(formData.theme === 'hypnotic' || theme === 'purple') ? styles.themeSelected : ''}`}>
                  <input
                    type="radio"
                    name="theme"
                    value="hypnotic"
                    checked={(formData.theme || theme) === 'hypnotic'}
                    onChange={(e) => { handleChange(e); changeTheme('purple'); setFormData(p=>({...p, theme:'hypnotic'})); }}
                  />
                  <div className={styles.themeSwatch} style={{background: 'linear-gradient(135deg, #121212, #330066)'}}></div>
                  <span>Hypnotic</span>
                </label>
                
                <label className={`${styles.themeOption} ${(formData.theme === 'neon' || theme === 'neon') ? styles.themeSelected : ''}`}>
                  <input
                    type="radio"
                    name="theme"
                    value="neon"
                    checked={(formData.theme || theme) === 'neon'}
                    onChange={(e) => { handleChange(e); changeTheme('neon'); }}
                  />
                  <div className={styles.themeSwatch} style={{background: 'linear-gradient(135deg, #121212, #ff00ff)'}}></div>
                  <span>Neon</span>
                </label>

                <label className={`${styles.themeOption} ${(formData.theme === 'white' || theme === 'white') ? styles.themeSelected : ''}`}>
                  <input
                    type="radio"
                    name="theme"
                    value="white"
                    checked={(formData.theme || theme) === 'white'}
                    onChange={(e) => { handleChange(e); changeTheme('white'); }}
                  />
                  <div className={styles.themeSwatch} style={{background: '#ffffff', borderColor:'#e5e7eb'}}></div>
                  <span>White</span>
                </label>
              </div>
            </div>
          </div>
          
          <div className={styles.formSection}>
            <h2 className={styles.sectionTitle}>Streaming Services</h2>
            <p className={styles.note}>We’ll build your taste from all connected services. “Connected” means we’ve successfully collected your music data.</p>
            <ServiceRow
              name="Spotify"
              connected={!!services.spotify?.connected}
              onConnect={() => window.location.href = '/api/auth/signin?callbackUrl=/users/settings'}
              onDisconnect={async () => { try { await fetch('/api/user/disconnect-service', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ service:'spotify' }) }); setServices(s=>({ ...s, spotify:{ connected:false } })); } catch {} }}
            />
            <ServiceRow
              name="SoundCloud"
              connected={!!services.soundcloud?.connected}
              disabled
            />
            <ServiceRow
              name="Apple Music"
              connected={!!services.appleMusic?.connected}
              disabled
            />
          </div>

          <div className={styles.formActions}>
            <button
              type="submit"
              className={styles.saveButton}
              disabled={loading}
            >
              {loading ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
        
        <AccountDangerZone />
      </div>
    </>
  );
}

function AccountDangerZone() {
  const [busy, setBusy] = useState(false);

  const refreshCache = async () => {
    try {
      setBusy(true);
      const r = await fetch('/api/user/refresh-cache', { method: 'POST' });
      if (r.ok) {
        alert('Cache refresh queued. Your dashboard will update shortly.');
      } else {
        alert('Failed to refresh cache');
      }
    } catch {
      alert('Error refreshing cache');
    } finally { setBusy(false); }
  };

  const deleteProfile = async () => {
    if (!confirm('Delete your profile and disconnect Spotify? This removes your taste data.')) return;
    try {
      setBusy(true);
      const r = await fetch('/api/user/delete-account', { method: 'DELETE' });
      try { await fetch('/api/user/delete-sound-profile', { method: 'DELETE' }); } catch {}
      if (r.ok) {
        alert('Profile deleted. You will be redirected to sign in.');
        window.location.href = '/';
      } else {
        const e = await r.json().catch(()=>({}));
        alert('Failed to delete: ' + (e.message || 'Unknown error'));
      }
    } catch {
      alert('Error deleting profile');
    } finally { setBusy(false); }
  };

  return (
    <div className={styles.dangerZone}>
      <h2 className={styles.dangerTitle}>Account Management</h2>
      <p className={styles.dangerText}>
        Manage your account data. You can refresh your cached profile or permanently delete your profile and disconnect.
      </p>
      <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>
        <button type="button" className={styles.disconnectButton} onClick={refreshCache} disabled={busy}>
          Refresh Data Cache
        </button>
        <button type="button" className={styles.disconnectButton} onClick={deleteProfile} disabled={busy}>
          Delete Profile
        </button>
      </div>
    </div>
  );
}

function ServiceRow({ name, connected, onConnect, onDisconnect, disabled }) {
  const label = connected ? 'Disconnect' : 'Connect';
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 12px', border:'1px solid rgba(255,255,255,0.15)', borderRadius:8, margin:'8px 0', opacity: disabled ? 0.6 : 1 }}>
      <div style={{ display:'flex', alignItems:'center', gap:12 }}>
        <div style={{ width:28, height:28, borderRadius:6, background:'rgba(255,255,255,0.06)', display:'flex', alignItems:'center', justifyContent:'center' }}>
          <span style={{ fontSize:12 }}>{name.substring(0,1)}</span>
        </div>
        <div>
          <div style={{ fontWeight:600 }}>{name}</div>
          <div style={{ fontSize:12, color:'rgba(255,255,255,0.7)' }}>
            {connected ? 'Connected' : (disabled ? 'Coming soon' : 'Not connected')}
          </div>
        </div>
      </div>
      <div>
        {connected ? (
          <button type="button" className={styles.disconnectButton} onClick={onDisconnect} disabled={disabled}>Disconnect</button>
        ) : (
          <button type="button" className={styles.saveButton} onClick={onConnect} disabled={disabled}>
            Connect
          </button>
        )}
      </div>
    </div>
  );
}