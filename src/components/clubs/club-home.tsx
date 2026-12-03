import { useRouter } from 'expo-router';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { onboardingStyles as os, SectionLabel } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import type { MyClub } from '@/lib/api/clubs';
import { useClubMode } from '@/lib/club/club-mode';

import { CLUB, ClubCta, ClubLogo, ClubStatusChip } from './club-kit';

// CLUB MODE HOME (EVENTS_AND_CLUBS §2): the club's events and reach, never a personal feed. Events
// arrive with S2 prompt 03 (club_events + the Broadcast composer); this is the shell they land in.

export function ClubHome({ club }: { club: MyClub }) {
  const router = useRouter();
  const { exitClubMode } = useClubMode();

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <ClubLogo name={club.name} uri={club.logo_url} size={52} />
          <View style={styles.flex}>
            <Text style={styles.name} numberOfLines={1}>
              {club.name}
            </Text>
            <ClubStatusChip status={club.status} />
          </View>
          <Pressable
            onPress={() => void exitClubMode()}
            style={styles.switch}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Switch back to your own account">
            <Text style={styles.switchText}>Switch to you</Text>
          </Pressable>
        </View>

        <StatusCard club={club} />

        <SectionLabel>Events</SectionLabel>
        <View style={[os.card, styles.empty]}>
          <Icon name="megaphone" size={22} color={CLUB.accent} />
          <Text style={styles.emptyTitle}>No events yet</Text>
          <Text style={[os.note, styles.center]}>
            {club.status === 'verified'
              ? 'Broadcast an event and it lights up its place on the campus map.'
              : 'Draft your first event now. It goes out to campus once the club is confirmed.'}
          </Text>
          <ClubCta label="Broadcast an event" onPress={() => router.push('/club/broadcast' as never)} style={styles.emptyCta} />
        </View>

        <SectionLabel>Reach</SectionLabel>
        <View style={[os.card, styles.reach]}>
          <Stat value={club.status === 'verified' ? 'Campus' : 'Drafts only'} label="Who sees your events" />
          <View style={styles.divider} />
          <Stat value={String(club.admin_count)} label={club.admin_count === 1 ? 'Exec' : 'Execs'} />
        </View>

        {club.default_links.length > 0 ? (
          <>
            <SectionLabel>Default links</SectionLabel>
            <View style={styles.links}>
              {club.default_links.map((l) => (
                <Pressable key={`${l.label}-${l.url}`} onPress={() => void Linking.openURL(l.url)} style={styles.link} accessibilityRole="link" accessibilityLabel={l.label}>
                  <Text style={styles.linkText}>{l.label}</Text>
                  <Icon name="external" size={12} color={CLUB.accent} />
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function StatusCard({ club }: { club: MyClub }) {
  if (club.status === 'verified') return null;
  if (club.status === 'revoked') {
    return (
      <View style={[os.card, styles.status, styles.statusRevoked]}>
        <Text style={styles.statusTitle}>This club’s page is turned off</Text>
        <Text style={os.note}>Its events aren’t shown to anyone. Contact Philoi if you think that’s a mistake.</Text>
      </View>
    );
  }
  return (
    <View style={[os.card, styles.status]}>
      <Text style={styles.statusTitle}>Waiting on confirmation</Text>
      <Text style={os.note}>
        {club.on_roster && club.contact_hint
          ? `Once someone with ${club.contact_hint} confirms, the green check turns on and your events reach campus.`
          : 'The Philoi team will confirm this club. Until then you can draft events, but they reach no one.'}
      </Text>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={os.note}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { paddingHorizontal: 18, paddingBottom: 120 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 4 },
  name: { fontFamily: Fonts.black, fontSize: 22, color: V2.ink, marginBottom: 4 },
  switch: { borderRadius: 999, borderWidth: 1, borderColor: V2.line, paddingHorizontal: 12, paddingVertical: 7 },
  switchText: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: V2.dim },
  status: { marginTop: 16, borderColor: CLUB.line, backgroundColor: CLUB.soft },
  statusRevoked: { borderColor: 'rgba(255,107,107,0.4)', backgroundColor: 'rgba(255,107,107,0.08)' },
  statusTitle: { fontFamily: Fonts.bodyBold, fontSize: 14.5, color: V2.ink, marginBottom: 4 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 22 },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink },
  center: { textAlign: 'center' },
  emptyCta: { alignSelf: 'stretch', marginTop: 12 },
  reach: { flexDirection: 'row', alignItems: 'center' },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: Fonts.black, fontSize: 18, color: V2.ink },
  divider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: V2.line },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1, borderColor: CLUB.line, paddingHorizontal: 12, paddingVertical: 7 },
  linkText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: CLUB.accent },
});
