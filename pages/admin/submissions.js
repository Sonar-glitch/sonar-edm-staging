import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import { isAdmin } from '../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export async function getServerSideProps(ctx) {
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if (!session) return { redirect: { destination: '/api/auth/signin', permanent: false } };
  const ok = await isAdmin(session);
  if (!ok) return { notFound: true };
  const { client } = await sharedConnect();
  const db = client.db(DB_NAME);
  const pending = await db.collection('user_event_submissions')
    .find({ status: 'pending_review' })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
  return { props: { pending: JSON.parse(JSON.stringify(pending)) } };
}

export default function SubmissionsAdmin({ pending }) {
  const approve = async (id) => {
    await fetch('/api/admin/submissions/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    location.reload();
  };
  const reject = async (id) => {
    await fetch('/api/admin/submissions/reject', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    location.reload();
  };
  return (
    <div className="max-w-5xl mx-auto p-4">
      <h1 className="text-2xl font-semibold mb-4">Pending event submissions</h1>
      {pending.length === 0 && <div className="alert alert-info">No pending items.</div>}
      <div className="space-y-4">
        {pending.map(item => (
          <div key={item._id} className="card bg-base-100 shadow">
            <div className="card-body">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="card-title">{item.title}</h2>
                  <p className="text-sm text-gray-500">{new Date(item.startUtc).toLocaleString()} — {item.venue?.name}{item.venue?.city ? `, ${item.venue.city}` : ''}</p>
                  {item.flyerUrl && <img src={item.flyerUrl} alt="flyer" className="mt-2 max-h-40 rounded" />}
                  {item.tickets?.ticketUrl && <p className="text-sm mt-2"><a className="link" href={item.tickets.ticketUrl} target="_blank" rel="noreferrer">Ticket link</a></p>}
                  {item.notes && <p className="text-sm mt-2">Notes: {item.notes}</p>}
                  <p className="text-xs text-gray-500 mt-2">Submitted by: {item.submittedBy?.email}</p>
                </div>
                <div className="flex gap-2">
                  <button className="btn btn-success" onClick={() => approve(item._id)}>Approve</button>
                  <button className="btn btn-ghost" onClick={() => reject(item._id)}>Reject</button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
