// Lightweight diagnostics for OAuth env configuration (no secrets exposed)
export default function handler(req, res) {
  const cid = process.env.SPOTIFY_CLIENT_ID || '';
  const csec = process.env.SPOTIFY_CLIENT_SECRET || '';
  const baseUrl = process.env.NEXTAUTH_URL || '';
  const secret = process.env.NEXTAUTH_SECRET || '';

  const gcid = process.env.GOOGLE_CLIENT_ID || '';
  const gcsec = process.env.GOOGLE_CLIENT_SECRET || '';

  const isPlaceholder = (v) => [
    'SET_VIA_ENV',
    '<SET_VIA_ENV>',
    'your_spotify_client_id',
    'your_spotify_client_secret',
    'your_google_client_id',
    'your_google_client_secret'
  ].some((p) => v.includes(p));

  const spotifyClientIdSet = Boolean(cid && !isPlaceholder(cid));
  const spotifyClientSecretSet = Boolean(csec && !isPlaceholder(csec));
  const googleClientIdSet = Boolean(gcid && !isPlaceholder(gcid));
  const googleClientSecretSet = Boolean(gcsec && !isPlaceholder(gcsec));

  const expectedSpotifyCallback = baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/auth/callback/spotify` : null;
  const expectedGoogleCallback = baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/auth/callback/google` : null;

  const youtubeEnabledUI = (process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true') || false;
  const youtubeEnabledWorker = (process.env.ENABLE_YOUTUBE === '1' || process.env.ENABLE_YOUTUBE === 'true') || false;
  const inlineRefreshEnabled = (process.env.ENABLE_INLINE_PROVIDER_REFRESH === '1' || process.env.ENABLE_INLINE_PROVIDER_REFRESH === 'true') || false;

  const adminEmails = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean);

  res.status(200).json({
    ok: true,
    nextauthUrlSet: Boolean(baseUrl),
    nextauthSecretSet: Boolean(secret),

    spotify: {
      clientIdSet: spotifyClientIdSet,
      clientSecretSet: spotifyClientSecretSet,
      expectedCallbackUrl: expectedSpotifyCallback
    },
    google: {
      clientIdSet: googleClientIdSet,
      clientSecretSet: googleClientSecretSet,
      expectedCallbackUrl: expectedGoogleCallback,
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      note: 'Ensure this scope is enabled in Google Cloud and consent screen is published.'
    },
    youtube: {
      uiEnabled: youtubeEnabledUI,
      workerEnabled: youtubeEnabledWorker
    },
    providersRefresh: {
      inlineEnabled: inlineRefreshEnabled,
      adminRunOnceEndpoint: '/api/admin/run-provider-refresh-once'
    },
    admin: {
      configuredEmails: adminEmails.length,
      hint: 'Set ADMIN_EMAILS to a comma-separated list to enable admin endpoints.'
    },

    nodeEnv: process.env.NODE_ENV || null,
    appName: process.env.HEROKU_APP_NAME || process.env.HOSTNAME || null,
    dyno: process.env.DYNO || null,
    timestamp: new Date().toISOString()
  });
}
