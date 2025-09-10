// CACHE REFRESH API
// Allows users to manually refresh their cached profile data
// Triggers fresh Spotify data collection and updates cache

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    
    if (!session || !session.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();
  const userId = session.user.id || session.user.email;
  const normalizedEmail = (session.user.email || '').toLowerCase();

    console.log(`🔄 Manual cache refresh requested for ${userId}`);

    // Delete existing cached profile to force fresh generation
    await db.collection('user_sound_profiles').deleteMany({
      $or: [ { userId }, { userId: normalizedEmail }, { email: normalizedEmail } ]
    });
    
    // Also clear any progress tracking
    await db.collection('tasteCollectionProgress').deleteOne({ 
      email: session.user.email 
    });

    console.log(`✅ Cache cleared for ${userId}. Triggering real taste collection…`);

  // Non-blocking trigger of the real collector to rebuild immediately
    try {
      const proto = (req.headers['x-forwarded-proto'] || 'https');
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const baseUrl = `${proto}://${host}`;
  // Use trigger endpoint so it can fallback to materialize-sound-cache if real collector fails
  const triggerUrl = `${baseUrl}/api/user/trigger-taste-collection`;

      // Fire-and-forget; forward cookies to preserve auth/session
      // Do not await to keep this endpoint fast
      fetch(triggerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Forward cookies for next-auth session
          'cookie': req.headers.cookie || ''
        },
        // Minimal body; the collector reads session from cookies
        body: JSON.stringify({ reason: 'refresh-cache' })
      })
      .then(async r => {
        if (!r.ok) {
          const t = await r.text().catch(() => '');
          console.warn('⚠️ real-taste-collection trigger returned non-OK:', r.status, t);
          // As a fallback, materialize from userProfiles so the dashboard has something real
          try {
            const materializeUrl = `${baseUrl}/api/user/materialize-sound-cache`;
            fetch(materializeUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'cookie': req.headers.cookie || '' },
              body: JSON.stringify({ reason: 'refresh-cache-fallback' })
            }).catch(()=>{});
          } catch {}
        } else {
          console.log('🚀 real-taste-collection trigger accepted');
        }
      })
      .catch(err => {
        console.warn('⚠️ Failed to trigger real-taste-collection:', err.message);
        // Ensure a minimum cache exists by materializing from userProfiles
        try {
          const materializeUrl = `${baseUrl}/api/user/materialize-sound-cache`;
          fetch(materializeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'cookie': req.headers.cookie || '' },
            body: JSON.stringify({ reason: 'refresh-cache-error-fallback' })
          }).catch(()=>{});
        } catch {}
      });
    } catch (triggerErr) {
      console.warn('⚠️ Error preparing trigger for real-taste-collection:', triggerErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Cache refreshed; rebuilding started',
      collectorTriggered: true,
      action: 'reload_dashboard',
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error refreshing cache:', error);
    return res.status(500).json({ 
      error: 'Internal server error',
      message: error.message 
    });
  }
}
