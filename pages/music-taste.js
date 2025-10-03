// pages/music-taste.js (canonical redirect)
// Always redirect this legacy route to the unified weighted UI at /users/music-taste
export async function getServerSideProps() {
  return {
    redirect: {
      destination: '/users/music-taste',
      permanent: false,
    },
  };
}

// This component is never rendered because of the redirect above.
// Keep it minimal to avoid any client-side code execution or build-time issues.
export default function LegacyMusicTasteRedirect() {
  return null;
}

