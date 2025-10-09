import { getServerSession } from 'next-auth/next';
import { authOptions } from '../pages/api/auth/[...nextauth]';

// Generic SSR auth guard for pages under /users/*
export async function getServerSideProps(ctx) {
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if (!session) {
    const cb = encodeURIComponent(ctx.resolvedUrl || ctx.req?.url || '/');
    return { redirect: { destination: `/auth/signin?callbackUrl=${cb}`, permanent: false } };
  }
  return { props: {} };
}
