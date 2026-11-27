import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ItemArt } from '@/components/economy/item-art';
import { Fonts } from '@/constants/theme';
import { useInventory, type OwnedItem } from '@/hooks/use-inventory';
import { equipCosmetic } from '@/lib/api/inventory';
import { useAuth } from '@/lib/auth/auth-context';
import { isCampfireFinisherKey, itemsOfType, titleLabel, type CatalogItem, type EquipSlot, type ItemType } from '@/lib/economy/catalog';
import { rampFor } from '@/lib/economy/flame-ramp';
import { useLoadout, type Loadout } from '@/lib/economy/loadout';
import { RARITY_ORDER } from '@/lib/economy/rarity';
import { getErrorMessage } from '@/lib/errors';

import { FLARE_BEHAVIORS, flareBehaviorFor, resolveCosmetics, type EquippedCosmetics } from './equipped';
import { CardThemeBackdrop, FlameBadge, FlareAura, IdentityAvatar } from './renderers';
import { V2, V2_RARITY, V2_RADIUS } from './tokens';

// LOCKER / CUSTOMIZER v2 (agents/14_locker_customizer.md, PHILOI_v2_DIRECTION §6 + §9).
//
// Character-customizer layout: a category rail down the LEFT (Flames · Flares · Cards · Banners ·
// Audio · SFX), the item grid to its right, and a LIVE PROFILE CARD up top drawn by the three v2
// renderers. The card re-renders the instant you tap — an optimistic preview loadout sits over the
// store while equip_cosmetic + the inventory refetch land, then falls away once the store agrees
// (or reverts with an alert if the equip failed). Same store the Profile reads, so there is no
// second copy of "what you're wearing" to drift.
//
// Earned, never bought (P2_GUIDE): no prices, no box, no embers on this screen. A locked item says
// how it's earned, or that it comes with Philoi+ — never "buy".
//
// Behind UI_V2; existing owned items and equips are untouched (same RPC, same rows).

type Category = { key: string; label: string; icon: React.ComponentProps<typeof Ionicons>['name']; types: ItemType[] };

const CATEGORIES: Category[] = [
  { key: 'flame', label: 'Flames', icon: 'flame', types: ['FLAME'] },
  { key: 'flare', label: 'Flares', icon: 'sparkles', types: ['FLARE'] },
  { key: 'card', label: 'Cards', icon: 'card', types: ['CARD'] },
  { key: 'banner', label: 'Banners', icon: 'flag', types: ['BANNER'] },
  { key: 'audio', label: 'Audio', icon: 'musical-notes', types: ['AUDIO'] },
  { key: 'sfx', label: 'SFX', icon: 'volume-high', types: ['SFX'] },
];

type Tile = { kind: 'owned'; item: OwnedItem } | { kind: 'locked'; item: CatalogItem };

function lockedLine(item: CatalogItem): { text: string; plus: boolean } {
  if (item.acquisition === 'earned' && item.howToGet) return { text: item.howToGet, plus: false };
  if (item.acquisition === 'earned') return { text: 'Earned through the season', plus: false };
  if (item.acquisition === 'default') return { text: 'Starter set', plus: false };
  return { text: 'Included with Philoi+', plus: true };
}

