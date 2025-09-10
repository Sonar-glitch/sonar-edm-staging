import dynamic from 'next/dynamic';
import UserEventSuggestForm from '@/components/UserEventSuggestForm';

export default function SuggestPage() {
  return (
    <div className="max-w-2xl mx-auto p-4">
      <h1 className="text-2xl font-semibold mb-2">Suggest an event</h1>
      <p className="text-sm text-gray-500 mb-4">Share an event you know about. We’ll review and add it to the feed.</p>
      <UserEventSuggestForm />
    </div>
  );
}
