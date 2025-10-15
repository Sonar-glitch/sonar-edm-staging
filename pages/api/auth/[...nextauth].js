// pages/api/auth/[...nextauth].js
// SURGICAL FIX: Only changed import syntax to resolve SpotifyProvider function issue
const NextAuth = require("next-auth").default;
const SpotifyProvider = require("next-auth/providers/spotify").default;
const GoogleProvider = require("next-auth/providers/google").default;
const { connectToDatabase } = require("../../../lib/mongodb");

export const authOptions = {
  trustHost: true,
  providers: [
    SpotifyProvider({
      clientId: process.env.SPOTIFY_CLIENT_ID,
      clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
      authorization: {
        url: 'https://accounts.spotify.com/authorize',
        params: {
          scope: 'user-read-email user-top-read user-read-recently-played user-read-private user-library-read'
        }
      }
    }),
    // Google OAuth (YouTube readonly)
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      authorization: {
        params: {
          // Ensure offline access for refresh_token and YouTube readonly scope
          access_type: 'offline',
          prompt: 'consent',
          scope: 'openid email profile https://www.googleapis.com/auth/youtube.readonly'
        }
      }
    })
  ],
  // Surface a clear log when env is not configured in staging
  ...( (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) ? {
    logger: {
      warn(code, ...message) {
        if (code === 'NO_SPOTIFY_ENV') return; // avoid loops
        console.warn('[auth] Spotify env missing:', {
          SPOTIFY_CLIENT_ID: !!process.env.SPOTIFY_CLIENT_ID,
          SPOTIFY_CLIENT_SECRET: !!process.env.SPOTIFY_CLIENT_SECRET,
          NEXTAUTH_URL: process.env.NEXTAUTH_URL || null
        }, ...message);
      }
    }
  } : {}),
  // Use NextAuth default cookie configuration to ensure state/CSRF handling works correctly
  // Extended session duration for better user experience
  session: {
    maxAge: 30 * 24 * 60 * 60, // 30 days
    updateAge: 24 * 60 * 60, // 24 hours
  },
  callbacks: {
    async jwt({ token, account, profile }) {
      // Initial sign in
      if (account && profile) {
        // Stash provider-scoped info on token and persist in DB for workers
        const provider = account.provider;
        token.profile = profile;
        token.provider = provider;
        token[`${provider}AccessToken`] = account.access_token;
        token[`${provider}RefreshToken`] = account.refresh_token || token[`${provider}RefreshToken`];
        token[`${provider}ExpiresAt`] = account.expires_at || (account.expires_in ? Math.floor(Date.now()/1000) + account.expires_in : undefined);

        // Persist refresh credentials for background workers
        try {
          const email = (profile.email || token.email || token.user?.email || '').toLowerCase();
          if (email) {
            const { db } = await connectToDatabase();
            if (provider === 'spotify') {
              await db.collection('userProfiles').updateOne(
                { email },
                { $set: {
                    'spotifyAuth.refreshToken': account.refresh_token || null,
                    'spotifyAuth.accessToken': account.access_token || null,
                    'spotifyAuth.expiresAt': token.spotifyExpiresAt || null,
                    'spotifyAuth.scope': account.scope || null,
                    updatedAt: new Date()
                  }
                },
                { upsert: true }
              );
            }
            if (provider === 'google') {
              await db.collection('userProfiles').updateOne(
                { email },
                { $set: {
                    'googleAuth.refreshToken': account.refresh_token || null,
                    'googleAuth.accessToken': account.access_token || null,
                    'googleAuth.expiresAt': token.googleExpiresAt || null,
                    'googleAuth.scope': account.scope || 'https://www.googleapis.com/auth/youtube.readonly',
                    'googleAuth.sub': profile.sub || null,
                    updatedAt: new Date()
                  }
                },
                { upsert: true }
              );
            }
          }
        } catch (e) {
          console.warn('[auth] failed to persist provider tokens:', e.message);
        }
      }
      
      // Return the token if Spotify is still valid (legacy fields)
      if (token.expiresAt && Date.now() < token.expiresAt * 1000) {
        return token;
      }
      
      // Token has expired, try to refresh it
      try {
        // Only attempt auto-refresh for Spotify here; Google will be refreshed on-demand by worker
        if (!token.refreshToken) {
          return token;
        }
        const response = await fetch("https://accounts.spotify.com/api/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Basic ${Buffer.from(
              `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
            ).toString("base64")}`,
          },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: token.refreshToken,
          }),
        });

        const data = await response.json();

        if (!response.ok) throw data;

        const next = {
          ...token,
          accessToken: data.access_token,
          expiresAt: Math.floor(Date.now() / 1000 + data.expires_in),
          refreshToken: data.refresh_token ?? token.refreshToken,
        };
        // Also mirror into provider-scoped keys for consistency
        next.spotifyAccessToken = next.accessToken;
        next.spotifyRefreshToken = next.refreshToken;
        next.spotifyExpiresAt = next.expiresAt;
        // Persist updated tokens for worker
        try {
          const email = (token?.profile?.email || token.email || '').toLowerCase();
          if (email) {
            const { db } = await connectToDatabase();
            await db.collection('userProfiles').updateOne(
              { email },
              { $set: {
                  'spotifyAuth.refreshToken': next.spotifyRefreshToken,
                  'spotifyAuth.accessToken': next.spotifyAccessToken,
                  'spotifyAuth.expiresAt': next.spotifyExpiresAt,
                  updatedAt: new Date()
                }
              }
            );
          }
        } catch {}
        return next;
      } catch (error) {
        console.error("Error refreshing access token", error);
        // Clear token on error to force re-authentication
        return { 
          ...token, 
          error: "RefreshAccessTokenError",
          accessToken: null 
        };
      }
    },
    async session({ session, token }) {
      session.accessToken = token.accessToken;
      session.error = token.error;
      
      // Add user profile data to session if available
      if (token.profile) {
        session.user = {
          ...session.user,
          id: token.profile.id,
          name: token.profile.display_name,
          email: token.profile.email,
          image: token.profile.images?.[0]?.url
        };
      }
      // Expose YouTube connection indicator
      session.providers = session.providers || {};
      session.providers.youtube = !!token.googleRefreshToken;
      
      return session;
    },
  },
  pages: {
  // Use orb homepage as the canonical sign-in surface
  signIn: "/",
    error: "/auth/error" // Updated to a dedicated error page
  },
  secret: process.env.NEXTAUTH_SECRET,
  // Enable debug in staging if explicitly requested via env
  debug: !!process.env.NEXTAUTH_DEBUG,
  // Important for Heroku deployment

  // Add event handlers for better debugging and monitoring
  events: {
    async signIn(message) {
      console.log("User signed in:", message.user.email);
    },
    async signOut(message) {
      console.log("User signed out");
    },
    async error(message) {
      console.error("Authentication error:", message);
    }
  }
};

export default NextAuth(authOptions);

