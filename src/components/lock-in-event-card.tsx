import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Image as RNImage, Pressable, StyleSheet, Text, View } from 'react-native';

import { GymClipThumbnail } from '@/components/gym-clip-player';
import { PhotoViewer } from '@/components/photo-viewer';
import { ReactionBar } from '@/components/reaction-bar';
import { GYM_VIDEO_CLIPS_ENABLED } from '@/constants/feature-flags';
import { DisciplineIcon } from '@/components/ui/discipline-icon';
import { Colors, Fonts, Radius } from '@/constants/theme';
import type { FeedCheckIn } from '@/lib/api/check-ins';
import { useAuth } from '@/lib/auth/auth-context';
import { fetchCheckInClips } from '@/lib/api/gym-clips';
import { formatDistanceKm, formatPacePerKm, formatSessionDuration } from '@/lib/format';
import { GOAL_TYPE_GLYPH, GOAL_TYPE_META } from '@/lib/goal-types';
import { openStravaActivity } from '@/lib/strava';
import { supabase } from '@/lib/supabase';
import type { WorkoutSet } from '@/types/database';

// The official "Powered by Strava" horizontal orange lockup (developers.strava.com/guidelines —
// use the official asset, never redraw the logo). There's no bare icon-only asset bundled, so
// this compact lockup stands in for "the Strava mark" wherever the card needs one; it's already
// sized/colored to stay clearly secondary to Philoi's own coral/amber brand language.
const STRAVA_BADGE = require('../../assets/strava/powered-by/api_logo_pwrdBy_strava_horiz_orange.png');
const STRAVA_ORANGE = '#FC4C02';

type LockInEventCardProps = {
  item: FeedCheckIn;
  onReactionChanged: () => void;
  /**
   * D4 · WHERE A TAP ON THIS CARD GOES, when the host wants it to go somewhere.
   *
   * This card's ROOT is a Pressable, so a caller that wrapped it in a Pressable of its own got a
   * dead card: in React Native the innermost view wins the responder, and it wins it even when its
   * own `onPress` is undefined — a Pressable still claims the touch to run its press states. That
   * is why the shared lock-in in the campfire "renders but is not tappable" despite being wrapped
   * in a Pressable with a working handler; the wrapper never saw the touch.
   *
   * So the destination is passed IN and handled by the root that already exists, rather than
   * stacked on top of it. Strava keeps priority: a synced card still deep-links to the activity,
   * because that data is theirs to serve (see the note at the root below).
   */
  onPress?: () => void;
  /**
   * D6 · HIDE THE OLD 5-EMOJI BAR.
   *
   * The campfire has its own reaction model now — one per person, an Instagram-style picker on
   * long-press (mock 178, migration 0171) — and that model is keyed on a MESSAGE. This card is not
   * a message, so it cannot join it; what it can do is stop showing the old per-emoji count bar
   * next to it, which is the "old bar still there" Noah reported.
   *
   * Scoped to the caller rather than deleted, because this same card is the feed's, the Agora's
   * and the profile's, where the old bar is still the only reaction affordance there is.
   */
  hideReactions?: boolean;
};

// A card in a scrolling chain, not a workout screen — enough lifts to read the session at a
// glance, then a count for the rest.
const MAX_LIFTS_SHOWN = 4;

