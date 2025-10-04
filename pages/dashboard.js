// pages/dashboard.js - TIKO Master Plan Implementation
// 🎯 Complete authentication flow with onboarding integration
// Unified Single Page: always render the provided mobile redesign login/entry page.
// Regardless of authentication state, we purposely do NOT branch to any personalized dashboard yet.
// This keeps the experience in the exact single-page mode requested.

// /pages/dashboard.js now acts as a canonical redirect to /users/dashboard.
// Option A chosen: keep only /users/dashboard as the real dashboard.

export async function getServerSideProps() {
  return {
    redirect: {
      destination: '/users/dashboard',
      permanent: false,
    }
  };
}

export default function DashboardCanonicalRedirect() { return null; }
