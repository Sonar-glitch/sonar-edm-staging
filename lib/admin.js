import { connectToDatabase as sharedConnect } from './mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';
// Default admin email provided by product owner; env ADMIN_EMAIL still takes precedence if set.
const DEFAULT_ADMIN_EMAIL = 'furqanz.email@gmail.com';

export async function getAdminEmail(db) {
  const envAdmin = process.env.ADMIN_EMAIL ? String(process.env.ADMIN_EMAIL).toLowerCase() : null;
  if (envAdmin) return envAdmin;
  const doc = await db.collection('app_config').findOne({ _id: 'admin' });
  if (doc?.email) return String(doc.email).toLowerCase();
  if (DEFAULT_ADMIN_EMAIL) {
    await setAdminEmail(db, DEFAULT_ADMIN_EMAIL);
    return DEFAULT_ADMIN_EMAIL.toLowerCase();
  }
  return null;
}

export async function setAdminEmail(db, email) {
  if (!email) return null;
  const e = String(email).toLowerCase();
  await db.collection('app_config').updateOne(
    { _id: 'admin' },
    { $set: { email: e, setAt: new Date() } },
    { upsert: true }
  );
  return e;
}

// Returns true if the user is the admin.
export async function isAdmin(session) {
  if (!session?.user?.email) return false;
  const { client } = await sharedConnect();
  const db = client.db(DB_NAME);
  const adminEmail = await getAdminEmail(db);
  return session.user.email.toLowerCase() === (adminEmail || '').toLowerCase();
}