// The campfire chain's core content — proof of showing up (PHILOI_UI_SPEC.md §12,
// design-mocks/06's `.lock`): thin coral left-edge, goal icon tile, "{Name} locked in" +
// "{duration} · {goal}" + "+{xp} XP", an optional photo thumb on the right,
// and a compact reaction tally (the picker only appears on tap — see reaction-bar.tsx).
export function LockInEventCard({ item, onReactionChanged, onPress, hideReactions }: LockInEventCardProps) {
  const router = useRouter();
  const { session } = useAuth();
  const isOwnPost = item.user_id === session?.user.id;
  const goalLabel = item.goal_detail || item.goal_label || GOAL_TYPE_META[item.goal_type]?.label || item.goal_type;
  const photoUri = item.signedPhotoUrls[0];
  const [viewerOpen, setViewerOpen] = useState(false);
  // Synced-activity cross-integration (§17b) — orange is the "a connected app did this" signal,
  // never applied to an ordinary manual lock-in.
  const isSynced = item.source !== 'manual';
  const isStrava = item.source === 'strava';
  // Phase-2 video clips (§23) — item.workoutSets is a flat check_in_workout_sets SNAPSHOT (no
  // real workout_set ids), so clips need their own fetch off the real table, same as the
  // done-screen recap.
  const [clips, setClips] = useState<WorkoutSet[]>([]);
  useEffect(() => {
    if (!GYM_VIDEO_CLIPS_ENABLED || item.workoutSets.length === 0) return;
    fetchCheckInClips(item.id)
      .then(setClips)
      .catch(() => {
        // A bonus row, not core data — a failed fetch just hides it.
      });
  }, [item.id, item.workoutSets.length]);
  const pace = item.distance_m ? formatPacePerKm(item.distance_m, item.duration_seconds ?? 0) : null;

  function handleMore() {
    const options = isOwnPost
      ? [{ text: 'Cancel', style: 'cancel' as const }]
      : [
          { text: 'Report', onPress: () => router.push(`/report?checkInId=${item.id}&userId=${item.user_id}`) },
          {
            text: 'Block user',
            style: 'destructive' as const,
            onPress: async () => {
              if (!session) return;
              await supabase.from('blocked_users').insert({ blocker_id: session.user.id, blocked_id: item.user_id });
              onReactionChanged();
              Alert.alert('User blocked', "You won't see their posts anymore.");
            },
          },
          { text: 'Cancel', style: 'cancel' as const },
        ];
    Alert.alert(isOwnPost ? 'Options' : 'Report or block', '', options);
  }

  return (
    // "Tapping the card/link deep-links to the actual activity" (§17b) — the whole card, not just
    // the "View on Strava" line, on a Strava-sourced post. Deliberately Strava's own page rather
    // than an in-app detail screen: this card can belong to a campfire-mate, and their route/split
    // data is theirs to serve, not ours (see migration 0043's owner-only policy).
    <Pressable
      style={[styles.card, isSynced && styles.cardSynced]}
      onLongPress={handleMore}
      // D4 · Strava first (its own note above), then the host's destination if it gave one. A card
      // with neither stays exactly as inert as it was.
      onPress={
        isStrava && item.external_id ? () => openStravaActivity(item.external_id!) : onPress
      }>
      {/* The accent rail (mock 110's `.fcard::before`) — a thin INSET, rounded ember bar rather
          than the old full-bleed bold-orange border down the card's whole left edge. A synced
          card doesn't get one: its own orange frame is already the "a connected app did this"
          signal, and two accents on one card is what made the old chain look loud. */}
      {!isSynced && <View style={styles.rail} pointerEvents="none" />}
      <View style={[styles.icon, isSynced && styles.iconSynced]}>
        <DisciplineIcon name={GOAL_TYPE_GLYPH[item.goal_type]} size={18} color={isSynced ? STRAVA_ORANGE : Colors.amber} />
      </View>

      <View style={styles.textCol}>
        {/* CORE-1 §D.17 (mock 24): an auto lock-in says where it came from. A Strava one also says
            who can see it — its details are the owner's alone (§B). */}
        {isStrava && (
          <View style={styles.syncedBadgeRow}>
            <RNImage source={STRAVA_BADGE} style={styles.stravaBadge} resizeMode="contain" />
            <Text style={styles.syncedBadgeText}>Auto from Strava{isOwnPost ? ' · Only you' : ''}</Text>
          </View>
        )}
        {isSynced && !isStrava && (
          <View style={styles.syncedBadgeRow}>
            <Text style={styles.syncedBadgeText}>Auto from {item.source === 'healthkit' ? 'Apple Health' : 'Health Connect'}</Text>
          </View>
        )}
        <Text style={styles.title} numberOfLines={1}>
          {item.profiles.display_name} locked in
        </Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {formatSessionDuration(item.duration_seconds ?? 0)} · {goalLabel}
        </Text>

        {/* Real stats from the synced activity (§17b) — distance/time/pace, not just the
            generic duration line every lock-in already gets above. */}
        {item.distance_m != null && (
          <Text style={styles.syncedStats} numberOfLines={1}>
            {formatDistanceKm(item.distance_m)}
            {pace ? ` · ${pace}` : ''}
          </Text>
        )}

        <View style={styles.xpRow}>
          <Ionicons name="flash" size={11} color={Colors.achieverText} />
          {/* §3 — "+140 XP", full stop. The "· fed the fire" tail was on every card in the chain,
              which made it wallpaper rather than emphasis: a line that appears on all of them
              distinguishes none of them. The XP number is the award; the fire is the whole screen
              around it and does not need restating per row. */}
          <Text style={styles.xpLine}>+{Math.round(item.xp_earned)} XP</Text>
        </View>

        {/* Gym lifts + PRs (PHILOI_UI_SPEC.md §23) — what actually makes a posted workout worth
            reacting to. Capped so one long session can't dominate the chain; the count line
            below says plainly what was trimmed rather than silently hiding it. */}
        {item.workoutSets.length > 0 && (
          <View style={styles.lifts}>
            {item.workoutSets.slice(0, MAX_LIFTS_SHOWN).map((lift, i) => (
              <View key={i} style={styles.liftRow}>
                <Text style={styles.liftText} numberOfLines={1}>
                  {lift.exercise} · {lift.sets}×{lift.reps}
                  {lift.weight ? ` @ ${lift.weight}` : ''}
                </Text>
                {lift.is_pr && (
                  <View style={styles.prTag}>
                    <Ionicons name="trophy" size={8} color={Colors.achieverText} />
                    <Text style={styles.prTagText}>PR</Text>
                  </View>
                )}
              </View>
            ))}
            {item.workoutSets.length > MAX_LIFTS_SHOWN && (
              <Text style={styles.liftMore}>+{item.workoutSets.length - MAX_LIFTS_SHOWN} more</Text>
            )}
          </View>
        )}

        {/* Video clips (§23) — "a PR clip is the flex, a form clip invites feedback." */}
        {clips.length > 0 && (
          <View style={styles.clipsRow}>
            {clips.map((c) => (
              <GymClipThumbnail key={c.id} workoutSetId={c.id} size={56} />
            ))}
          </View>
        )}

        {/* HONEST BRAG (§23 rule 2): brag_earned is set server-side at Finish and is only ever
            true when the session produced a real PR — picking "dialed" and coasting shows
            nothing here, which is what keeps the signal worth trusting. */}
        {item.workout?.brag_earned && (
          <Text style={styles.brag}>was feeling dialed today — and hit a new best</Text>
        )}

        {item.caption && (
          <Text style={styles.caption} numberOfLines={2}>
            {item.caption}
          </Text>
        )}

        {/* Exact required link wording (developers.strava.com/guidelines) — deep-links to the
            Strava app, falling back to the web activity page if it isn't installed. */}
        {isStrava && item.external_id && (
          <Pressable onPress={() => openStravaActivity(item.external_id!)} style={styles.viewOnStrava}>
            <Text style={styles.viewOnStravaText}>View on Strava</Text>
            <Ionicons name="open-outline" size={12} color={STRAVA_ORANGE} />
          </Pressable>
        )}

        {!hideReactions && (
          <ReactionBar checkInId={item.id} reactions={item.reactions} onChanged={onReactionChanged} compact />
        )}
      </View>

      {photoUri && (
        <Pressable onPress={() => setViewerOpen(true)} accessibilityLabel="View photo">
          <Image source={{ uri: photoUri }} style={styles.photo} />
        </Pressable>
      )}

      <PhotoViewer visible={viewerOpen} uri={photoUri ?? null} onClose={() => setViewerOpen(false)} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Mock 110's `.fcard`: no slab. The card is the rail plus the rows — dropping the filled
  // twilight background is most of what makes the chain read as "crisp" rather than as a stack
  // of grey bricks, and it lets the campfire's own ground show through.
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    paddingVertical: 11,
    paddingLeft: 14,
    paddingRight: 2,
  },
  rail: {
    position: 'absolute',
    left: 0,
    top: 12,
    bottom: 12,
    width: 3,
    borderRadius: 3,
    backgroundColor: Colors.amber,
  },
  // A synced card DOES keep a slab, because orange is the "a connected app did this" signal
  // (§17b) and it has to be visibly a different kind of post — a tinted fill plus a full orange
  // frame, and no ember rail (see the render).
  cardSynced: {
    backgroundColor: '#1A1119',
    borderWidth: 1,
    borderColor: 'rgba(252,76,2,0.35)',
    borderRadius: Radius.card,
    paddingHorizontal: 11,
    marginVertical: 2,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#1C1430',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconSynced: {
    backgroundColor: 'rgba(252,76,2,0.14)',
  },
  syncedBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 3,
  },
  stravaBadge: {
    height: 12,
    width: 74,
  },
  syncedBadgeText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 10,
    color: STRAVA_ORANGE,
  },
  syncedStats: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.muted,
    marginTop: 2,
  },
  viewOnStrava: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 6,
  },
  viewOnStravaText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 11.5,
    color: STRAVA_ORANGE,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13,
    color: Colors.ink,
  },
  subtitle: {
    fontFamily: Fonts.body,
    fontSize: 11.5,
    color: Colors.muted,
    marginTop: 1,
  },
  xpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 4,
  },
  xpLine: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.achieverText,
  },
  lifts: {
    gap: 2,
    marginTop: 5,
  },
  clipsRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 6,
  },
  liftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  liftText: {
    flexShrink: 1,
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.muted,
  },
  prTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: Colors.achieverBg,
    borderRadius: Radius.pill,
    paddingVertical: 1,
    paddingHorizontal: 4,
  },
  prTagText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 8.5,
    color: Colors.achieverText,
  },
  liftMore: {
    fontFamily: Fonts.body,
    fontSize: 10.5,
    color: Colors.textTertiary,
  },
  brag: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 11,
    color: Colors.achieverText,
    marginTop: 5,
  },
  caption: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    color: Colors.ink,
    marginTop: 4,
  },
  photo: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: Colors.disabled,
  },
});
