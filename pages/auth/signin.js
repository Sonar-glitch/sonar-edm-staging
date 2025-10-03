import { getProviders, signIn, getCsrfToken } from 'next-auth/react';
import Head from 'next/head';
import { useRouter } from 'next/router';

export default function SignIn({ providers = {}, csrfToken, spotifyEnvOk, expectedCallbackUrl }) {
  const router = useRouter();
  const { error } = router.query || {};

  return (
    <div className="min-h-screen bg-black text-white flex items-center justify-center px-6">
      <Head>
        <title>TIKO • Sign in</title>
      </Head>
      <div className="w-full max-w-md">
        {/* Brand */}
        <div className="flex flex-col items-center mb-8">
          <div className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-cyan-400 to-fuchsia-500 bg-clip-text text-transparent">
            TIKO
          </div>
          <p className="mt-2 text-sm text-white/70">Your personal EDM radar</p>
        </div>

        {/* Card */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-6 shadow-2xl space-y-4">
          {!spotifyEnvOk && (
            <div className="text-sm bg-yellow-500/10 border border-yellow-500/30 text-yellow-200 rounded-lg p-3">
              <p className="font-medium">Admin action required</p>
              <p className="mt-1">
                Spotify sign-in isn't configured. Set <code className="text-white">SPOTIFY_CLIENT_ID</code> and <code className="text-white">SPOTIFY_CLIENT_SECRET</code>.
              </p>
              <p className="mt-1 break-all">
                Redirect URI: <code className="text-white">{expectedCallbackUrl}</code>
              </p>
            </div>
          )}

          {error && (
            <div className="text-sm bg-red-500/10 border border-red-500/30 text-red-200 rounded-lg p-3">
              {error === 'CredentialsSignin' ? 'Sign in failed. Check your details.' : 'An error occurred while signing in.'}
            </div>
          )}

          {Object.values(providers).length === 0 && (
            <p className="text-sm text-white/70">No providers configured. Please try again later.</p>
          )}

          {Object.values(providers).map((provider) => (
            <button
              key={provider.name}
              onClick={() => signIn(provider.id, { callbackUrl: '/users/dashboard' })}
              className={`w-full py-3 rounded-xl transition shadow-lg bg-gradient-to-r from-cyan-500 to-fuchsia-500 hover:from-cyan-400 hover:to-fuchsia-400 ${
                provider.name === 'Spotify' && !spotifyEnvOk ? 'opacity-50 cursor-not-allowed' : ''
              }`}
              disabled={provider.name === 'Spotify' && !spotifyEnvOk}
              aria-disabled={provider.name === 'Spotify' && !spotifyEnvOk}
              title={provider.name === 'Spotify' && !spotifyEnvOk ? 'Spotify OAuth not configured' : undefined}
            >
              Continue with {provider.name}
            </button>
          ))}

          {/* CSRF for credentials providers if needed */}
          {csrfToken && <input type="hidden" name="csrfToken" defaultValue={csrfToken} />}
        </div>

        <p className="mt-4 text-center text-xs text-white/50">
          By continuing you agree to the Terms and acknowledge the Privacy Policy.
        </p>
      </div>
    </div>
  );
}

export async function getServerSideProps(context) {
  const providers = (await getProviders().catch(() => ({}))) || {};
  const csrfToken = await getCsrfToken(context);
  // Determine if Spotify OAuth is properly configured without leaking secrets
  const cid = process.env.SPOTIFY_CLIENT_ID || '';
  const csec = process.env.SPOTIFY_CLIENT_SECRET || '';
  const isPlaceholder = (v) => [
    'SET_VIA_ENV',
    '<SET_VIA_ENV>',
    'your_spotify_client_id',
    'your_spotify_client_secret'
  ].some((p) => v && v.includes && v.includes(p));
  const spotifyEnvOk = Boolean(cid && csec && !isPlaceholder(cid) && !isPlaceholder(csec));
  const baseUrl = process.env.NEXTAUTH_URL || '';
  const expectedCallbackUrl = baseUrl
    ? `${baseUrl.replace(/\/$/, '')}/api/auth/callback/spotify`
    : '/api/auth/callback/spotify';
  return { props: { providers, csrfToken, spotifyEnvOk, expectedCallbackUrl } };
}
