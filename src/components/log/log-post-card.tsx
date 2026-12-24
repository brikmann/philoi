import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AgoraVideoTile } from '@/components/agora/agora-video-tile';
import { feedCardImage } from '@/components/home/home-feed';
import { CardThemeBackdrop, WornRing } from '@/components/identity-v2/renderers';
import { resolveCosmetics } from '@/components/identity-v2/equipped';
import { Icon } from '@/components/ui/icon';
import { NavGlyph } from '@/components/ui/nav-glyph';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useAfterglowMode } from '@/lib/afterglow-mode';
import { agoraPhotoUrl } from '@/lib/api/agora';
import { formatClipLength, getAgoraVideoUrls, isTimelapsePost, itemVideo, type AgoraVideoSnapshot } from '@/lib/api/agora-video';
import { OFF_CAMPUS_LABEL, postPlaceLabel } from '@/lib/api/my-log';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelativeTime, formatSessionDuration } from '@/lib/format';
import type { Loadout } from '@/lib/economy/loadout';
import type { AgoraItem } from '@/types/database';

// THE LOG'S CARDS (PHILOI_v2_DIRECTION §6 "Log"). Clean cards — NOT the polaroid/scrapbook texture,
// which is reserved for the Weekly Log and Afterglow reveals.
//
//   · LogPostCard   — photo/video posts LEAD: full-width media, author, campus-location chip, caption.
//                     Comment-only: there is no like and nothing countable but comments. The bookmark
//                     saves it to your own Log (private; the author never sees it).
//   · StudyMoment   — the auto-logged lock-in, woven in QUIETER than photos: one hairline row, no
//                     media, dim type. It's there so the whole picture of campus shows, not to compete.

export type LogKind = 'media' | 'text' | 'moment';

/** The Off-campus chip's ink: the mock's muted lavender, not the spot chip's ember. */
const OFF_INK = '#cfc8e6';

/** Which card an item gets. A session that carried photos is a photo post; a bare one is a moment. */
export function logKindOf(item: AgoraItem): LogKind {
  if (feedCardImage(item) || itemVideo(item)) return 'media';
  const onlyLockIn = (item.attachments ?? []).some((a) => a.kind === 'lockin') && !item.body?.trim();
  if (onlyLockIn) return 'moment';
  return item.body?.trim() || item.attachments?.length ? 'text' : 'moment';
}

/**
 * The location chip (26 §H): the tagged spot (0308); else "Off-campus" for a post the composer saw
 * off campus (0344); else null and no chip. NEVER the poster's university — that fallback made a
 * post from home read "Wilfrid Laurier". The rule itself is postPlaceLabel (lib/api/my-log).
 */
export function placeChip(item: AgoraItem): string | null {
  return postPlaceLabel(item as AgoraItem & { off_campus?: boolean | null });
}

type CardProps = {
  item: AgoraItem;
  saved: boolean;
  onComment: (item: AgoraItem) => void;
  onToggleSave: (item: AgoraItem) => void;
  /** The ⋯ button: Delete on your own post, Report / Block on anyone else's (the list decides). */
  onMore?: (item: AgoraItem) => void;
  /** The author's public loadout (usePublicLoadouts, batched by the list). Feed = a repeated
   *  surface: reduced flare, flame pin, and their card theme behind the author row. */
  loadout?: Loadout;
  /**
   * 26 §F · the posts viewer passes whether this row is the one on screen (≥60% visible). false
   * draws the clip's poster instead of mounting a player, so nothing plays off-screen. Feeds omit it
   * (= true, today's behaviour).
   */
  videoActive?: boolean;
};

