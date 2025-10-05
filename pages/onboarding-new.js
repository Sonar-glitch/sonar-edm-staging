// Deprecated alternate onboarding implementation retained as a 30‑day shim.
// Canonical onboarding flow now lives in /pages/onboarding.js (more robust: fallback, retry, timeout, minimal profile creation).
// This file intentionally performs an immediate redirect to eliminate divergence while preserving any stale bookmarks.
// Removal target: after retention window (set a calendar reminder once alias metrics show near-zero hits).

export async function getServerSideProps() {
  return {
    redirect: {
      destination: '/onboarding',
      permanent: false
    }
  };
}

export default function LegacyOnboardingRedirect(){ return null; }
