# Staging Environment Matrix (Heroku)

Authoritative list of environment variables to set on the staging app (users/sonar-edm-user). This ensures provider refresh, OAuth, and the dashboard work end-to-end.

Current Staging Baseline (authoritative)
- App URL: https://sonar-edm-staging-ef96efd71e8e.herokuapp.com
- Admin email(s): furqanz.email@gmail.com
- Provider Refresh mode: Inline ENABLED (ENABLE_INLINE_PROVIDER_REFRESH=1)
- YouTube: ENABLED (Google OAuth configured; youtube.readonly scope)

Core NextAuth
- NEXTAUTH_URL = https://<app>.herokuapp.com
- NEXTAUTH_SECRET = <random strong secret>

MongoDB
- MONGODB_URI = mongodb+srv://<user>:<pass>@<cluster>/<dbName>
- MONGODB_DB = <dbName>  (optional if embedded in URI)

Spotify OAuth
- SPOTIFY_CLIENT_ID = <client id>
- SPOTIFY_CLIENT_SECRET = <client secret>
- Redirect URI to add in Spotify dashboard: ${NEXTAUTH_URL}/api/auth/callback/spotify

Google OAuth (YouTube)
- GOOGLE_CLIENT_ID = 727727766680-54kh260b3kf26t4e47mvcg491ekarie0.apps.googleusercontent.com
- GOOGLE_CLIENT_SECRET = <set in Heroku config> (stored locally at users/sonar-edm-user/.secrets/google-staging.env; NOT committed)
- Required scope: https://www.googleapis.com/auth/youtube.readonly
- Redirect URI to add in Google Cloud: ${NEXTAUTH_URL}/api/auth/callback/google

YouTube feature flags
- NEXT_PUBLIC_ENABLE_YOUTUBE = 1        (enables UI elements)
- ENABLE_YOUTUBE = 1                    (enables worker ingestion)

Provider refresh
- ENABLE_INLINE_PROVIDER_REFRESH = 1     (enabled on staging)
- ADMIN_EMAILS = furqanz.email@gmail.com (enables admin endpoints like /api/admin/run-provider-refresh-once)

Optional operational flags
- ROBUST_FETCH_URL = https://<robust-fetch-app>.herokuapp.com/fetch
- MIN_REAL_TRACKS = 5  (dashboard gating for demo vs real)

Heroku dynos (Procfile)
- web: npm start
- providers: node workers/provider-refresh-worker.js
- worker: node workers/cityQueueProcessor.js

For quick verification
- Open GET /api/auth/env-status
  - nextauthUrlSet and nextauthSecretSet should be true
  - spotify.clientIdSet/clientSecretSet: true
  - google.clientIdSet/clientSecretSet: true
  - youtube.uiEnabled: true
  - youtube.workerEnabled: true
  - providersRefresh.inlineEnabled: true
  - admin.configuredEmails >= 1

E2E Refresh smoke (after setting env)
1) Sign in on staging. Connect Spotify. Optionally connect Google (YouTube).
2) Click Refresh on the Connected Services card.
3) If inline mode is enabled, the queue will process immediately. Without inline mode, scale the providers dyno.
4) Visit GET /api/user/cached-dashboard-data?debug=1 (authenticated)
   - Expect cacheState: HIT after a minute, tracksAnalyzed > 0, dataSources.spotify.isReal true.

If stuck on MISS or 0 tracks
- Confirm /api/auth/env-status
- Ensure providers dyno is scaled or inline refresh flag is set
- Use POST /api/admin/run-provider-refresh-once (admin-only) to process one iteration
