// /login is an alias that redirects to the root (/) which hosts the canonical orb login surface.
// Keep this file minimal to avoid duplication and build errors.
export async function getServerSideProps() {
  return {
    redirect: {
      destination: '/',
      permanent: false,
    }
  };
}

export default function LoginRedirect() { return null; }

// Historical note: Full login UI (orb, providers, magic link) now lives in pages/index.js.
// Removed large component & duplicate default exports that previously broke deployment.
