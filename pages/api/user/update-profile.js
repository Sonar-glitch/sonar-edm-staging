// pages/api/user/update-profile.js
// Updates the current user's basic profile fields in MongoDB (userProfiles)

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { name, email: contactEmail, image } = req.body || {};

    // Basic input sanitization
    const safeName = typeof name === 'string' ? name.trim().slice(0, 120) : undefined;
    const safeImage = typeof image === 'string' ? image.trim().slice(0, 512) : undefined;
    const safeContactEmail = typeof contactEmail === 'string' ? contactEmail.trim().toLowerCase().slice(0, 254) : undefined;

    const { db } = await connectToDatabase();
    const identityEmail = String(session.user.email).toLowerCase();

    const update = { $set: { updatedAt: new Date(), email: identityEmail } };
    if (safeName !== undefined && safeName !== '') update.$set.displayName = safeName;
    if (safeImage !== undefined) update.$set.imageUrl = safeImage;
    if (safeContactEmail !== undefined && safeContactEmail) update.$set.contactEmail = safeContactEmail;

    const result = await db.collection('userProfiles').updateOne(
      { email: identityEmail },
      update,
      { upsert: true }
    );

    // Return the updated lightweight profile snapshot
    const updated = await db.collection('userProfiles').findOne(
      { email: identityEmail },
      { projection: { _id: 0, email: 1, displayName: 1, imageUrl: 1, contactEmail: 1, updatedAt: 1 } }
    );

    return res.status(200).json({ success: true, result, profile: updated });
  } catch (error) {
    console.error('❌ update-profile error:', error);
    return res.status(500).json({ error: 'Internal server error', message: error?.message });
  }
}
