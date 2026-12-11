import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuraTier } from '@/components/economy/applied-art';
import { CosmeticContextPair } from '@/components/economy/cosmetic-in-context';
import { EmberPill, RarityLabel } from '@/components/economy/economy-bits';
import { ItemArt } from '@/components/economy/item-art';
import { EquippedTitle } from '@/components/economy/loadout-bits';
import { ProfileHero } from '@/components/economy/profile-hero';
import { EmberBands, SeasonChip, isSeasonItem } from '@/components/economy/season-chip';
import { RewardGlyph, type RewardGlyphName } from '@/components/ui/glyphs-rewards';
import { NavGlyph } from '@/components/ui/nav-glyph';
import { SPACE_GUTTER, SpaceHeader } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useInventory, type OwnedItem } from '@/hooks/use-inventory';
import { equipCosmetic } from '@/lib/api/inventory';
import { useActiveSession } from '@/lib/active-session-context';
import { useAuth } from '@/lib/auth/auth-context';
import {
  CAMPFIRE_FINISHER_TITLE,
  isCampfireFinisherKey,
  itemsOfType,
  titleLabel,
  type CatalogItem,
  type ItemType,
} from '@/lib/economy/catalog';
import { passUnlockLevel } from '@/lib/economy/forge-pass';
import { useLoadout } from '@/lib/economy/loadout';
import { RARITY_COLOR, RARITY_LABEL, RARITY_ORDER, type Rarity } from '@/lib/economy/rarity';
import { getErrorMessage } from '@/lib/errors';
import { LockerV2Screen } from '@/components/identity-v2/locker-v2';
import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// LOADOUT — your fit, then its slots (mock 317 frame 3, de-choppying mock 250). The hub the
// inventory and the profile's "Edit loadout" link into.
//
//   • Live preview up top — ProfileHero, the profile's own composite (flare glow + halo + card +
//     banner + title), wearing the signed-in user's loadout store, with the flame beside it and a
//     "LEGENDARY FIT" chip for the rarest piece you have on. An equip awaits the inventory refetch,
//     which pushes into that store, so the preview AND the profile tab re-render off the same write.
//     There is no second copy of "what you're wearing" here to fall out of step.
//   • Equip slots — a vertical list, not a strip of tabs over a grid you scrub through: Flame ·
//     Flare · Halo · Profile card · Title, then Particle · Banner · Audio under "More". Each row
//     shows what's in it (art + name) outlined in its rarity. SFX folds into Audio: both are things
//     you hear.
//   • Tap a slot → that category in a sheet: owned first (rarity-bordered, the equipped one ringed),
//     then the rest of the live catalog for that slot greyed, each saying how to get it (Flame Pass
//     level, box drop, or the earn condition). Equipping closes the sheet so the preview shows you
//     the new look.
//
// The flame is shown BESIDE the identity, never as the avatar: the avatar is the person (mock 248).
// ══════════════════════════════════════════════════════════════════════════════════════════════

// 'flame' is the nav set's flame (the same mark as the Lock-in tab); every other slot glyph lives in
// glyphs-rewards.tsx. Both sets are the same 48-grid hand, so the list reads as one family.
type SlotTab = { key: string; label: string; glyph: RewardGlyphName | 'flame'; types: ItemType[] };

// Mock 317's five, in its order — the pieces that make up how you LOOK.
const PRIMARY: SlotTab[] = [
  { key: 'flame', label: 'Flame', glyph: 'flame', types: ['FLAME'] },
  { key: 'flare', label: 'Flare', glyph: 'flare', types: ['FLARE'] },
  { key: 'halo', label: 'Halo', glyph: 'halo', types: ['HALO'] },
  { key: 'card', label: 'Profile card', glyph: 'card', types: ['CARD'] },
  { key: 'title', label: 'Title', glyph: 'title', types: ['TITLE'] },
];
// Still equippable here — the old tab strip carried them — just below the fit.
const MORE: SlotTab[] = [
  { key: 'particle', label: 'Particle', glyph: 'particle', types: ['PARTICLE'] },
  { key: 'banner', label: 'Banner', glyph: 'banner', types: ['BANNER'] },
  { key: 'audio', label: 'Audio', glyph: 'audio', types: ['AUDIO', 'SFX'] },
];

