import dynamic from 'next/dynamic';
import AppLayout from '../../components/AppLayout';

// Use existing rich Music Taste page if present; otherwise fallback to compact overview
const MusicTastePage = dynamic(() => import('../../pages/music-taste'), { ssr: false });

export default function UserMusicTaste() {
  return (
    <AppLayout>
      <MusicTastePage />
    </AppLayout>
  );
}
