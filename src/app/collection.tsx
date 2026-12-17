import { Redirect, useLocalSearchParams } from 'expo-router';

import { useAuth } from '@/lib/auth/auth-context';

// Spec 24 #14 — the Collection screen is gone. This file is only here so an old `/collection`
// link (deep link, push payload, a stale share) lands on the person's profile instead of a 404.
// `collection` stays in reserved-handles so nobody can claim the path as a handle.
export default function CollectionRedirect() {
  const { userId } = useLocalSearchParams<{ userId?: string }>();
  const { profile } = useAuth();

  if (!userId || userId === profile?.id) return <Redirect href="/profile" />;
  return <Redirect href={{ pathname: '/friend-profile', params: { userId } }} />;
}