function SlotGlyph({ name, color, size = 14 }: { name: SlotTab['glyph']; color: string; size?: number }) {
  return name === 'flame' ? <NavGlyph name="flame" size={size} color={color} /> : <RewardGlyph name={name} size={size} color={color} />;
}

/** A tile in the sheet: an owned item (equippable), or a catalog item you don't have yet. */
type Tile = { kind: 'owned'; item: OwnedItem } | { kind: 'locked'; item: CatalogItem };

/**
 * How to get a locked item, short enough for a tile. The catalog's own `howToGet` wins — it is the
 * sentence that describes what the SERVER grants on — and the acquisition route covers the rest.
 */
function howToGet(item: CatalogItem): string {
  if (item.howToGet) return item.howToGet;
  switch (item.acquisition) {
    case 'forge-pass-S1': {
      const level = passUnlockLevel(item.id);
      if (level === 0) return 'Flame Pass · instant';
      return level ? `Flame Pass Lv ${level}` : 'Flame Pass';
    }
    case 'box':
      return 'Box drop';
    case 'earned':
      return 'Earned by standing';
    case 'default':
      return 'Starter set';
    case 'drop':
      return 'Meme Monday drop';
  }
}

// v2 (UI_V2, agents/14_locker_customizer.md): the left-rail customizer with a live card. Flag off =
// this production screen, unchanged.
export default function LoadoutRoute() {
  // ECONOMY_V2_ENABLED is on wherever UI_V2 is, and also alone: the Locker is the post-gacha one.
  return ECONOMY_V2_ENABLED ? <LockerV2Screen /> : <LoadoutScreen />;
}

function LoadoutScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { owned, embers, loading, refetch } = useInventory();
  const loadout = useLoadout();
  const { session: activeSession } = useActiveSession();
  const auraTier = useAuraTier(activeSession);
  // The slot whose sheet is open, if any.
  const [sheet, setSheet] = useState<SlotTab | null>(null);
  // The id mid-equip. One at a time: a second tap while the first is in flight would race two
  // equips into one slot, and whichever lands last would win silently.
  const [pending, setPending] = useState<string | null>(null);

  // The rarest piece you have on — the preview's "LEGENDARY FIT" chip.
  const fit = useMemo<Rarity | null>(() => {
    let best: Rarity | null = null;
    for (const item of Object.values(loadout)) {
      if (item && (best === null || RARITY_ORDER[item.rarity] > RARITY_ORDER[best])) best = item.rarity;
    }
    return best;
  }, [loadout]);

  async function equip(item: OwnedItem) {
    if (pending) return;
    setPending(item.id);
    try {
      await equipCosmetic(item);
      // Feeds the loadout store (use-inventory) — which is what the preview above and the profile
      // tab both render from. That one write IS "the preview and the profile update together".
      await refetch();
      // Close on success, so what you see next is the preview behind the sheet: the new look, on you.
      setSheet(null);
    } catch (e) {
      Alert.alert("Couldn't equip that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setPending(null);
    }
  }

  function onTile(t: Tile) {
    if (t.kind === 'locked') {
      Alert.alert(displayName(t.item), `${howToGet(t.item)}\n\n${t.item.lore}`);
      return;
    }
    // An SFX picks Start / End / Both, and the equipped item's Unequip lives on its detail screen —
    // a bare tap here must never silently pick a slot or empty one. The sheet closes first: a Modal
    // left up would sit over the screen it just opened.
    if (t.item.type === 'SFX' || t.item.equipped) {
      setSheet(null);
      router.push({ pathname: '/inventory/[itemId]', params: { itemId: t.item.id } });
      return;
    }
    void equip(t.item);
  }

  const flame = loadout.flame;

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <SpaceHeader title="Your loadout" right={<EmberPill embers={embers} />} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>

        {/* ── Live preview: the whole fit, as other people see it ── */}
        <ProfileHero
          userId={profile?.id}
          name={profile?.display_name ?? 'You'}
          avatarUrl={profile?.avatar_url}
          loadout={loadout}
          avatarSize={60}
          auraTier={auraTier}
          showHalo
          title={loadout.title ? <EquippedTitle /> : <Text style={styles.noTitle}>No title equipped</Text>}
          trailing={
            flame ? (
              <View style={styles.flame} accessibilityLabel={`Flame: ${flame.name}`}>
                <ItemArt item={flame} size={34} />
              </View>
            ) : null
          }>
          {fit ? (
            <View style={[styles.fitChip, { borderColor: RARITY_COLOR[fit] + '66', backgroundColor: RARITY_COLOR[fit] + '1F' }]}>
              <Text style={[styles.fitChipText, { color: RARITY_COLOR[fit] }]}>{RARITY_LABEL[fit]} FIT</Text>
            </View>
          ) : null}
          <Text style={styles.previewMeta}>Live preview — updates as you equip</Text>
        </ProfileHero>

        <Text style={styles.sectionLabel}>Equip — tap a slot to change</Text>
        {loading && owned.length === 0 ? <ActivityIndicator color={Colors.navEmber} style={styles.spinner} /> : null}
        <View style={styles.slots}>
          {PRIMARY.map((t, i) => (
            <SlotRow key={t.key} tab={t} owned={owned} last={i === PRIMARY.length - 1} onPress={() => setSheet(t)} />
          ))}
        </View>

        <Text style={styles.sectionLabel}>More</Text>
        <View style={styles.slots}>
          {MORE.map((t, i) => (
            <SlotRow key={t.key} tab={t} owned={owned} last={i === MORE.length - 1} onPress={() => setSheet(t)} />
          ))}
        </View>

        <Pressable style={styles.invLink} onPress={() => router.push('/inventory')} accessibilityRole="button">
          <Text style={styles.invLinkText}>Open full inventory</Text>
          <UiGlyph name="forward" size={13} color={Colors.navEmber2} />
        </Pressable>
      </ScrollView>

      <SlotSheet tab={sheet} owned={owned} pending={pending} onTile={onTile} onClose={() => setSheet(null)} />
    </SafeAreaView>
  );
}

function displayName(item: CatalogItem & { seasonStamp?: string | null }): string {
  return item.labelIsStamp || item.type === 'TITLE' ? titleLabel(item).name : item.name;
}

/** What's in a slot right now. Audio counts an equipped SFX too. */
function equippedIn(tab: SlotTab, owned: OwnedItem[]): OwnedItem | undefined {
  return owned.find((o) => tab.types.includes(o.type) && o.equipped);
}

