import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { BurningName } from '@/components/burning-name';
import { EquippedAvatarHalo, type AuraTier } from '@/components/economy/applied-art';
import { FlareBorder } from '@/components/economy/flare-border';
import type { FlareTier } from '@/components/economy/flare-perimeter';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import type { PublicLoadout } from '@/hooks/use-public-loadouts';
import { resolveArt } from '@/lib/api/art';
import { useIdentityBadge } from '@/lib/house/identity-badges';
import type { Anthem } from '@/types/social';

// ShareSpot 381 · the Campfire's top card — identity-forward, not rank-forward.
//
//   cover (the equipped BANNER's colours, edge to edge)
//   avatar ringed by the equipped HALO, overlapping the cover's bottom edge
//   name (on fire for a Flame Pass holder) · "Heir to {Patron} · {Program}" · action (Edit / Add)
//   anthem pill — the song's real art (art resolver, ss3) + ▶ opens it in Spotify / Apple Music
//
// The whole card sits inside the equipped FLARE's perimeter, so every equipped family still lands
// on it. The rank hex is deliberately absent (ShareSpot §A: identity-forward).

const COVER_H = 104;
const AVATAR = 84;
const RADIUS = 18;

export function CampfireCard({
  userId,
  name,
  avatarUrl,
  loadout,
  anthem,
  auraTier = 0,
  flareSurge = null,
  action,
}: {
  userId: string | null | undefined;
  name: string;
  avatarUrl?: string | null;
  loadout: PublicLoadout;
  anthem?: Anthem | null;
  auraTier?: AuraTier;
  flareSurge?: FlareTier | null;
  /** Right of the name: "Edit" on your own Campfire, Add / Message on someone else's. */
  action?: ReactNode;
}) {
  const banner = loadout.banner?.art;
  return (
    <FlareBorder flare={loadout.flare?.flare} radius={RADIUS + 2} surge={flareSurge}>
      <View style={styles.card}>
        <Cover from={banner?.from ?? '#1fa463'} to={banner?.to ?? '#0f7a48'} />
        <View style={styles.idRow}>
          <View style={styles.avatarWrap}>
            <EquippedAvatarHalo haloId={loadout.halo?.id} size={AVATAR} auraTier={auraTier}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : (
                <View style={styles.disc}>
                  <Text style={styles.initial}>{name.charAt(0).toUpperCase()}</Text>
                </View>
              )}
            </EquippedAvatarHalo>
          </View>
          <View style={styles.info}>
            <BurningName userId={userId} style={styles.name} hero fit>
              {name}
            </BurningName>
            <HeirLine userId={userId} />
          </View>
          {action ? <View style={styles.action}>{action}</View> : null}
        </View>
        {anthem?.title ? <AnthemPill anthem={anthem} /> : null}
      </View>
    </FlareBorder>
  );
}

/**
 * "Heir to Heracles · Kinesiology" — the ss5 brief's line for the Campfire (mock 381). Read from the
 * same identity badge IdentityLine uses, so patron and program never disagree with the feed; drawn
 * here rather than as a new IdentityLine form because the "Heir to" phrasing is Campfire-only.
 * Falls back to whichever half exists, and to nothing.
 */
function HeirLine({ userId }: { userId: string | null | undefined }) {
  const badge = useIdentityBadge(userId);
  const patron = badge?.patron_name?.trim() || null;
  const program = badge?.program_name || badge?.program_abbrev || null;
  if (!patron && !program) return null;
  return (
    <Text style={styles.heir} numberOfLines={1}>
      {patron ? `Heir to ${patron}` : ''}
      {patron && program ? ' · ' : ''}
      {program ?? ''}
    </Text>
  );
}

function Cover({ from, to }: { from: string; to: string }) {
  const id = `cover-${useId()}`;
  const [w, setW] = useState(0);
  return (
    <View style={styles.cover} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <Svg width={w} height={COVER_H}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={from} />
              <Stop offset="1" stopColor={to} />
            </LinearGradient>
          </Defs>
          <Rect width={w} height={COVER_H} fill={`url(#${id})`} />
        </Svg>
      )}
    </View>
  );
}

/**
 * "Faint — Linkin Park · My anthem". The art is looked up by title + artist through the shared
 * resolver (cached server-side in art_entities, so a popular anthem is one fetch for everyone);
 * until it lands — or if it never does — a music glyph holds the slot.
 */
function AnthemPill({ anthem }: { anthem: Anthem }) {
  const [art, setArt] = useState<string | null>(null);
  const query = [anthem.title, anthem.artist].filter(Boolean).join(' ');

  useEffect(() => {
    let live = true;
    resolveArt('song', query)
      .then((r) => {
        if (live) setArt(r[0]?.art_url ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [query]);

  const open = anthem.url ? () => Linking.openURL(anthem.url!).catch(() => {}) : undefined;

  return (
    <Pressable style={styles.anthem} onPress={open} disabled={!open} accessibilityRole={open ? 'button' : undefined} accessibilityLabel={`Anthem: ${query}`}>
      {art ? (
        <Image source={{ uri: art }} style={styles.anthemArt} contentFit="cover" />
      ) : (
        <View style={[styles.anthemArt, styles.anthemArtEmpty]}>
          <Ionicons name="musical-notes" size={14} color="#ffb05a" />
        </View>
      )}
      <View style={styles.anthemText}>
        <Text style={styles.anthemTitle} numberOfLines={1}>
          {anthem.title}
          {anthem.artist ? ` — ${anthem.artist}` : ''}
        </Text>
        <Text style={styles.anthemSub}>My anthem</Text>
      </View>
      {open ? <Ionicons name="play" size={16} color={Colors.ink} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS,
    overflow: 'hidden',
    backgroundColor: '#1A1230',
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,0.28)',
    paddingBottom: Spacing.three,
  },
  cover: {
    height: COVER_H,
  },
  idRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: Spacing.three,
    marginTop: -AVATAR / 2,
    gap: Spacing.twelve,
  },
  avatarWrap: {
    // The halo draws outside the avatar's box; the card's own padding gives it room.
    marginLeft: 4,
  },
  disc: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#4fd6e0',
  },
  initial: {
    fontFamily: Fonts.black,
    fontSize: AVATAR * 0.42,
    color: '#0E0A1C',
  },
  info: {
    flex: 1,
    minWidth: 0,
    paddingBottom: 2,
  },
  name: {
    fontFamily: Fonts.black,
    fontSize: 24,
    color: Colors.ink,
  },
  heir: {
    fontFamily: Fonts.bodyBold,
    fontSize: 13.5,
    color: '#ffd166',
    marginTop: 1,
  },
  action: {
    paddingBottom: 4,
  },
  anthem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    marginTop: Spacing.three,
    marginHorizontal: Spacing.three,
    paddingVertical: 9,
    paddingHorizontal: 11,
    borderRadius: 14,
    backgroundColor: '#140e26',
    borderWidth: 1,
    borderColor: '#2E2348',
  },
  anthemArt: {
    width: 34,
    height: 34,
    borderRadius: 7,
  },
  anthemArtEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,122,47,0.14)',
  },
  anthemText: {
    flex: 1,
    minWidth: 0,
  },
  anthemTitle: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14.5,
    color: Colors.ink,
  },
  anthemSub: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: '#8f85ad',
  },
});
