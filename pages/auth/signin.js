import { getProviders, signIn, getCsrfToken } from "next-auth/react";
import { useRouter } from "next/router";
import Head from "next/head";
import styles from "@/styles/Signin.module.css";

export default function SignIn({ providers, csrfToken, spotifyEnvOk, expectedCallbackUrl }) {
  const router = useRouter();
  const { error } = router.query;

  return (
    <>
      <Head>
        <title>Sign In | Sonar</title>
      </Head>
      <div className={styles.container}>
        <div className={styles.card}>
          <div className={styles.logo}>TIKO</div>
          <h1 className={styles.title}>Sign in to your account</h1>
          {!spotifyEnvOk && (
            <div className={styles.error} style={{ marginBottom: '1rem' }}>
              <strong>Admin action required:</strong> Spotify sign-in isn't configured for this deploy.<br />
              Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in the environment and add this Redirect URI in the Spotify dashboard:<br />
              <code style={{ fontSize: '0.9em' }}>{expectedCallbackUrl}</code><br />
              The Spotify button is disabled until this is fixed.
            </div>
          )}
          
          {error && (
            <div className={styles.error}>
              {error === "CredentialsSignin" 
                ? "Sign in failed. Check the details you provided are correct." 
                : "An error occurred while signing in. Please try again."}
            </div>
          )}
          
          <div className={styles.providers}>
    {Object.values(providers).map((provider) => (
              <div key={provider.name}>
                <button
                  className={styles.providerButton}
      onClick={() => signIn(provider.id, { callbackUrl: '/users/dashboard' })}
      disabled={provider.name === 'Spotify' && !spotifyEnvOk}
      aria-disabled={provider.name === 'Spotify' && !spotifyEnvOk}
      title={provider.name === 'Spotify' && !spotifyEnvOk ? 'Spotify OAuth not configured' : undefined}
                >
                  <span className={styles.providerIcon}>
                    {provider.name === "Spotify" ? "🎵" : "👤"}
                  </span>
                  <span>Sign in with {provider.name}</span>
                </button>
              </div>
            ))}
          </div>
          
          <p className={styles.terms}>
            By signing in, you agree to our Terms of Service and Privacy Policy.
          </p>
        </div>
      </div>
    </>
  );
}

export async function getServerSideProps(context) {
  const providers = await getProviders();
  const csrfToken = await getCsrfToken(context);
  // Determine if Spotify OAuth is properly configured without leaking secrets
  const cid = process.env.SPOTIFY_CLIENT_ID || '';
  const csec = process.env.SPOTIFY_CLIENT_SECRET || '';
  const isPlaceholder = (v) => [
    'SET_VIA_ENV',
    '<SET_VIA_ENV>',
    'your_spotify_client_id',
    'your_spotify_client_secret'
  ].some(p => v.includes(p));
  const spotifyEnvOk = Boolean(cid && csec && !isPlaceholder(cid) && !isPlaceholder(csec));
  const baseUrl = process.env.NEXTAUTH_URL || '';
  const expectedCallbackUrl = baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/auth/callback/spotify` : '/api/auth/callback/spotify';
  return {
    props: { providers, csrfToken, spotifyEnvOk, expectedCallbackUrl },
  };
}