/** One equip slot (mock 317's `.slot`): the art + name of what's in it, outlined in its rarity. */
function SlotRow({ tab, owned, last, onPress }: { tab: SlotTab; owned: OwnedItem[]; last: boolean; onPress: () => void }) {
  const item = equippedIn(tab, owned);
  const count = owned.filter((o) => tab.types.includes(o.type)).length;
  const colour = item ? RARITY_COLOR[item.rarity] : null;
  return (
    <Pressable
      style={[styles.slot, !last && styles.slotDivider]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${tab.label}: ${item ? displayName(item) : 'none equipped'}. ${count} owned. Change`}>
      <View style={[styles.slotArt, colour ? { borderColor: colour } : null]}>
        {item ? <ItemArt item={item} size={30} motion="off" /> : <SlotGlyph name={tab.glyph} color={Colors.spaceFaint} size={18} />}
      </View>
      <View style={styles.slotText}>
        <Text style={styles.slotKey}>{tab.label.toUpperCase()}</Text>
        <Text style={[styles.slotValue, colour ? { color: colour } : styles.slotEmpty]} numberOfLines={1}>
          {item ? displayName(item) : 'None equipped'}
        </Text>
      </View>
      <Text style={styles.slotCount}>{count} owned</Text>
      <UiGlyph name="forward" size={14} color={Colors.spaceFaint} />
    </Pressable>
  );
}

/** One category, in a sheet — what you own first, then what you could get next. */
function SlotSheet({
  tab,
  owned,
  pending,
  onTile,
  onClose,
}: {
  tab: SlotTab | null;
  owned: OwnedItem[];
  pending: string | null;
  onTile: (t: Tile) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  // The last slot opened, held through the close animation so the sheet doesn't empty as it slides.
  const [shown, setShown] = useState<SlotTab | null>(tab);
  if (tab && tab !== shown) setShown(tab);

  const tiles = useMemo<Tile[]>(() => {
    if (!shown) return [];
    const mine = owned.filter((o) => shown.types.includes(o.type));
    const ownedIds = new Set(mine.map((o) => o.id));
    // A campfire finisher is owned as `<template>:<challenge>`, so the bare template never matches
    // an owned id. Once you hold any finisher, the template is not something you're missing.
    const ownsFinisher = mine.some((o) => isCampfireFinisherKey(o.id));

    const ownedTiles: Tile[] = [...mine]
      .sort((a, b) => Number(b.equipped) - Number(a.equipped) || RARITY_ORDER[b.rarity] - RARITY_ORDER[a.rarity])
      .map((item) => ({ kind: 'owned', item }));
    const lockedTiles: Tile[] = shown.types
      .flatMap((t) => itemsOfType(t))
      .filter((i) => !ownedIds.has(i.id) && !(ownsFinisher && i.id === CAMPFIRE_FINISHER_TITLE))
      // Nearest-first: what you could plausibly get next leads, the mythic chase closes the grid.
      .sort((a, b) => RARITY_ORDER[a.rarity] - RARITY_ORDER[b.rarity])
      .map((item) => ({ kind: 'locked', item }));
    return [...ownedTiles, ...lockedTiles];
  }, [owned, shown]);

  const ownedCount = tiles.filter((t) => t.kind === 'owned').length;
  // Owned tiles sort equipped-first, so this is the slot's equipped piece when there is one.
  const equippedHere = tiles.find((t) => t.kind === 'owned' && t.item.equipped)?.item;

  return (
    <Modal visible={tab !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, Spacing.three) }]}>
        <View style={styles.handle} />
        <View style={styles.shead}>
          <Text style={styles.sheadL}>
            {shown?.label} · {ownedCount} owned
          </Text>
          <Text style={styles.sheadR}>tap to equip</Text>
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody} showsVerticalScrollIndicator={false}>
          <View style={styles.grid}>
            {tiles.map((t) => (
              <LoadoutTile key={`${t.kind}:${t.item.id}`} tile={t} pending={pending === t.item.id} onPress={() => onTile(t)} />
            ))}
          </View>
          {/* Below the grid, so picking stays at the top: the equipped piece on its real surfaces. */}
          {equippedHere ? <CosmeticContextPair item={equippedHere} /> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function LoadoutTile({ tile, pending, onPress }: { tile: Tile; pending: boolean; onPress: () => void }) {
  const { item } = tile;
  const locked = tile.kind === 'locked';
  const equipped = tile.kind === 'owned' && tile.item.equipped;
  const colour = RARITY_COLOR[item.rarity];

  return (
    <Pressable
      style={[styles.tile, { borderColor: colour + '66' }, equipped && styles.tileEquipped]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: equipped, disabled: locked }}
      accessibilityLabel={`${displayName(item)}${equipped ? ', equipped' : locked ? `, locked. ${howToGet(item)}` : ''}`}>
      {equipped ? (
        <View style={styles.equippedBadge}>
          <EmberBands />
          <Text style={styles.equippedBadgeText}>✓ Equipped</Text>
        </View>
      ) : null}
      {locked ? (
        <View style={styles.lock}>
          <UiGlyph name="lock" size={11} color={Colors.spaceFaint} />
        </View>
      ) : null}

      {/* Greyed rather than hidden: the art still says what you'd be getting. */}
      <View style={[styles.art, locked && styles.artLocked]}>
        {pending ? <ActivityIndicator color={Colors.navEmber} /> : <ItemArt item={item} size={38} />}
      </View>
      <Text style={[styles.name, locked && styles.nameLocked]} numberOfLines={1}>
        {displayName(item)}
      </Text>
      {locked ? (
        <Text style={styles.hint} numberOfLines={2}>
          {howToGet(item)}
        </Text>
      ) : (
        <View style={styles.tags}>
          <RarityLabel rarity={item.rarity} size={7} />
          {isSeasonItem(item) ? <SeasonChip size="xs" /> : null}
        </View>
      )}
    </Pressable>
  );
}

/** Mock 250's ink on the ember ramp. */
const INK_ON_EMBER = '#1a1020';

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  content: {
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: Spacing.six,
  },
  noTitle: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceDim,
  },
  // Mock 317's `.chip` — "LEGENDARY FIT", in the rarest equipped piece's colour.
  fitChip: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 6,
  },
  fitChipText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.5,
  },
  previewMeta: {
    fontFamily: Fonts.body,
    fontSize: 10.5,
    color: Colors.spaceDim,
    marginTop: 4,
  },
  flame: {
    paddingTop: 2,
  },
  // SpaceSection's voice.
  sectionLabel: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: Colors.spaceFaint,
    marginTop: Spacing.three + 2,
    marginBottom: Spacing.two,
    marginLeft: 4,
  },
  spinner: {
    marginVertical: Spacing.four,
  },
  slots: {
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 14,
    paddingHorizontal: Spacing.twelve,
  },
  slot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 11,
  },
  slotDivider: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.spaceLine,
  },
  slotArt: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    backgroundColor: Colors.spacePanel2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  slotText: {
    flex: 1,
  },
  slotKey: {
    fontFamily: Fonts.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.3,
    color: Colors.spaceFaint,
  },
  slotValue: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.ink,
    marginTop: 1,
  },
  slotEmpty: {
    color: Colors.spaceDim,
  },
  slotCount: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceDim,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5,3,12,0.6)',
  },
  sheet: {
    maxHeight: '78%',
    backgroundColor: Colors.spaceBg,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: Colors.spaceLine,
    paddingHorizontal: SPACE_GUTTER,
    paddingTop: Spacing.two,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.spaceLine,
    marginBottom: Spacing.two,
  },
  sheetBody: {
    paddingBottom: Spacing.three,
  },
  shead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: Spacing.one,
    paddingBottom: Spacing.twelve,
  },
  sheadL: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: Colors.spaceFaint,
  },
  sheadR: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceDim,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  tile: {
    width: '31.5%',
    aspectRatio: 0.86,
    borderRadius: 14,
    borderWidth: 1,
    backgroundColor: Colors.spacePanel,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
    paddingTop: 12,
    paddingBottom: 6,
    gap: 3,
    overflow: 'hidden',
  },
  // Mock 250's `.it.sel` — the ember ring. A thicker border in the ramp's orange rather than a
  // shadow, which Android would draw grey.
  tileEquipped: {
    borderWidth: 2,
    borderColor: Colors.navEmber,
    backgroundColor: 'rgba(255,122,47,0.08)',
  },
  equippedBadge: {
    position: 'absolute',
    top: 5,
    alignSelf: 'center',
    borderRadius: Radius.pill,
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    zIndex: 2,
  },
  equippedBadgeText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 7.5,
    color: INK_ON_EMBER,
  },
  lock: {
    position: 'absolute',
    top: 7,
    right: 8,
  },
  art: {
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artLocked: {
    opacity: 0.4,
  },
  name: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 9.5,
    color: Colors.ink,
    textAlign: 'center',
  },
  nameLocked: {
    color: Colors.spaceDim,
  },
  tags: {
    alignItems: 'center',
    gap: 3,
  },
  hint: {
    fontFamily: Fonts.body,
    fontSize: 7.5,
    lineHeight: 10,
    color: Colors.spaceFaint,
    textAlign: 'center',
  },
  invLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    marginTop: Spacing.four,
  },
  invLinkText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12.5,
    color: Colors.navEmber2,
  },
});
