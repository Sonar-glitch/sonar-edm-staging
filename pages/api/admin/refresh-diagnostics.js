import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

// Returns safe diagnostics for provider refresh flows for the current user.
// Access control: admins (ADMIN_EMAILS) can inspect anyone via ?email=; non-admins can only see their own.
export default async function handler(req, res) {
  const session = await getServerSession(req, res, authOptions).catch(() => null);
  if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
  const me = session.user.email.toLowerCase();

  const adminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const isAdmin = adminEmails.includes(me);

  const target = (req.query.email || me).toString().toLowerCase();
  if (!isAdmin && target !== me) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const { db } = await connectToDatabase();

    const profile = await db.collection('userProfiles').findOne(
      { email: target },
      { projection: { spotifyAuth: 1, googleAuth: 1, updatedAt: 1 } }
    );
    const sound = await db.collection('user_sound_profiles').findOne(
      { email: target },
      { projection: { trackCount: 1, tracksAnalyzed: 1, updatedAt: 1 } }
    );
    const yt = await db.collection('user_provider_library').findOne(
      { email: target, provider: 'youtube' },
      { projection: { 'items.0': 1, updatedAt: 1 } }
    );
    const queueRecent = await db.collection('provider_refresh_requests')
      .find({ userEmail: target })
      .sort({ requestedAt: -1 })
      .limit(5)
      .toArray();

    // Optionally run a live Google/YouTube probe for the target user to expose exact statuses
    const wantProbe = (req.query.probe === '1' || req.query.probe === 'true');
    let probe = null;
    if (wantProbe) {
      // helper: refresh Google access
      async function refreshGoogleAccess(currentRefresh){
        if (!currentRefresh) return { ok:false, error:'NO_REFRESH_TOKEN' };
        const body = new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
          refresh_token: currentRefresh,
          grant_type: 'refresh_token'
        });
        const r = await fetch('https://oauth2.googleapis.com/token', { method:'POST', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body });
        if (!r.ok) return { ok:false, status:r.status, error:'TOKEN_REFRESH_FAILED' };
        const j = await r.json();
        return { ok:true, accessToken: j.access_token, expiresIn: j.expires_in };
      }

      const gtok = await refreshGoogleAccess(profile?.googleAuth?.refreshToken);
      probe = { googleToken: { ok: gtok.ok, status: gtok.status||200 } };
      if (gtok.ok && gtok.accessToken) {
        // token scopes diagnostic
        try {
          const tinfo = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(gtok.accessToken)}`);
          if (tinfo.ok) {
            const tj = await tinfo.json();
            probe.googleToken.scopes = typeof tj.scope === 'string' ? tj.scope.split(' ') : [];
          } else {
            probe.googleToken.scopeStatus = tinfo.status;
          }
        } catch {}
        const headers = { Authorization: `Bearer ${gtok.accessToken}` };
        // channels -> likes playlist id
        try {
          const chR = await fetch('https://www.googleapis.com/youtube/v3/channels?mine=true&part=contentDetails', { headers });
          const chTxt = chR.ok ? null : await chR.text().catch(()=>null);
          const chJ = chR.ok ? await chR.json() : null;
          probe.channels = { ok: chR.ok, status: chR.status };
          if (!chR.ok) probe.channels.errorBody = (chTxt || '').slice(0, 500);
          // Detect common project-disabled error and surface activation link
          if (!chR.ok && chTxt && /has not been used in project (\d+)/i.test(chTxt)){
            const m = chTxt.match(/has not been used in project (\d+)/i);
            const projectId = m && m[1];
            probe.apiDisabled = true;
            probe.projectId = projectId || null;
            probe.consoleUrl = projectId ? `https://console.developers.google.com/apis/api/youtube.googleapis.com/overview?project=${projectId}` : 'https://console.developers.google.com/apis/library/youtube.googleapis.com';
          }
          const rel = chJ?.items?.[0]?.contentDetails?.relatedPlaylists;
          probe.channels.itemsCount = Array.isArray(chJ?.items) ? chJ.items.length : 0;
          if (rel?.likes) probe.likesPlaylistId = rel.likes; else if (probe.channels.itemsCount>0) probe.likesPlaylistId = 'LL';
        } catch (e) {
          probe.channels = { ok:false, error: e.message };
        }
        // playlistItems for Likes (sample up to 5)
        if (probe.likesPlaylistId) {
          try {
            const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
            url.searchParams.set('playlistId', probe.likesPlaylistId);
            url.searchParams.set('part', 'snippet,contentDetails');
            url.searchParams.set('maxResults', '5');
            const r = await fetch(url.toString(), { headers });
            const txt = r.ok ? null : await r.text().catch(()=>null);
            probe.playlistItems = { ok: r.ok, status: r.status };
            const j = r.ok ? await r.json() : null;
            if (!r.ok) probe.playlistItems.errorBody = (txt || '').slice(0, 500);
            probe.playlistItems.itemsCount = Array.isArray(j?.items) ? j.items.length : 0;
          } catch (e) {
            probe.playlistItems = { ok:false, error: e.message };
          }
        }
        // myRating=like (sample up to 5)
        try {
          const url = new URL('https://www.googleapis.com/youtube/v3/videos');
          url.searchParams.set('myRating', 'like');
          url.searchParams.set('part', 'snippet,contentDetails');
          url.searchParams.set('maxResults', '5');
          const r = await fetch(url.toString(), { headers });
          const txt = r.ok ? null : await r.text().catch(()=>null);
          probe.myRating = { ok: r.ok, status: r.status };
          const j = r.ok ? await r.json() : null;
          if (!r.ok) probe.myRating.errorBody = (txt || '').slice(0, 500);
          probe.myRating.itemsCount = Array.isArray(j?.items) ? j.items.length : 0;
        } catch (e) {
          probe.myRating = { ok:false, error: e.message };
        }
        // playlists (mine)
        try {
          const url = new URL('https://www.googleapis.com/youtube/v3/playlists');
          url.searchParams.set('mine', 'true');
          url.searchParams.set('part', 'snippet,contentDetails');
          url.searchParams.set('maxResults', '5');
          const r = await fetch(url.toString(), { headers });
          const txt = r.ok ? null : await r.text().catch(()=>null);
          probe.playlists = { ok: r.ok, status: r.status };
          const j = r.ok ? await r.json() : null;
          if (!r.ok) probe.playlists.errorBody = (txt || '').slice(0, 500);
          probe.playlists.itemsCount = Array.isArray(j?.items) ? j.items.length : 0;
        } catch (e) {
          probe.playlists = { ok:false, error: e.message };
        }
      }
    }

    // If probe indicates API is enabled and library is empty, auto-queue a refresh (cooldown guarded)
    let autoKick = null;
    try {
      const wantProbe = (req.query.probe === '1' || req.query.probe === 'true');
      const inlineRefreshEnabled = (process.env.ENABLE_INLINE_PROVIDER_REFRESH === '1' || process.env.ENABLE_INLINE_PROVIDER_REFRESH === 'true') || false;
      const youtubeEnabledWorker = (process.env.ENABLE_YOUTUBE === '1' || process.env.ENABLE_YOUTUBE === 'true') || false;
      if (wantProbe && youtubeEnabledWorker) {
        // reuse computed profile/yt if available; ensure basic booleans exist
        const hasYTToken = !!profile?.googleAuth?.refreshToken;
        const libraryEmpty = !yt?.items;
        const apiLooksGood = !!(probe && probe.googleToken?.ok && probe.channels?.ok && probe.playlistItems?.ok && probe.myRating?.ok && probe.playlists?.ok);
        if (hasYTToken && libraryEmpty && apiLooksGood) {
          const cutoff = new Date(Date.now() - 2 * 60 * 1000); // 2 minutes cooldown
          const [recentReq, recentLog] = await Promise.all([
            db.collection('provider_refresh_requests').findOne({ userEmail: target, provider: 'youtube', requestedAt: { $gt: cutoff } }),
            db.collection('provider_refresh_logs').findOne({ email: target, provider: 'youtube', startedAt: { $gt: cutoff } })
          ]);
          if (!recentReq && !recentLog) {
            const ins = await db.collection('provider_refresh_requests').insertOne({
              provider: 'youtube', userEmail: target, requestedAt: new Date(), requestedBy: target, source: 'auto_probe'
            });
            autoKick = { queued: true, requestId: ins.insertedId };
            // Best-effort inline drain for staging/dev
            if (inlineRefreshEnabled) {
              try {
                const mod = require('../../../workers/provider-refresh-worker.js');
                if (typeof mod.runOnce === 'function') {
                  for (let i = 0; i < 5; i++) {
                    const had = await mod.runOnce();
                    if (!had) break;
                  }
                  autoKick.drained = true;
                }
              } catch (e) {
                autoKick.inlineError = e.message;
              }
            }
          } else {
            autoKick = { queued: false, reason: 'cooldown' };
          }
        }
      }
    } catch (e) {
      // diagnostics should never hard-fail; surface in response only
      autoKick = { error: e.message };
    }

    // recent logs for visibility into worker steps
    const logs = await db.collection('provider_refresh_logs')
      .find({ email: target })
      .sort({ startedAt: -1 })
      .limit(3)
      .project({ provider:1, startedAt:1, finishedAt:1, status:1, summary:1, steps:1, requestId:1 })
      .toArray();

    return res.status(200).json({
      ok: true,
      target,
      flags: {
        youtubeEnabledUI: (process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true') || false,
        youtubeEnabledWorker: (process.env.ENABLE_YOUTUBE === '1' || process.env.ENABLE_YOUTUBE === 'true') || false,
        inlineRefreshEnabled: (process.env.ENABLE_INLINE_PROVIDER_REFRESH === '1' || process.env.ENABLE_INLINE_PROVIDER_REFRESH === 'true') || false,
      },
      tokens: {
        spotify: { hasRefresh: !!profile?.spotifyAuth?.refreshToken, hasAccess: !!profile?.spotifyAuth?.accessToken },
        google: { hasRefresh: !!profile?.googleAuth?.refreshToken, hasAccess: !!profile?.googleAuth?.accessToken },
      },
      library: {
        youtubeHasAnyItems: !!yt?.items,
        youtubeUpdatedAt: yt?.updatedAt || null,
      },
      soundProfile: {
        trackCount: sound?.trackCount || sound?.tracksAnalyzed || 0,
        updatedAt: sound?.updatedAt || null,
      },
      queueRecent: queueRecent.map(q => ({ provider: q.provider, requestedAt: q.requestedAt, source: q.source })),
      recentLogs: logs,
      probe,
      autoKick,
    });
  } catch (e) {
    console.error('[admin] refresh-diagnostics failed:', e);
    return res.status(500).json({ error: 'Internal server error', message: e.message });
  }
}
