import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { FLAME_MIRROR_TRANSFORM, FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { Fonts } from '@/constants/theme';
import { useInventory } from '@/hooks/use-inventory';
import { useMyNameAccent } from '@/hooks/use-name-accents';
import { usePhiloiPlus } from '@/hooks/use-philoi-plus';
import { equipCosmetic, unequipCosmetic } from '@/lib/api/inventory';
import { setNameAccent } from '@/lib/api/name-accents';
import { claimTermDrop, fetchTermDrops, openDrops, type TermDrop } from '@/lib/api/term-drops';
import { APP_ICONS, appIconSupported, currentAppIcon, setAppIcon, type AppIconKey, type AppIconOption } from '@/lib/app-icon';
import { useAuth } from '@/lib/auth/auth-context';
import { getItem, itemsOfType, titleLabel, type CatalogItem, type EquipSlot, type ItemType } from '@/lib/economy/catalog';
import { useLoadout, type Loadout } from '@/lib/economy/loadout';
import { isPlusCosmetic } from '@/lib/economy/plus-cosmetics';
import { RARITY_ORDER } from '@/lib/economy/rarity';
import { getErrorMessage } from '@/lib/errors';
import { NAME_ACCENTS, type NameAccentKey } from '@/lib/name-accent';
import { PLUS_BENEFITS } from '@/lib/plus-benefits';
import { daysLeftIn, termByKey } from '@/lib/term';

import { FLARE_BEHAVIORS, flareBehaviorFor, resolveCosmetics, type EquippedCosmetics } from './equipped';
import { CardThemeBackdrop, IdentityAvatar } from './renderers';
import { V2, V2_RADIUS } from './tokens';

// LOCKER / CUSTOMIZER (launch FIX-J; agents/14, PHILOI_v2_DIRECTION §6 + §9).
//
// The four Philoi+ cosmetics and nothing else: a category rail down the LEFT with its own SVG glyphs
// (flame · concentric-ring flare · ID card · app icon), a LIVE PROFILE CARD up top that re-renders
// the instant you tap, and a grid of mini-avatar previews — each tile is you, wearing that item.
//
//   owned, or Philoi+ and you're a member  → tap to equip (✓ when on)
//   Philoi+ and you're not a member        → lock, routes to the paywall
//   Philoi+ bought, server not caught up   → lock, "Activating…" — says so instead of failing
//
// "A member" means the SERVER's record (serverPlus), not the store receipt: equip_cosmetic checks
// plus_memberships, so drawing a Plus item as wearable off RevenueCat alone is exactly the
// "You do not own this item" tester report (QA3 6b). Items that were only ever earned through the
// retired shop/earn economy are not shown at all unless you own them (QA3 7).
//
// No prices, no boxes, no embers, never random (launch economy decision). The forge-pass-S1 set is
// shown only to people who own it — it was sold as never re-issued. Every item you already own stays
// owned and equippable, Plus or not. The server is the gate (0313's equip_cosmetic); this screen only
// draws the right lock.
//
// PHILOI+ UTILITY (PHILOI_PLUS_SPEC §5b/§5c, migration 0316):
//   Name       a sixth rail row: one of six name accents (Rooms chat, DMs, your profile header).
//              Set via set_name_accent (Plus-checked); "None" always clears.
//   Term drops a shelf over the grid while a drop is open ("Winter 2027 drop · N days left"), one
//              claim button per item; hidden when there's nothing open. Claimed drops sit in their
//              category with a small term tag, wearable while you're Philoi+ (0316's equip gate).
//              An unclaimed drop never shows in the grid: the shelf is the only way in.
// Both stay hidden in release builds until 0316 is live in prod and the `shipped` flags in
// lib/plus-benefits.ts are flipped; __DEV__ builds show them for walkthroughs.

type CategoryKey = 'flame' | 'flare' | 'card' | 'icon' | 'name';

type Category = { key: CategoryKey; label: string; type: ItemType | null; slot: EquipSlot | null };

const CATEGORIES: Category[] = [
  { key: 'flame', label: 'Flame', type: 'FLAME', slot: 'flame' },
  { key: 'flare', label: 'Flare', type: 'FLARE', slot: 'flare' },
  { key: 'card', label: 'Card', type: 'CARD', slot: 'card' },
  { key: 'icon', label: 'App icon', type: null, slot: null },
];

const shipped = (key: string) => __DEV__ || PLUS_BENEFITS.some((b) => b.key === key && b.shipped);
const NAME_ACCENT_ON = shipped('name-accent');
const TERM_DROPS_ON = shipped('term-drops');
const RAIL: Category[] = NAME_ACCENT_ON ? [...CATEGORIES, { key: 'name', label: 'Name', type: null, slot: null }] : CATEGORIES;

type Tile =
  | { kind: 'wear'; item: CatalogItem; plus: boolean; term?: string }
  | { kind: 'plus-locked'; item: CatalogItem; term?: string; activating?: boolean }
  | { kind: 'none' };

export function LockerV2Screen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { owned, loading, refetch } = useInventory();
  const { isPlus, serverPlus, refresh: refreshPlus } = usePhiloiPlus();
  // Paid in the store, but the server has no membership row yet — every Plus-gated RPC would refuse.
  const activating = isPlus && !serverPlus;
  const store = useLoadout();
  const [cat, setCat] = useState<Category>(CATEGORIES[0]);
  // The optimistic layer: slot → the item just tapped (null = just taken off). Cleared per slot
  // once the store catches up, or reverted with an alert if the equip failed.
  const [preview, setPreview] = useState<Partial<Record<EquipSlot, CatalogItem | null>>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [icon, setIcon] = useState<AppIconKey>(() => currentAppIcon());
  const myAccent = useMyNameAccent(profile?.id);
  const [accentBusy, setAccentBusy] = useState<NameAccentKey | 'none' | null>(null);
  const [drops, setDrops] = useState<TermDrop[]>([]);
  const [claiming, setClaiming] = useState<string | null>(null);

  const loadDrops = useCallback(() => {
    if (!TERM_DROPS_ON) return () => {};
    let live = true;
    fetchTermDrops().then((d) => live && setDrops(d));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => loadDrops(), [loadDrops]);
  const dropById = useMemo(() => new Map(drops.map((d) => [d.item_id, d])), [drops]);

  const live: Loadout = useMemo(() => {
    const merged: Loadout = { ...store };
    for (const [slot, item] of Object.entries(preview) as [EquipSlot, CatalogItem | null][]) {
      if (item) merged[slot] = { ...item, seasonStamp: null };
      else delete merged[slot];
    }
    return merged;
  }, [store, preview]);
  const cosmetics = resolveCosmetics(live);

  const tiles = useMemo<Tile[]>(() => {
    if (!cat.type) return [];
    const ownedIds = new Set(owned.filter((o) => o.type === cat.type).map((o) => o.id));
    const out: Tile[] = [];
    if (cat.key === 'flare') out.push({ kind: 'none' });
    const all = [...itemsOfType(cat.type)].sort(
      (a, b) =>
        Number(ownedIds.has(b.id)) - Number(ownedIds.has(a.id)) || RARITY_ORDER[a.rarity] - RARITY_ORDER[b.rarity]
    );
    for (const item of all) {
      const mine = ownedIds.has(item.id);
      // A term drop: only once claimed (the shelf is the only way in), wearable while Plus.
      const drop = dropById.get(item.id);
      if (drop) {
        if (mine)
          out.push(
            serverPlus
              ? { kind: 'wear', item, plus: true, term: drop.term_key }
              : { kind: 'plus-locked', item, term: drop.term_key, activating }
          );
        continue;
      }
      const plus = isPlusCosmetic(item);
      if (mine) out.push({ kind: 'wear', item, plus });
      else if (plus) out.push(serverPlus ? { kind: 'wear', item, plus } : { kind: 'plus-locked', item, activating });
      // Not owned and not Philoi+: earned-only items (the retired shop/earn economy), forge-pass-S1
      // you don't own, and starter items (everyone owns those) — none are shown.
    }
    return out;
  }, [owned, cat, serverPlus, activating, dropById]);

  function explainActivating() {
    Alert.alert(
      'Philoi+ is still activating',
      "Your purchase went through, but your account hasn't caught up yet. Give it a minute and try again."
    );
    void refreshPlus();
  }

  const ownedIds = useMemo(() => new Set(owned.map((o) => o.id)), [owned]);
  const open = useMemo(() => openDrops(drops), [drops]);

  async function onAccent(key: NameAccentKey | null) {
    if (key && !serverPlus) {
      if (activating) explainActivating();
      else router.push('/paywall');
      return;
    }
    if (!profile?.id || accentBusy || (myAccent ?? null) === key) return;
    setAccentBusy(key ?? 'none');
    try {
      await setNameAccent(profile.id, key);
    } catch (e) {
      Alert.alert("Couldn't change that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setAccentBusy(null);
    }
  }

  async function onClaim(drop: TermDrop) {
    if (!serverPlus) {
      if (activating) explainActivating();
      else router.push('/paywall');
      return;
    }
    if (claiming || ownedIds.has(drop.item_id)) return;
    setClaiming(drop.item_id);
    try {
      await claimTermDrop(drop.item_id);
      await refetch();
    } catch (e) {
      Alert.alert("Couldn't claim that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setClaiming(null);
    }
  }

  function isOn(item: CatalogItem | null): boolean {
    if (!cat.slot) return false;
    return item ? live[cat.slot]?.id === item.id : !live[cat.slot];
  }

  async function wear(item: CatalogItem | null) {
    const slot = cat.slot;
    if (pending || !slot) return;
    setPending(item?.id ?? 'none');
    setPreview((p) => ({ ...p, [slot]: item })); // the card changes NOW
    try {
      if (item) await equipCosmetic(item, slot);
      else await unequipCosmetic(slot);
      await refetch(); // pushes into the loadout store; Profile + Done re-render off the same write
    } catch (e) {
      Alert.alert("Couldn't change that", getErrorMessage(e, 'Something went wrong.'));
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
    if (t.kind === 'plus-locked') {
      if (t.activating) explainActivating();
      else router.push('/paywall');
      return;
    }
    const item = t.kind === 'none' ? null : t.item;
    if (isOn(item)) return;
    void wear(item);
  }

  async function onIcon(option: AppIconOption) {
    if (option.plus && !isPlus) {
      router.push('/paywall');
      return;
    }
    if (option.key === icon) return;
    if (!appIconSupported()) {
      Alert.alert('Coming with the next update', 'Custom app icons need the newest version of Philoi from the store. This is a preview.');
      return;
    }
    try {
      setIcon(await setAppIcon(option.key));
    } catch (e) {
      Alert.alert("Couldn't change the icon", getErrorMessage(e, 'Something went wrong.'));
    }
  }

  const showSpinner = loading && owned.length === 0 && cat.type !== null;

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color={V2.ink} />
          </Pressable>
          <Text style={styles.title}>Customize</Text>
          {isPlus ? (
            <View style={styles.plusPill}>
              <Text style={styles.plusPillText}>Philoi+</Text>
            </View>
          ) : (
            <Pressable onPress={() => router.push('/paywall')} hitSlop={8} accessibilityRole="button">
              <Text style={styles.getPlus}>Get Philoi+</Text>
            </Pressable>
          )}
        </View>

        {/* ── the live profile card ── */}
        <LiveCard
          name={profile?.display_name ?? 'You'}
          handle={profile?.handle ?? null}
          url={profile?.avatar_url}
          cosmetics={cosmetics}
          loadout={live}
          icon={APP_ICONS.find((o) => o.key === icon) ?? APP_ICONS[0]}
        />

        <View style={styles.body}>
          {/* ── left category rail ── */}
          <View style={styles.rail}>
            {RAIL.map((c) => {
              const on = c.key === cat.key;
              return (
                <Pressable
                  key={c.key}
                  style={[styles.railItem, on && styles.railItemOn]}
                  onPress={() => setCat(c)}
                  accessibilityRole="tab"
                  accessibilityLabel={c.label}
                  accessibilityState={{ selected: on }}>
                  <RailGlyph kind={c.key} color={on ? V2.ember2 : V2.dim} />
                  <Text style={[styles.railText, on && styles.railTextOn]}>{c.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* ── items ── */}
          <ScrollView style={styles.flex} contentContainerStyle={styles.grid}>
            {showSpinner ? <ActivityIndicator color={V2.ember} style={{ marginTop: 24 }} /> : null}
            {open.length > 0 && cat.type !== null ? (
              <DropShelf drops={open} ownedIds={ownedIds} isPlus={serverPlus} claiming={claiming} onClaim={(d) => void onClaim(d)} />
            ) : null}
            {cat.key === 'name' ? (
              <>
                <NameTile
                  label="None"
                  color={V2.ink}
                  name={profile?.display_name ?? 'You'}
                  on={!myAccent}
                  locked={false}
                  busy={accentBusy === 'none'}
                  onPress={() => void onAccent(null)}
                />
                {NAME_ACCENTS.map((a) => (
                  <NameTile
                    key={a.key}
                    label={a.label}
                    color={a.color}
                    name={profile?.display_name ?? 'You'}
                    on={myAccent === a.key}
                    locked={!serverPlus}
                    busy={accentBusy === a.key}
                    onPress={() => void onAccent(a.key)}
                  />
                ))}
                <Text style={styles.footNote}>Shows on your name in Rooms, DMs and your profile. Never on the Board.</Text>
              </>
            ) : cat.key === 'icon'
              ? APP_ICONS.map((o) => (
                  <IconTile key={o.key} option={o} on={o.key === icon} locked={o.plus && !isPlus} onPress={() => void onIcon(o)} />
                ))
              : tiles.map((t) => {
                  const item = t.kind === 'none' ? null : t.item;
                  return (
                    <ItemTile
                      key={item?.id ?? 'none'}
                      tile={t}
                      slot={cat.slot!}
                      live={live}
                      name={profile?.display_name ?? 'You'}
                      url={profile?.avatar_url}
                      on={t.kind === 'wear' || t.kind === 'none' ? isOn(item) : false}
                      busy={pending === (item?.id ?? 'none')}
                      onPress={() => onTile(t)}
                    />
                  );
                })}
            {cat.key === 'icon' && !appIconSupported() ? (
              <Text style={styles.footNote}>Icons switch on the newest app version. Tiles here are a preview.</Text>
            ) : null}
          </ScrollView>
        </View>
      </SafeAreaView>
    </View>
  );
}

// ───────────────────────────── live card ─────────────────────────────

function LiveCard({
  name,
  handle,
  url,
  cosmetics,
  loadout,
  icon,
}: {
  name: string;
  handle: string | null;
  url: string | null | undefined;
  cosmetics: EquippedCosmetics;
  loadout: Loadout;
  icon: AppIconOption;
}) {
  const behaviorLabel = FLARE_BEHAVIORS.find((b) => b.key === cosmetics.flareBehavior)?.label ?? 'None';
  return (
    <View style={styles.live}>
      <CardThemeBackdrop theme={cosmetics.cardTheme} />
      {/* Your own surface: the flare animates in full here. */}
      <IdentityAvatar name={name} url={url} size={64} cosmetics={cosmetics} intensity="full" />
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
          <Meta label="FLAME" value={loadout.flame?.name ?? 'Campfire'} />
          <Meta label="FLARE" value={loadout.flare ? `${loadout.flare.name} · ${behaviorLabel}` : 'None'} />
          <Meta label="CARD" value={cosmetics.cardTheme.name ?? 'Twilight'} />
          <Meta label="ICON" value={icon.name} />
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

// ───────────────────────────── tiles ─────────────────────────────

function ItemTile({
  tile,
  slot,
  live,
  name,
  url,
  on,
  busy,
  onPress,
}: {
  tile: Tile;
  slot: EquipSlot;
  live: Loadout;
  name: string;
  url: string | null | undefined;
  on: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const item = tile.kind === 'none' ? null : tile.item;
  const locked = tile.kind === 'plus-locked';
  // The preview is YOU wearing this one item over everything else you have on.
  const wearing: Loadout = { ...live };
  if (item) wearing[slot] = { ...item, seasonStamp: null };
  else delete wearing[slot];
  const look = resolveCosmetics(wearing);

  const sub = on
    ? 'Equipped'
    : busy
      ? 'Equipping…'
      : tile.kind === 'plus-locked'
        ? tile.activating
          ? 'Activating…'
          : tile.term
            ? `${tile.term} · Philoi+`
            : 'Philoi+'
        : tile.kind === 'none'
          ? 'No aura'
          : item?.type === 'FLARE'
            ? (FLARE_BEHAVIORS.find((b) => b.key === flareBehaviorFor(item))?.label ?? 'Glow')
            : tile.kind === 'wear' && tile.term
              ? tile.term
              : tile.kind === 'wear' && tile.plus
                ? 'Philoi+'
                : 'Yours';

  return (
    <Pressable
      onPress={onPress}
      style={[styles.tile, on && styles.tileOn, locked && styles.tileLocked]}
      accessibilityRole="button"
      accessibilityLabel={`${item?.name ?? 'No flare'}${on ? ', equipped' : tile.kind === 'plus-locked' ? ', Philoi+' : ''}`}>
      <View style={styles.tileArt}>
        {slot === 'card' ? (
          <View style={styles.cardSwatch}>
            <CardThemeBackdrop theme={look.cardTheme} radius={10} />
            <IdentityAvatar name={name} url={url} size={26} cosmetics={look} badge={false} intensity="reduced" />
          </View>
        ) : (
          // A grid is a repeated surface: reduced flare, so twelve tiles don't all spin at once.
          <IdentityAvatar name={name} url={url} size={40} cosmetics={look} intensity="reduced" />
        )}
      </View>
      <Text style={styles.tileName} numberOfLines={1}>
        {item?.name ?? 'None'}
      </Text>
      <Text style={[styles.tileSub, on && { color: V2.ember2 }, tile.kind === 'plus-locked' && { color: V2.gold }]} numberOfLines={1}>
        {sub}
      </Text>
      <View style={styles.corner}>
        {on ? (
          <View style={styles.check}>
            <Ionicons name="checkmark" size={11} color={V2.onEmber} />
          </View>
        ) : locked ? (
          <Ionicons name="lock-closed" size={12} color={tile.kind === 'plus-locked' ? V2.gold : V2.dim} />
        ) : null}
      </View>
    </Pressable>
  );
}

function IconTile({ option, on, locked, onPress }: { option: AppIconOption; on: boolean; locked: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.tile, on && styles.tileOn, locked && styles.tileLocked]}
      accessibilityRole="button"
      accessibilityLabel={`${option.name} app icon${on ? ', current' : locked ? ', Philoi+' : ''}`}>
      <View style={styles.tileArt}>
        <AppIconPreview option={option} size={48} />
      </View>
      <Text style={styles.tileName}>{option.name}</Text>
      <Text style={[styles.tileSub, on && { color: V2.ember2 }, locked && { color: V2.gold }]}>
        {on ? 'Current' : locked ? 'Philoi+' : option.plus ? 'Philoi+' : 'Free'}
      </Text>
      <View style={styles.corner}>
        {on ? (
          <View style={styles.check}>
            <Ionicons name="checkmark" size={11} color={V2.onEmber} />
          </View>
        ) : locked ? (
          <Ionicons name="lock-closed" size={12} color={V2.gold} />
        ) : null}
      </View>
    </Pressable>
  );
}

/** The bundled icon art, drawn live: twilight squircle + the recoloured brand flame. */
function AppIconPreview({ option, size }: { option: AppIconOption; size: number }) {
  const id = `icon-${option.key}`;
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#3B305A" />
          <Stop offset="1" stopColor="#1E1730" />
        </LinearGradient>
        <LinearGradient id={`${id}-fl`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={option.top} />
          <Stop offset="1" stopColor={option.bottom} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" rx="23" fill={`url(#${id}-bg)`} />
      <Svg x="27" y="25" width="46" height="50" viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
        <Path d={FLAME_PATH} fill={`url(#${id}-fl)`} transform={FLAME_MIRROR_TRANSFORM} />
      </Svg>
    </Svg>
  );
}

// ───────────────────────────── name accent + term drops ─────────────────────────────

function NameTile({
  label,
  color,
  name,
  on,
  locked,
  busy,
  onPress,
}: {
  label: string;
  color: string;
  name: string;
  on: boolean;
  locked: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.tile, on && styles.tileOn, locked && styles.tileLocked]}
      accessibilityRole="button"
      accessibilityLabel={`${label} name accent${on ? ', current' : locked ? ', Philoi+' : ''}`}>
      <View style={styles.tileArt}>
        <Text style={[styles.nameSample, { color }]} numberOfLines={1}>
          {name.split(' ')[0]}
        </Text>
      </View>
      <Text style={styles.tileName}>{label}</Text>
      <Text style={[styles.tileSub, on && { color: V2.ember2 }, locked && { color: V2.gold }]}>
        {busy ? 'Saving…' : on ? 'Current' : locked ? 'Philoi+' : label === 'None' ? 'Default' : 'Philoi+'}
      </Text>
      <View style={styles.corner}>
        {on ? (
          <View style={styles.check}>
            <Ionicons name="checkmark" size={11} color={V2.onEmber} />
          </View>
        ) : locked ? (
          <Ionicons name="lock-closed" size={12} color={V2.gold} />
        ) : null}
      </View>
    </Pressable>
  );
}

/** "Winter 2027 drop · 41 days left" and a claim button per item. Never random, never paid. */
function DropShelf({
  drops,
  ownedIds,
  isPlus,
  claiming,
  onClaim,
}: {
  drops: TermDrop[];
  ownedIds: Set<string>;
  isPlus: boolean;
  claiming: string | null;
  onClaim: (d: TermDrop) => void;
}) {
  const first = drops[0];
  const term = termByKey(first.term_key);
  const days = term ? daysLeftIn({ ...term, end: new Date(first.ends_at) }) : 0;
  return (
    <View style={styles.shelf}>
      <Text style={styles.shelfTitle}>
        {term?.label ?? first.term_key} drop · {days} {days === 1 ? 'day' : 'days'} left
      </Text>
      <Text style={styles.shelfSub}>Claim each one this term and it’s yours to keep.</Text>
      {drops.map((d) => {
        const item = getItem(d.item_id);
        const have = ownedIds.has(d.item_id);
        const busy = claiming === d.item_id;
        return (
          <View key={d.item_id} style={styles.shelfRow}>
            <Text style={styles.shelfName} numberOfLines={1}>
              {item?.name ?? d.item_id}
            </Text>
            <Text style={styles.shelfSlot}>{d.slot === 'flame' ? 'Flame' : d.slot === 'flare' ? 'Flare' : 'Card'}</Text>
            <Pressable
              onPress={() => onClaim(d)}
              disabled={have || busy}
              style={[styles.claim, have && styles.claimed]}
              accessibilityRole="button"
              accessibilityLabel={have ? `${item?.name ?? 'Item'} claimed` : `Claim ${item?.name ?? 'item'}`}>
              {busy ? (
                <ActivityIndicator size="small" color={V2.onEmber} />
              ) : (
                <Text style={[styles.claimText, have && styles.claimedText]}>{have ? 'Claimed' : isPlus ? 'Claim' : 'Philoi+'}</Text>
              )}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

// ───────────────────────────── rail glyphs ─────────────────────────────
// Custom, not Ionicons: flame · concentric-ring flare · ID card · app icon (FIX-J).

function RailGlyph({ kind, color }: { kind: CategoryKey; color: string }) {
  const s = 22;
  if (kind === 'flame') {
    return (
      <Svg width={s} height={s} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
        <Path d={FLAME_PATH} fill={color} transform={FLAME_MIRROR_TRANSFORM} />
      </Svg>
    );
  }
  if (kind === 'flare') {
    return (
      <Svg width={s} height={s} viewBox="0 0 24 24">
        <Circle cx="12" cy="12" r="3.2" fill={color} />
        <Circle cx="12" cy="12" r="6.6" stroke={color} strokeWidth="1.6" fill="none" opacity={0.85} />
        <Circle cx="12" cy="12" r="10" stroke={color} strokeWidth="1.3" fill="none" opacity={0.5} />
      </Svg>
    );
  }
  if (kind === 'card') {
    return (
      <Svg width={s} height={s} viewBox="0 0 24 24">
        <Rect x="2.5" y="5" width="19" height="14" rx="2.6" stroke={color} strokeWidth="1.6" fill="none" />
        <Circle cx="8" cy="11" r="2.2" fill={color} />
        <Path d="M4.9 16.2c.6-1.7 1.8-2.5 3.1-2.5s2.5.8 3.1 2.5" stroke={color} strokeWidth="1.4" fill="none" strokeLinecap="round" />
        <Path d="M13.5 10h5M13.5 13.2h3.6" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      </Svg>
    );
  }
  if (kind === 'name') {
    // "Aa" over an accent underline: your name, in a colour.
    return (
      <Svg width={s} height={s} viewBox="0 0 24 24">
        <Path d="M3.5 16 7.5 5.5 11.5 16M5 12.2h5" stroke={color} strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M19.5 10.5v5.5M19.5 13a2.6 2.6 0 1 0 0 .1" stroke={color} strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <Path d="M3.5 20h17" stroke={color} strokeWidth="1.6" strokeLinecap="round" opacity={0.6} />
      </Svg>
    );
  }
  return (
    <Svg width={s} height={s} viewBox="0 0 24 24">
      <Rect x="3" y="3" width="18" height="18" rx="5" stroke={color} strokeWidth="1.6" fill="none" />
      <Svg x="7.5" y="6.5" width="9" height="11" viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
        <Path d={FLAME_PATH} fill={color} transform={FLAME_MIRROR_TRANSFORM} />
      </Svg>
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  title: { color: V2.ink, fontFamily: Fonts.black, fontSize: 17 },
  getPlus: { color: V2.gold, fontFamily: Fonts.bodyBold, fontSize: 13 },
  plusPill: { borderRadius: 999, borderWidth: 1, borderColor: V2.gold, paddingHorizontal: 9, paddingVertical: 3 },
  plusPillText: { color: V2.gold, fontFamily: Fonts.black, fontSize: 11, letterSpacing: 0.4 },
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
  railItem: { alignItems: 'center', gap: 4, paddingVertical: 10, borderRadius: V2_RADIUS.tile },
  railItemOn: { backgroundColor: 'rgba(255,122,47,0.12)', borderWidth: 1, borderColor: 'rgba(255,122,47,0.4)' },
  railText: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 11 },
  railTextOn: { color: V2.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 10, paddingBottom: 60 },
  tile: {
    width: '31%',
    backgroundColor: V2.card,
    borderWidth: 1.5,
    borderColor: V2.line,
    borderRadius: V2_RADIUS.tile,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 2,
  },
  tileOn: { borderColor: V2.ember },
  tileLocked: { opacity: 0.72 },
  tileArt: { height: 58, alignItems: 'center', justifyContent: 'center' },
  tileName: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 11.5, textAlign: 'center' },
  tileSub: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 10, textAlign: 'center' },
  corner: { position: 'absolute', top: 6, right: 6 },
  check: { width: 16, height: 16, borderRadius: 8, backgroundColor: V2.ember, alignItems: 'center', justifyContent: 'center' },
  cardSwatch: {
    width: 64,
    height: 42,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: V2.line,
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingLeft: 8,
  },
  nameSample: { fontFamily: Fonts.black, fontSize: 17, maxWidth: '92%' },
  shelf: {
    width: '100%',
    padding: 12,
    gap: 8,
    borderRadius: V2_RADIUS.tile,
    borderWidth: 1,
    borderColor: V2.gold + '55',
    backgroundColor: 'rgba(255,209,102,0.06)',
    marginBottom: 4,
  },
  shelfTitle: { color: V2.gold, fontFamily: Fonts.black, fontSize: 13.5 },
  shelfSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 11.5, marginTop: -4 },
  shelfRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shelfName: { flex: 1, color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 12.5 },
  shelfSlot: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 11 },
  claim: { minWidth: 72, alignItems: 'center', backgroundColor: V2.ember2, borderRadius: V2_RADIUS.pill, paddingHorizontal: 12, paddingVertical: 6 },
  claimed: { backgroundColor: 'transparent', borderWidth: 1, borderColor: V2.line },
  claimText: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 12 },
  claimedText: { color: V2.dim },
  footNote: { width: '100%', color: V2.dim, fontFamily: Fonts.body, fontSize: 11, marginTop: 6, paddingHorizontal: 2 },
});
