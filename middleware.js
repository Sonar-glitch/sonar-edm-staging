import { withAuth } from "next-auth/middleware";

export default withAuth(
  function middleware(req) {
    // No custom logic; rely on callbacks and authorized below
  },
  {
    callbacks: {
      authorized: ({ token, req }) => {
        // If a token exists, the user is authenticated
        if (token) return true;
        // Otherwise, allow only public pages; protected matchers below will redirect
        return false;
      },
    },
    pages: {
      signIn: '/', // send unauthenticated users to branded root (orb)
    },
  }
);

// Protect all /users and API user endpoints
export const config = {
  matcher: [
    '/users/:path*',
    '/api/user/:path*',
    // Also guard legacy redirect entry so SSR can redirect unauthenticated safely
    '/music-taste'
  ],
};