export function LockerV2Screen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { owned, loading, refetch } = useInventory();
  const store = useLoadout();
  const [cat, setCat] = useState<Category>(CATEGORIES[0]);
  // The optimistic layer: slot → the item just tapped. Cleared per slot once the store catches up.
  const [preview, setPreview] = useState<Partial<Record<EquipSlot, CatalogItem>>>({});
  const [pending, setPending] = useState<string | null>(null);

  const live: Loadout = useMemo(() => {
    const merged: Loadout = { ...store };
    for (const [slot, item] of Object.entries(preview) as [EquipSlot, CatalogItem][]) {
      merged[slot] = { ...item, seasonStamp: null };
    }
    return merged;
  }, [store, preview]);
  const cosmetics = resolveCosmetics(live);

  const tiles = useMemo<Tile[]>(() => {
    const mine = owned.filter((o) => cat.types.includes(o.type));
    const ownedIds = new Set(mine.map((o) => o.id));
    const ownsFinisher = mine.some((o) => isCampfireFinisherKey(o.id));
    const ownedTiles: Tile[] = [...mine]
      .sort((a, b) => Number(b.equipped) - Number(a.equipped) || RARITY_ORDER[b.rarity] - RARITY_ORDER[a.rarity])
      .map((item) => ({ kind: 'owned', item }));
    const lockedTiles: Tile[] = cat.types
      .flatMap((t) => itemsOfType(t))
      .filter((i) => !ownedIds.has(i.id) && !(ownsFinisher && isCampfireFinisherKey(i.id)))
      .sort((a, b) => RARITY_ORDER[a.rarity] - RARITY_ORDER[b.rarity])
      .map((item) => ({ kind: 'locked', item }));
    return [...ownedTiles, ...lockedTiles];
  }, [owned, cat]);

  function isOn(item: CatalogItem): boolean {
    return item.slot ? live[item.slot]?.id === item.id : false;
  }

  async function equip(item: OwnedItem) {
    if (pending || !item.slot) return;
    const slot = item.slot;
    setPending(item.id);
    setPreview((p) => ({ ...p, [slot]: item })); // the card changes NOW
    try {
      await equipCosmetic(item);
      await refetch(); // pushes into the loadout store; Profile + Done re-render off the same write
    } catch (e) {
      Alert.alert("Couldn't equip that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setPreview((p) => {
        const next = { ...p };
        delete next[slot];
        return next;
      });
      setPending(null);
    }
  }

  function onTile(t: Tile) {
    if (t.kind === 'locked') {
      const line = lockedLine(t.item);
      Alert.alert(
        t.item.name,
        line.plus
          ? `${t.item.lore}\n\nIncluded with Philoi+: support the fire, make it yours. Expression only, never a leg up on anyone.`
          : `${t.item.lore}\n\nHow it's earned: ${line.text}`
      );
      return;
    }
    // SFX picks Start / End / Both, and Unequip lives on the item's detail screen: never guess.
    if (t.item.type === 'SFX' || isOn(t.item)) {
      router.push({ pathname: '/inventory/[itemId]', params: { itemId: t.item.id } });
      return;
    }
    void equip(t.item);
  }

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color={V2.ink} />
          </Pressable>
          <Text style={styles.title}>Customize</Text>
          <View style={{ width: 22 }} />
        </View>

        {/* ── the live profile card ── */}
        <LiveCard name={profile?.display_name ?? 'You'} handle={profile?.handle ?? null} url={profile?.avatar_url} cosmetics={cosmetics} loadout={live} />

        <View style={styles.body}>
          {/* ── left category rail ── */}
          <View style={styles.rail}>
            {CATEGORIES.map((c) => {
              const on = c.key === cat.key;
              return (
                <Pressable
                  key={c.key}
                  style={[styles.railItem, on && styles.railItemOn]}
                  onPress={() => setCat(c)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}>
                  <Ionicons name={c.icon} size={18} color={on ? V2.ember2 : V2.dim} />
                  <Text style={[styles.railText, on && styles.railTextOn]}>{c.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* ── items ── */}
          <ScrollView style={styles.flex} contentContainerStyle={styles.grid}>
            {loading && owned.length === 0 ? <ActivityIndicator color={V2.ember} style={{ marginTop: 24 }} /> : null}
            {tiles.map((t) => (
              <ItemTile key={`${t.kind}-${t.item.id}`} tile={t} on={t.kind === 'owned' && isOn(t.item)} busy={pending === t.item.id} onPress={() => onTile(t)} />
            ))}
          </ScrollView>
        </View>
      </SafeAreaView>
    </View>
  );
}

function LiveCard({
  name,
  handle,
  url,
  cosmetics,
  loadout,
}: {
  name: string;
  handle: string | null;
  url: string | null | undefined;
  cosmetics: EquippedCosmetics;
  loadout: Loadout;
}) {
  const behaviorLabel = FLARE_BEHAVIORS.find((b) => b.key === cosmetics.flareBehavior)?.label ?? 'None';
  return (
    <View style={styles.live}>
      <CardThemeBackdrop theme={cosmetics.cardTheme} />
      <IdentityAvatar name={name} url={url} size={64} cosmetics={cosmetics} />
      <View style={styles.flex}>
        <Text style={styles.liveName} numberOfLines={1}>
          {name}
        </Text>
        {handle ? <Text style={styles.liveHandle}>@{handle}</Text> : null}
        {loadout.title ? (
          <Text style={styles.liveTitle} numberOfLines={1}>
            {(() => {
              const t = titleLabel(loadout.title);
              return t.stamp ? `${t.name} · ${t.stamp}` : t.name;
            })()}
          </Text>
        ) : null}
        <View style={styles.liveMeta}>
          <Meta label="Flame" value={loadout.flame?.name ?? 'Campfire'} />
          <Meta label="Flare" value={loadout.flare ? `${loadout.flare.name} · ${behaviorLabel}` : 'None'} />
          <Meta label="Card" value={cosmetics.cardTheme.name ?? 'Twilight'} />
        </View>
      </View>
    </View>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <Text style={styles.metaLine} numberOfLines={1}>
      <Text style={styles.metaLabel}>{label} </Text>
      {value}
    </Text>
  );
}

function ItemTile({ tile, on, busy, onPress }: { tile: Tile; on: boolean; busy: boolean; onPress: () => void }) {
  const item = tile.item;
  const locked = tile.kind === 'locked';
  const rarity = V2_RARITY[item.rarity as keyof typeof V2_RARITY] ?? V2.line;
  return (
    <Pressable
      onPress={onPress}
      style={[styles.tile, { borderColor: on ? V2.ember : rarity + '66' }, locked && styles.tileLocked]}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}${on ? ', equipped' : locked ? ', locked' : ''}`}>
      <View style={styles.tileArt}>
        <TileArt item={item} />
      </View>
      <Text style={styles.tileName} numberOfLines={1}>
        {item.name}
      </Text>
      <Text style={[styles.tileSub, on && { color: V2.ember2 }]} numberOfLines={2}>
        {on ? 'Equipped' : locked ? lockedLine(item).text : busy ? 'Equipping…' : 'Tap to equip'}
      </Text>
      {locked ? (
        <View style={styles.lock}>
          <Ionicons name="lock-closed" size={10} color={V2.dim} />
        </View>
      ) : null}
    </Pressable>
  );
}

/** Each category previews through its own renderer, so the tile IS what the card will show. */
function TileArt({ item }: { item: CatalogItem }) {
  if (item.type === 'FLAME') return <FlameBadge ramp={rampFor(item)} size={40} disc={false} />;
  if (item.type === 'FLARE') {
    return (
      <View style={{ width: 30, height: 30 }}>
        <FlareAura behavior={flareBehaviorFor(item)} color={item.flare?.colour ?? item.art.from} size={30} reach={10} />
        <View style={styles.flareDot} />
      </View>
    );
  }
  if (item.type === 'CARD') {
    return (
      <View style={styles.cardSwatch}>
        <CardThemeBackdrop theme={{ from: item.art.from, to: item.art.to, name: item.name }} radius={8} />
      </View>
    );
  }
  return <ItemArt item={item} size={40} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  title: { color: V2.ink, fontFamily: Fonts.black, fontSize: 17 },
  live: {
    marginHorizontal: 16,
    borderRadius: V2_RADIUS.card,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 18,
    paddingLeft: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 22,
    overflow: 'hidden',
  },
  liveName: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18 },
  liveHandle: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12 },
  liveTitle: { color: V2.gold, fontFamily: Fonts.bodyBold, fontSize: 12, marginTop: 2 },
  liveMeta: { marginTop: 6, gap: 1 },
  metaLine: { color: V2.ink, fontFamily: Fonts.bodySemiBold, fontSize: 11 },
  metaLabel: { color: V2.dim, fontFamily: Fonts.black, fontSize: 9.5, letterSpacing: 0.6 },
  body: { flex: 1, flexDirection: 'row', marginTop: 14 },
  rail: { width: 78, paddingLeft: 8, gap: 4 },
  railItem: { alignItems: 'center', gap: 3, paddingVertical: 10, borderRadius: V2_RADIUS.tile },
  railItemOn: { backgroundColor: 'rgba(255,122,47,0.12)', borderWidth: 1, borderColor: 'rgba(255,122,47,0.4)' },
  railText: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 11 },
  railTextOn: { color: V2.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 10, paddingBottom: 60 },
  tile: {
    width: '47.5%',
    backgroundColor: V2.card,
    borderWidth: 1.5,
    borderRadius: V2_RADIUS.tile,
    padding: 10,
    gap: 3,
  },
  tileLocked: { opacity: 0.55 },
  tileArt: { height: 54, alignItems: 'center', justifyContent: 'center' },
  tileName: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 12 },
  tileSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 10.5, lineHeight: 13 },
  lock: { position: 'absolute', top: 8, right: 8 },
  flareDot: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#241A3A' },
  cardSwatch: { width: 64, height: 40, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: V2.line },
});
