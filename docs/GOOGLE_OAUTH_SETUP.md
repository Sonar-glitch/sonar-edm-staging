# Google OAuth (YouTube) Setup Guide

This enables users to connect Google so the app can read YouTube Likes/Playlists and blend them into taste. It uses NextAuth’s Google provider with the YouTube Data API scope.

Prerequisites
- Access to a Google Cloud project (or create one)
- Staging app URL: https://sonar-edm-staging-ef96efd71e8e.herokuapp.com

Step 1: Create OAuth consent screen
1) Go to https://console.cloud.google.com/apis/credentials
2) Configure OAuth consent screen
   - User Type: External
   - App name: Sonar EDM (Staging)
   - Support email: your email
   - Authorized domains: herokuapp.com
   - Developer contact: your email
   - Publish the app (testing mode limits token lifetime)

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
