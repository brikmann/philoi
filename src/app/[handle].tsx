import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/ui/primary-button';
import { Screen } from '@/components/ui/screen';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';
import { supabase } from '@/lib/supabase';

import { FriendProfileView } from './friend-profile';

// philoi.app/<handle> (and /@<handle>) — a profile by its handle, so a person's page has a URL you
// can type or paste. Static routes always match first (/settings is Settings, never @settings), and
// lib/reserved-handles.ts keeps those names from being claimed.
//
// Behind the signed-in guard like /friend-profile: profiles are not readable signed out.

type Lookup = { handle: string; id: string | null };

function normalize(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? '').replace(/^@/, '').trim().toLowerCase();
}

export default function HandleProfileScreen() {
  const router = useRouter();
  const { handle: raw } = useLocalSearchParams<{ handle: string }>();
  const handle = normalize(raw);
  const { profile: me } = useAuth();
  const [lookup, setLookup] = useState<Lookup | null>(null);

  useEffect(() => {
    let live = true;
    supabase
      .from('profiles')
      .select('id')
      .eq('handle', handle)
      .maybeSingle()
      .then(({ data }) => {
        if (live) setLookup({ handle, id: data?.id ?? null });
      });
    return () => {
      live = false;
    };
  }, [handle]);

  if (me?.handle && me.handle.toLowerCase() === handle) return <Redirect href="/profile" />;
  if (!lookup || lookup.handle !== handle) return <Screen />;
  if (lookup.id) return <FriendProfileView userId={lookup.id} />;

  return (
    <Screen>
      <View style={styles.wrap}>
        <Text style={styles.title}>No one goes by @{handle}</Text>
        <Text style={styles.body}>Check the spelling, or find them from search.</Text>
        <PrimaryButton label="Search" onPress={() => router.replace('/search')} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'center', gap: Spacing.three, padding: Spacing.four },
  title: { fontFamily: Fonts.display, fontSize: 24, color: Colors.ink },
  body: { fontFamily: Fonts.body, fontSize: 15, color: Colors.spaceDim },
});
