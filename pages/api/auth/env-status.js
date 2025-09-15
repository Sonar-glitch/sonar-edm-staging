// Lightweight diagnostics for OAuth env configuration (no secrets exposed)
export default function handler(req, res) {
  const cid = process.env.SPOTIFY_CLIENT_ID || '';
  const csec = process.env.SPOTIFY_CLIENT_SECRET || '';
  const baseUrl = process.env.NEXTAUTH_URL || '';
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
    nodeEnv: process.env.NODE_ENV || null,
    mongodbDb: process.env.MONGODB_DB || process.env.DB || null,
    expectedDbName: process.env.EXPECTED_DB_NAME || null,
    allowDbNamePrefix: process.env.ALLOW_DB_NAME_PREFIX || null,
    appName: process.env.HEROKU_APP_NAME || process.env.HOSTNAME || null,
    timestamp: new Date().toISOString()
  });
}
