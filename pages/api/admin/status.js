import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';

export default async function handler(req, res) {
  const session = await getServerSession(req, res, authOptions);
  const ok = await isAdmin(session);
  return res.status(200).json({ isAdmin: !!ok });
}
