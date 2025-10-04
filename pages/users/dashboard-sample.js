// Legacy placeholder: this page was replaced by dedicated /login and /users/dashboard.
// Keep as a lightweight redirect so any stale links still function.

export async function getServerSideProps() {
  return {
    redirect: {
      destination: '/login',
      permanent: false,
    }
  };
}

export default function DashboardSampleRedirect() {
  return null;
}
