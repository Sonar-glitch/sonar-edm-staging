// Lightweight diagnostics for OAuth env configuration (no secrets exposed)
export default function handler(req, res) {
  const cid = process.env.SPOTIFY_CLIENT_ID || '';
  const csec = process.env.SPOTIFY_CLIENT_SECRET || '';
  const baseUrl = process.env.NEXTAUTH_URL || '';
  const adminKeys = {
    ADMIN_API_KEY: Boolean(process.env.ADMIN_API_KEY),
    ADMIN_API_TOKEN: Boolean(process.env.ADMIN_API_TOKEN),
    HEROKU_API_KEY: Boolean(process.env.HEROKU_API_KEY),
    API_KEY: Boolean(process.env.API_KEY),
    ADMIN_API: Boolean(process.env.ADMIN_API),
    X_API_KEY: Boolean(process.env.X_API_KEY),
  };
  const isPlaceholder = (v) => [
    'SET_VIA_ENV',
    '<SET_VIA_ENV>',
    'your_spotify_client_id',
    'your_spotify_client_secret'
  ].some((p) => v.includes(p));

  const spotifyClientIdSet = Boolean(cid && !isPlaceholder(cid));
  const spotifyClientSecretSet = Boolean(csec && !isPlaceholder(csec));
  const expectedCallbackUrl = baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/auth/callback/spotify` : null;

  res.status(200).json({
    ok: true,
    spotifyClientIdSet,
    spotifyClientSecretSet,
    nextauthUrlSet: Boolean(baseUrl),
    expectedCallbackUrl,
    adminKeys,
    acceptedAdminHeaders: ['x-api-key','x-admin-api-key','x-admin-apikey','Authorization: Bearer <token>'],
    nodeEnv: process.env.NODE_ENV || null,
    appName: process.env.HEROKU_APP_NAME || process.env.HOSTNAME || null,
    timestamp: new Date().toISOString()
  });
}