function Author({ item, loadout, onMore }: { item: AgoraItem; loadout?: Loadout; onMore?: (item: AgoraItem) => void }) {
  const router = useRouter();
  const { session } = useAuth();
  const place = placeChip(item);
  // Your own name goes to YOUR profile: friend-profile has no relationship row from you to yourself
  // and draws blank (same split as the Agora card).
  const openAuthor = () =>
    item.user_id === session?.user.id
      ? router.push('/profile')
      : router.push({ pathname: '/friend-profile', params: { userId: item.user_id } });
  return (
    <View style={styles.author}>
      {/* EquippedCardBackdrop for a post: the author's card theme, faint, behind their row. The
          starter card stays the plain card surface. */}
      {loadout?.card && loadout.card.id !== 'card-base-hearth' ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.authorCard]}>
          <CardThemeBackdrop theme={resolveCosmetics(loadout).cardTheme} radius={0} />
        </View>
      ) : null}
      <Pressable
        style={styles.authorTap}
        onPress={openAuthor}
        hitSlop={4}
        accessibilityRole="link"
        accessibilityLabel={`${item.display_name}'s profile`}>
        <WornRing loadout={loadout} size={32}>
          {item.avatar_url ? (
            <Image source={{ uri: item.avatar_url }} style={styles.avatar} contentFit="cover" />
          ) : (
            <View style={[styles.avatar, styles.avatarEmpty]}>
              <Text style={styles.avatarText}>{(item.display_name || '?').slice(0, 1).toUpperCase()}</Text>
            </View>
          )}
        </WornRing>
        <View style={styles.authorText}>
          <Text style={styles.name} numberOfLines={1}>
            {item.display_name}
          </Text>
          <Text style={styles.time}>{formatRelativeTime(item.created_at)}</Text>
        </View>
      </Pressable>
      {place ? (
        place === OFF_CAMPUS_LABEL && !item.place_label ? (
          <View style={[styles.place, styles.placeOff]} accessibilityLabel="Posted off campus">
            <Ionicons name="home-outline" size={11} color={OFF_INK} />
            <Text style={[styles.placeText, styles.placeOffText]} numberOfLines={1}>
              {place}
            </Text>
          </View>
        ) : (
          <View style={styles.place} accessibilityLabel={`At ${place}`}>
            <Ionicons name="location-sharp" size={11} color={Colors.navEmber2} />
            <Text style={styles.placeText} numberOfLines={1}>
              {place}
            </Text>
          </View>
        )
      ) : null}
      {onMore ? (
        <Pressable onPress={() => onMore(item)} hitSlop={10} accessibilityRole="button" accessibilityLabel="More options">
          <Ionicons name="ellipsis-horizontal" size={18} color={Colors.spaceDim} />
        </Pressable>
      ) : null}
    </View>
  );
}

function Actions({ item, saved, onComment, onToggleSave }: CardProps) {
  const router = useRouter();
  const { session } = useAuth();
  // SOUVENIRS §2 · your own photo, as a story card. Only yours: the post's own photo (never a
  // friend's, never attachment art), so what leaves for Instagram is something you took.
  const ownPhoto = item.item_type === 'post' && item.user_id === session?.user.id ? agoraPhotoUrl(item.photo_path) : null;
  return (
    <View style={styles.actions}>
      <Pressable
        style={styles.action}
        onPress={() => onComment(item)}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={item.comments > 0 ? `${item.comments} comments` : 'Comment'}>
        <Ionicons name="chatbubble-outline" size={18} color={Colors.ink} />
        <Text style={styles.actionText}>{item.comments > 0 ? item.comments : 'Comment'}</Text>
      </Pressable>
      {ownPhoto ? (
        <Pressable
          style={styles.action}
          onPress={() => router.push({ pathname: '/afterglow-story', params: { photo: ownPhoto, at: item.created_at } })}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Share to your story">
          <Icon name="share" size={18} color={Colors.ink} />
          <Text style={styles.actionText}>Story</Text>
        </Pressable>
      ) : null}
      <Pressable
        style={styles.save}
        onPress={() => onToggleSave(item)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityState={{ selected: saved }}
        accessibilityLabel={saved ? 'Saved to your Log' : 'Save to your Log'}>
        <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={19} color={saved ? Colors.gold : Colors.ink} />
      </Pressable>
    </View>
  );
}

export const LogPostCard = memo(function LogPostCard(props: CardProps) {
  const { item } = props;
  const router = useRouter();
  const night = useAfterglowMode().on;
  const video = itemVideo(item);
  const img = video ? null : feedCardImage(item);
  const open = () => router.push({ pathname: '/agora/[id]', params: { id: item.id, type: item.item_type } });

  return (
    <View style={[styles.card, night && styles.cardNight]}>
      <Author item={item} loadout={props.loadout} onMore={props.onMore} />
      {video ? (
        props.videoActive === false ? (
          <VideoPoster postId={item.id} video={video} />
        ) : (
          <PostVideo item={item} video={video} />
        )
      ) : img ? (
        <Pressable onPress={open} accessibilityRole="imagebutton" accessibilityLabel="Open post">
          <Image source={{ uri: img }} style={styles.media} contentFit="cover" transition={150} />
        </Pressable>
      ) : null}
      {item.body?.trim() ? (
        <Pressable onPress={open} accessibilityRole="button" accessibilityLabel="Open post">
          <Text style={[styles.caption, !img && !video && styles.captionBig]} numberOfLines={img || video ? 3 : 8}>
            <Text style={styles.captionName}>{item.display_name.split(' ')[0]} </Text>
            {item.body.trim()}
          </Text>
        </Pressable>
      ) : null}
      <Actions {...props} />
    </View>
  );
});

// ───────────────────────────── a post's clip, with its lock-in overlay ─────────────────────────────

/** What the lock-in behind a clip says over it (26 §G, mock §3 phone 2): XP and what it was. */
export function lockinOverlay(item: Pick<AgoraItem, 'attachments'>): { xp: number | null; what: string | null; duration: string | null } {
  const s = (item.attachments ?? []).find((a) => a?.kind === 'lockin')?.snapshot;
  if (!s) return { xp: null, what: null, duration: null };
  const xp = Number(s.xp_earned) > 0 ? Math.round(Number(s.xp_earned)) : null;
  return {
    xp,
    what: s.goal_label?.trim() || null,
    duration: s.duration_seconds ? formatSessionDuration(s.duration_seconds) : null,
  };
}

/** null = this viewer can't play it (gone, or not theirs to open); undefined = still asking. */
function useVideoUrlsKnown(postId: string): boolean | undefined {
  const [ok, setOk] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    // The same batched, cached call AgoraVideoTile makes, so this costs no extra round trip.
    getAgoraVideoUrls(postId).then((u) => {
      if (alive) setOk(u !== null);
    });
    return () => {
      alive = false;
    };
  }, [postId]);
  return ok;
}

