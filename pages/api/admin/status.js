import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin as legacyIsAdmin } from '../../../lib/admin';

export default async function handler(req, res) {
  const session = await getServerSession(req, res, authOptions);
  const email = session?.user?.email?.toLowerCase() || '';
  // Primary: ADMIN_EMAILS env (comma-separated). Fallback: legacy DB-based admin check
  const adminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(s=> s.trim().toLowerCase())
    .filter(Boolean);
  let ok = false;
  if (adminEmails.length) {
    ok = !!email && adminEmails.includes(email);
  } else {
    ok = await legacyIsAdmin(session);
  }
  return res.status(200).json({ isAdmin: !!ok, via: adminEmails.length? 'env':'db' });
}
