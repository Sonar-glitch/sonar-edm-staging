import React from 'react';

// Lightweight KPI freshness panel: shows last fetched times, total tracks analyzed, and a link to ingestion health (admin only)
export default function KpiFreshnessPanel({ dataSources = {}, tracksBySource = {}, isAdmin, onAdminClick }) {
  const fmt = (ts) => {
    if (!ts) return '—';
    try { return new Date(ts).toLocaleString(); } catch { return '—'; }
  };
  const spotify = dataSources.spotify || {}; 
  const soundstat = dataSources.soundstat || {}; 
  const seasonal = dataSources.seasonal || {}; 
  const events = dataSources.events || {};

  const totalTracks = [spotify.tracksAnalyzed, soundstat.tracksAnalyzed, seasonal.tracksAnalyzed]
    .filter(v => typeof v === 'number' && v > 0)
    .reduce((a,b)=>a+b,0) || tracksBySource?.total || 0;

  return (
    <div style={{
      display:'grid',
      gap:8,
      padding:'10px 14px',
      border:'1px solid rgba(255,255,255,0.12)',
      borderRadius:10,
      background:'rgba(15,18,28,0.55)',
      backdropFilter:'blur(6px)',
      fontSize:12,
      lineHeight:1.3,
      color:'#fff'
    }}>
      <div style={{display:'flex',alignItems:'center',gap:8,fontWeight:600,fontSize:13}}>
        <span style={{background:'linear-gradient(135deg,#00CFFF,#FF00CC)',WebkitBackgroundClip:'text',color:'transparent'}}>Freshness</span>
        <span style={{opacity:0.65,fontWeight:400}}>Data signals</span>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:10}}>
        <div>
          <div style={{opacity:0.6}}>Spotify</div>
          <div style={{fontWeight:600}}>{spotify.isReal ? 'Real' : 'Demo'}</div>
          <div style={{opacity:0.5}}>Last: {fmt(spotify.lastFetch)}</div>
        </div>
        <div>
          <div style={{opacity:0.6}}>Sound</div>
          <div style={{fontWeight:600}}>{soundstat.isReal ? 'Real' : 'Demo'}</div>
          <div style={{opacity:0.5}}>Last: {fmt(soundstat.lastFetch)}</div>
        </div>
        <div>
          <div style={{opacity:0.6}}>Seasonal</div>
          <div style={{fontWeight:600}}>{seasonal.isReal ? 'Real' : 'Demo'}</div>
          <div style={{opacity:0.5}}>Last: {fmt(seasonal.lastFetch)}</div>
        </div>
        <div>
          <div style={{opacity:0.6}}>Events</div>
          <div style={{fontWeight:600}}>{events.eventsFound ?? 0} evts</div>
          <div style={{opacity:0.5}}>Last: {fmt(events.lastFetch)}</div>
        </div>
        <div>
          <div style={{opacity:0.6}}>Tracks Analyzed</div>
          <div style={{fontWeight:600}}>{totalTracks}</div>
          <div style={{opacity:0.5}}>Combined</div>
        </div>
      </div>
      {isAdmin && (
        <button
          onClick={onAdminClick}
          style={{
            marginTop:4,
            background:'rgba(255,255,255,0.08)',
            border:'1px solid rgba(255,255,255,0.15)',
            borderRadius:6,
            padding:'6px 10px',
            cursor:'pointer',
            fontSize:11,
            color:'#fff',
            textAlign:'left'
          }}
        >View Ingestion Health →</button>
      )}
    </div>
  );
}