/**
 * THE clip on a post, everywhere a post is drawn (the Log, a Circle's Posts, the posts viewer and
 * /agora/[id]): AgoraVideoTile — ambient (muted, looping) for a lock-in timelapse — with the
 * lock-in's facts laid over it: "Timelapse · 2h 14m" top-left and the XP pill at the foot. The
 * overlay never takes a touch (the tile's play button and report flag stay live under it), and it
 * isn't drawn over the tile's "Video unavailable" line.
 */
export function PostVideo({
  item,
  video,
  onReport,
}: {
  item: AgoraItem;
  video?: AgoraVideoSnapshot | null;
  /** Someone else's clip: the tile's report flag. */
  onReport?: () => void;
}) {
  const clip = video ?? itemVideo(item);
  const playable = useVideoUrlsKnown(item.id);
  if (!clip) return null;
  const timelapse = isTimelapsePost(item);
  const { xp, what, duration } = lockinOverlay(item);
  return (
    <View>
      <AgoraVideoTile postId={item.id} video={clip} ambient={timelapse} onReport={onReport} />
      {playable && (timelapse || xp) ? (
        <View pointerEvents="none" style={styles.overlay}>
          {timelapse ? (
            <View style={styles.tlChip}>
              <Icon name="timer" size={11} color="#fff" />
              <Text style={styles.tlChipText} numberOfLines={1}>
                {duration ? `Timelapse · ${duration}` : 'Timelapse'}
              </Text>
            </View>
          ) : null}
          {xp ? (
            <View style={styles.xpPill} accessibilityLabel={`${xp} XP${what ? `, ${what}` : ''}`}>
              <Text style={styles.xpText}>+{xp} XP</Text>
              {what ? (
                <Text style={styles.xpSub} numberOfLines={1}>
                  {what}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Portrait clips clamp to 4:5 … 16:9, the same as AgoraVideoTile, so swapping the two never jumps. */
function clipAspect(video: AgoraVideoSnapshot): number {
  const ratio = video.width && video.height ? video.width / video.height : 16 / 9;
  return Math.min(16 / 9, Math.max(4 / 5, ratio));
}

/** The clip at rest: its poster frame and length, no player mounted (the viewer's off-screen rows). */
export function VideoPoster({ postId, video }: { postId: string; video: AgoraVideoSnapshot }) {
  const [poster, setPoster] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getAgoraVideoUrls(postId).then((u) => {
      if (alive) setPoster(u?.posterUrl ?? null);
    });
    return () => {
      alive = false;
    };
  }, [postId]);
  return (
    <View style={[styles.poster, { aspectRatio: clipAspect(video) }]}>
      {poster ? <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} /> : null}
      <View style={styles.posterLen}>
        <Icon name="play" size={10} color="#fff" />
        <Text style={styles.tlChipText}>{formatClipLength(video.duration_s)}</Text>
      </View>
    </View>
  );
}

function momentLine(item: AgoraItem): { what: string; detail: string | null } {
  const a = (item.attachments ?? []).find((x) => x.kind === 'lockin');
  const s = a?.snapshot ?? {};
  const what = s.goal_label?.trim() || 'Locked in';
  const parts = [
    s.duration_seconds ? formatSessionDuration(s.duration_seconds) : null,
    s.total_sets ? `${s.total_sets} sets` : null,
  ].filter(Boolean);
  return { what, detail: parts.length ? parts.join(' · ') : null };
}

export const StudyMoment = memo(function StudyMoment({ item, onComment }: CardProps) {
  const router = useRouter();
  const { what, detail } = momentLine(item);
  const place = placeChip(item);
  const first = item.display_name.split(' ')[0];

  return (
    <Pressable
      style={styles.moment}
      onPress={() => router.push({ pathname: '/agora/[id]', params: { id: item.id, type: item.item_type } })}
      accessibilityRole="button"
      accessibilityLabel={`${first} logged ${what}${detail ? `, ${detail}` : ''}`}>
      <View style={styles.momentIcon}>
        <NavGlyph name="flame" size={14} color={Colors.navEmber} />
      </View>
      <View style={styles.momentText}>
        <Text style={styles.momentLine} numberOfLines={1}>
          <Text style={styles.momentWho}>{first}</Text> · {what}
          {detail ? <Text style={styles.momentDetail}> · {detail}</Text> : null}
        </Text>
        <Text style={styles.momentSub} numberOfLines={1}>
          Logged {formatRelativeTime(item.created_at)}
          {place ? ` · ${place}` : ''}
        </Text>
      </View>
      <Pressable onPress={() => onComment(item)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Comment">
        <Ionicons name="chatbubble-outline" size={14} color={Colors.spaceDim} />
      </Pressable>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 14,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(26,18,48,.5)',
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  // Afterglow (B1_DECISIONS §7): cooler, more transparent glass over the night sky. Ink is unchanged.
  cardNight: {
    backgroundColor: 'rgba(40,36,90,0.42)',
    borderColor: 'rgba(185,170,255,0.18)',
  },
  author: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  authorCard: { opacity: 0.45 },
  authorTap: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  avatar: { width: 32, height: 32, borderRadius: 16 },
  avatarEmpty: { backgroundColor: Colors.spacePanel2, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.ink },
  authorText: { flex: 1 },
  name: { fontFamily: Fonts.bodyBold, fontSize: 13.5, color: Colors.ink },
  time: { fontFamily: Fonts.body, fontSize: 11, color: Colors.spaceDim },
  place: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    maxWidth: 150,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 999,
    backgroundColor: 'rgba(255,122,47,.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,.3)',
  },
  placeText: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: Colors.navEmber2 },
  // Off-campus is a quieter chip than a spot (mock §3): lavender-grey, a house, no ember.
  placeOff: { backgroundColor: 'rgba(164,156,189,.14)', borderColor: 'rgba(164,156,189,.28)' },
  placeOffText: { color: OFF_INK },
  overlay: {
    position: 'absolute',
    top: Spacing.two,
    left: 0,
    right: 0,
    bottom: 0,
    padding: 10,
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  tlChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '80%',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(6,5,10,0.6)',
  },
  tlChipText: { fontFamily: Fonts.bodyBold, fontSize: 11, color: '#fff' },
  xpPill: {
    alignSelf: 'center',
    alignItems: 'center',
    maxWidth: '70%',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(6,5,10,0.62)',
    marginBottom: 4,
  },
  xpText: { fontFamily: Fonts.black, fontSize: 17, color: Colors.gold },
  xpSub: { fontFamily: Fonts.bodySemiBold, fontSize: 10.5, color: '#e8e2f6' },
  poster: {
    width: '100%',
    marginTop: Spacing.two,
    borderRadius: Radius.card,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  posterLen: {
    position: 'absolute',
    left: Spacing.two,
    bottom: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(6,5,10,0.65)',
  },
  media: { width: '100%', aspectRatio: 4 / 5, backgroundColor: Colors.spacePanel2 },
  caption: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 19, color: Colors.ink, paddingHorizontal: 12, paddingTop: 10 },
  captionBig: { fontSize: 15.5, lineHeight: 22, paddingTop: 0 },
  captionName: { fontFamily: Fonts.bodyBold },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: Colors.ink },
  save: { marginLeft: 'auto' },
  // Quieter than any photo card: no fill, a hairline, dim type, one line.
  moment: {
    marginHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(46,35,72,.7)',
    borderStyle: 'dashed',
  },
  momentIcon: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,122,47,.08)',
  },
  momentText: { flex: 1, gap: 1 },
  momentLine: { fontFamily: Fonts.body, fontSize: 12.5, color: Colors.muted },
  momentWho: { fontFamily: Fonts.bodySemiBold, color: Colors.ink },
  momentDetail: { color: Colors.spaceDim },
  momentSub: { fontFamily: Fonts.body, fontSize: 10.5, color: Colors.spaceFaint },
});
