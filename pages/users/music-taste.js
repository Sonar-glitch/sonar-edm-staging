import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Head from 'next/head';
import CompactMusicTaste from '@/components/CompactMusicTaste';
import Navigation from '@/components/Navigation';

export default function MusicTastePage() {
  const { data: session, status } = useSession();
  const [profile, setProfile] = useState(null);
  const [dataSource, setDataSource] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setError(null);
        // Use enhanced weighted taste profile (Phase 2) so we show weighted values, not averages
        const res = await fetch('/api/user/enhanced-taste-profile');
        if (!res.ok) throw new Error(`Failed to load enhanced taste profile (${res.status})`);
        const up = await res.json();

        // Top 5 from weighted genrePreferences -> percentages
        const rawGenres = Array.isArray(up?.genrePreferences) ? up.genrePreferences : [];
        const sorted = rawGenres
          .filter(g => g && (g.weight != null))
          .sort((a, b) => (b.weight || 0) - (a.weight || 0))
          .slice(0, 5);
        const totalWeight = sorted.reduce((acc, g) => acc + (g.weight || 0), 0) || 1;
        const topGenres = sorted.map(g => ({
          genre: g.name || g.label || g.genre || 'unknown',
          percentage: Math.round(((g.weight || 0) / totalWeight) * 100)
        }));

        // Sound characteristics from weighted values
        const sc = up?.soundCharacteristics || {};
        const soundCharacteristics = {
          energy: Math.round(((sc.energy?.value ?? sc.energy) ?? 0.65) * 100),
          danceability: Math.round(((sc.danceability?.value ?? sc.danceability) ?? 0.7) * 100),
          positivity: Math.round(((sc.valence?.value ?? sc.valence) ?? 0.5) * 100),
          acoustic: Math.round(((sc.acousticness?.value ?? sc.acousticness) ?? 0.3) * 100),
        };

        const seasonalProfile = up.temporalPattern?.seasonalProfile || up.seasonalProfile || { spring: 25, summer: 25, autumn: 25, winter: 25 };
        const normalized = { topGenres, soundCharacteristics, seasonalProfile };

        setProfile(normalized);
        setDataSource({
          spotify: { isReal: !!session, lastFetch: Date.now() },
          soundstat: { isReal: (up?.soundCharacteristics?.trackCount || 0) > 0 }
        });
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [status, session?.user?.email]);

  return (
    <div className="min-h-screen bg-black text-white">
      <Head>
        <title>TIKO • Music Taste</title>
      </Head>
      <Navigation />
      <main className="max-w-4xl mx-auto px-4 py-6">
        <h1 className="text-xl font-semibold mb-4">Your Music Taste</h1>
        {loading && <div className="text-white/70">Loading…</div>}
        {error && <div className="text-red-400">{error}</div>}
        {!loading && !error && profile && (
          <>
            <CompactMusicTaste userProfile={profile} dataSource={dataSource} />
            {/* Baseline + Weekly Boosts UI */}
            <section className="mt-6">
              <h2 className="text-lg font-medium mb-2">Weekly Boosts</h2>
              <div className="text-sm text-white/70 mb-3">Baseline reflects your average; boosts apply from last 7 days of listening.</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(profile.topGenres || []).slice(0, 5).map((g, idx) => (
                  <div key={idx} className="bg-white/5 border border-white/10 rounded-xl p-3">
                    <div className="flex justify-between text-sm">
                      <span className="text-white/80">{g.genre}</span>
                      <span className="text-white/60">Baseline: {Math.round(g.percentage)}%</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-cyan-300 text-xs">Weekly +</span>
                      <input className="w-full" type="range" min="0" max="20" defaultValue={0} />
                      <span className="text-white/70 text-xs">%</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            {/* Sound characteristics: weighted values + optional weekly delta sliders */}
            <section className="mt-6">
              <h2 className="text-lg font-medium mb-2">Sound Characteristics</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {['energy','danceability','positivity','acoustic'].map((k) => (
                  <div key={k} className="bg-white/5 border border-white/10 rounded-xl p-3">
                    <div className="flex justify-between text-sm">
                      <span className="capitalize text-white/80">{k}</span>
                      <span className="text-white/60">Weighted: {Math.round(profile.soundCharacteristics[k] || 0)}%</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-cyan-300 text-xs">7d Δ</span>
                      <input className="w-full" type="range" min="-10" max="10" defaultValue={0} />
                      <span className="text-white/70 text-xs">%</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Navigation from '@/components/Navigation';
import CompactMusicTaste from '@/components/CompactMusicTaste';
import CompactSeasonalVibes from '@/components/CompactSeasonalVibes';
import TasteCollectionProgress from '@/components/TasteCollectionProgress';

export default function MusicTaste() {
  const { data: session, status } = useSession();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) { setLoading(false); return; }
    (async () => {
      try {
        setLoading(true);
        const res = await fetch('/api/user/cached-dashboard-data');
        const data = await res.json();
        setProfile(data || {});
      } catch (e) {
        setError(e.message || 'Failed to load profile');
      } finally {
        setLoading(false);
      }
    })();
  }, [session, status]);

  return (
    <div className="min-h-screen bg-black text-white">
      <Navigation />
      <main className="max-w-5xl mx-auto px-4 py-6">
        <h1 className="text-2xl font-semibold mb-4">Music Taste</h1>
        {!session && (
          <div className="bg-white/5 border border-white/10 rounded-xl p-4 text-sm">
            Please sign in to see your personalized music taste.
          </div>
        )}
        {loading && (
          <div className="animate-pulse text-white/60">Loading…</div>
        )}
        {error && (
          <div className="text-red-400">{error}</div>
        )}
        {profile && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Top 5 and Sound Characteristics are part of CompactMusicTaste */}
            <div className="col-span-1">
              <CompactMusicTaste data={profile} />
            </div>
            <div className="col-span-1">
              <CompactSeasonalVibes data={profile?.seasonalProfile || profile?.seasonalPreferences} dataSource={profile?.dataSource || 'aggregate'} />
              <div className="mt-4">
                <TasteCollectionProgress />
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
import dynamic from 'next/dynamic';
import AppLayout from '../../components/AppLayout';

// Use existing rich Music Taste page if present; otherwise fallback to compact overview
const MusicTastePage = dynamic(() => import('../../pages/music-taste'), { ssr: false });

export default function UserMusicTaste() {
  return (
    <AppLayout>
      <MusicTastePage />
    </AppLayout>
  );
}
