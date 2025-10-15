# Google OAuth (YouTube) Setup Guide

This enables users to connect Google so the app can read YouTube Likes/Playlists and blend them into taste. It uses NextAuth’s Google provider with the YouTube Data API scope.

Prerequisites
- Access to a Google Cloud project (or create one)
- Staging app URL: https://sonar-edm-staging-ef96efd71e8e.herokuapp.com

Step 1: Configure consent (new Google Auth Platform UI)
1) Go to https://console.cloud.google.com/apis/credentials (or Google Auth Platform)
2) In the left menu, use these pages:
   - Audience: Set User type to External (Public). If it’s already set, you won’t see a selector on the client creation page.
   - Branding: Set App name (e.g., Sonar EDM – Staging), support email, and branding basics.
   - Data access (optional now): You don’t need to pre-add scopes; the app requests youtube.readonly at auth time.
   - Verification Center (optional): For staging you can stay in Testing (short token lifetime). For longer-lived tokens, publish to Production; verification may be requested depending on scopes.
   - Test users: While in Testing, add any Google accounts that should be able to sign in under Audience > Test users (limit ~100). Non-test users will be blocked until you publish.

Notes
- If you don’t see a “User type” dropdown while creating the client (like in your screenshot), it’s because the type is configured under Audience. Set it there first, then return to Clients to create the OAuth client.
- Authorized domains are auto-added when you add redirect URIs. You don’t need to pre-add herokuapp.com.

Step 2: Enable YouTube Data API v3
1) Go to APIs & Services > Library
2) Search for “YouTube Data API v3” and click Enable

Step 3: Create OAuth Client credentials
1) Go to APIs & Services > Credentials > Create Credentials > OAuth client ID
2) Application type: Web application
3) Name: sonar-edm-staging-ef96efd71e8e
4) Authorized JavaScript origins (optional):
   - https://sonar-edm-staging-ef96efd71e8e.herokuapp.com
5) Authorized redirect URIs (required):
   - https://sonar-edm-staging-ef96efd71e8e.herokuapp.com/api/auth/callback/google
6) Save and copy the Client ID and Client Secret

Step 4: Set Heroku env vars on staging
- GOOGLE_CLIENT_ID = <copied client id>
- GOOGLE_CLIENT_SECRET = <copied client secret>
- NEXTAUTH_URL = https://sonar-edm-staging-ef96efd71e8e.herokuapp.com
- NEXTAUTH_SECRET = <already set>
- NEXT_PUBLIC_ENABLE_YOUTUBE = 1
- ENABLE_YOUTUBE = 1

Step 5: Verify env status
- Visit /api/auth/env-status
  - google.clientIdSet/clientSecretSet should be true
  - youtube.uiEnabled and youtube.workerEnabled should reflect the flags

Step 6: Connect Google in the app
1) Sign in to the staging app
2) Open the Connected Services card on the dashboard
3) Click Connect Google (YouTube)
4) Approve the youtube.readonly scope

Step 7: Refresh provider
1) Click Refresh in Connected Services
2) If inline mode is enabled, processing starts immediately; otherwise ensure the providers dyno is running
3) Check /api/user/cached-dashboard-data?debug=1 (authenticated)
   - You should see a youtube source present with items > 0 once Likes/Playlists are ingested

Troubleshooting
- 400 redirect_uri_mismatch: Ensure the redirect URL exactly matches the one set in Google Cloud
- 403 scope not granted: Confirm youtube.readonly is requested and consent screen is published
- Env-status still false: Re-deploy after setting env vars or restart dyno to pick up changes
- Don’t see “User type: External” where expected: Go to Google Auth Platform > Audience to set it. On the client creation screen it’s not shown.

Additional 403 cases (YouTube account specifics)
- 403 youtubeSignupRequired / channels/playlists/myRating all 403:
   - Cause: The Google account does not have a YouTube channel yet. The YouTube Data API requires an initialized channel for user-scoped endpoints (channels?mine, playlists?mine, videos?myRating).
   - Fix (one-time, no upload needed):
      1) Visit https://www.youtube.com/ while signed in with the same Google account
      2) Click your avatar > Create a channel (or open YouTube Studio and follow the prompt)
      3) Optionally like a couple of videos so Likes exist
      4) Return to the app and click Refresh for YouTube
   - After this, /api/qa/refresh-diagnostics?probe=1 should show channels/playlists/myRating status 200 with non-zero items.
- 403 accessNotConfigured / API disabled in project:
   - Ensure “YouTube Data API v3” is enabled in the SAME Google Cloud project that issued your OAuth Client ID/Secret.
   - Re-test /api/qa/refresh-diagnostics?probe=1.
- Testing mode restrictions:
   - If your OAuth consent is in Testing, add this Google account under Audience > Test users, or publish to Production.
