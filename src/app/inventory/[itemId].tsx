import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CosmeticContextPair } from '@/components/economy/cosmetic-in-context';
import { EmberIcon } from '@/components/economy/ember-icon';
import { RarityLabel, SourceTag, formatEmbers } from '@/components/economy/economy-bits';
import { ItemArt } from '@/components/economy/item-art';
import { PreviewButton } from '@/components/economy/preview-button';
import { SeasonChip, isSeasonItem } from '@/components/economy/season-chip';
import { SellConfirmScreen, SellRewardScreen } from '@/components/economy/sell-flow';
import { SfxSlotPicker, type SfxChoice } from '@/components/economy/sfx-slot-picker';
import { PhiloiIcon } from '@/components/ui/philoi-icon';
import { SPACE_GUTTER, SpaceButton, SpaceEmpty, SpaceHeader } from '@/components/ui/space-kit';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useAudioPreview, useStopPreviewOnLeave } from '@/hooks/use-audio-preview';
import { useInventory } from '@/hooks/use-inventory';
import { equipCosmetic, salvageCosmetic, unequipCosmetic, type Inventory } from '@/lib/api/inventory';
import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { forgeStepFor, isForgeFuel } from '@/lib/economy/forge';
import { SFX_SLOTS, SLOT_LABEL, isCampfireFinisherKey, isDefaultItem, titleLabel, type SfxSlot } from '@/lib/economy/catalog';
import { requestInventoryRefresh } from '@/lib/economy/wallet-refresh';
import { getErrorMessage } from '@/lib/errors';
import { RARITY_COLOR, SALVAGE_EMBERS, SALVAGE_PCT, rarityGlow } from '@/lib/economy/rarity';

// Equip detail (mock 67B, 21i). One-tap Equip that NAMES the swap, plus Sell.
//
// Selling is the sharp edge here: it works on EARNED items too, and it is permanent — an earned
// title only comes back by earning it again. So the confirm escalates with what's at stake:
// anything Epic+ or earned gets a confirm, and the 1-of-1 "Ascended · Global" and dated season
// medals get an extra "this cannot be undone" step.
//
// Both halves of that sell used to be `Alert.alert` — a grey iOS dialog asking whether to part with
// a Mythic, and a second one announcing the payout. Mock 100 replaces them with our own two frames
// (components/economy/sell-flow.tsx): the confirm, and the reward whose embers fly into the balance
// chip. The GATE is unchanged — a throwaway Common still sells in one tap — but the reward loop
// plays on EVERY sale, gated or not, because the payout is the part worth showing either way.

export default function ItemDetailScreen() {
  const router = useRouter();
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const { inventory, owned, equippedBySlot, embers: walletEmbers, refetch } = useInventory();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Everything the reward frame needs, captured at the moment of the sale. It has to be self-
  // contained: the sold item leaves `owned` the instant the refetch lands, so by the time this
  // renders there is no `item` left to read a name or a balance-before off.
  //
  // `inventoryAtSale` is the identity of the read the sale happened against. It is how the reward
  // frame knows whether the wallet has actually come back yet: `loading` cannot say — useInventory
  // never flips it true again for a refetch — and comparing the NUMBER would call a genuinely
  // unchanged balance "not refreshed yet" forever. fetchInventory returns a fresh object each call,
  // so a different identity means a completed round trip and nothing else.
  const [sold, setSold] = useState<{
    name: string;
    embers: number;
    balanceBefore: number;
    inventoryAtSale: Inventory | null;
  } | null>(null);
  // Navigating away has to kill the audition — a preview that follows you to the next screen reads
  // as a bug, and the player is a shared singleton so it genuinely would.
  useStopPreviewOnLeave(itemId);
  const { stop: stopPreviewNow } = useAudioPreview();

  // Ahead of the `!found` guard on purpose. A sold item is gone from the inventory by design, and
  // checking ownership first would swap the reward frame for "You don't own that item" the moment
  // the refetch came back — the payout screen replaced by an error, on success.
  if (sold) {
    return (
      <SellRewardScreen
        itemName={sold.name}
        embers={sold.embers}
        balanceBefore={sold.balanceBefore}
        // Null until the refresh lands, which is what keeps the counter from finishing on a number
        // this screen invented. See the prop's own note in sell-flow.tsx.
        serverBalance={inventory && inventory !== sold.inventoryAtSale ? inventory.embers : null}
        onDone={() => router.back()}
      />
    );
  }

  const found = owned.find((o) => o.id === itemId);
  if (!found) {
    return (
      <SafeAreaView edges={['top']} style={styles.safe}>
        <SpaceHeader title="Inventory" />
        <SpaceEmpty title="You don't own that item." />
      </SafeAreaView>
    );
  }
  // Narrowed once into a const so the async handlers below close over a non-nullable value —
  // TypeScript can't carry the early-return narrowing into a callback otherwise.
  const item = found;

  const current = item.slot ? equippedBySlot[item.slot] : undefined;
  const payout = SALVAGE_EMBERS[item.rarity];
  // SFX carries no catalog slot since PUNCHLIST_13 — it gets the Start/End/Both picker instead of
  // the single Equip button, and is emphatically not showcase-only despite `slot` being null.
  const isSfx = item.type === 'SFX';
  const sfxSlots = item.slots.filter((s): s is SfxSlot => s === 'sfx_start' || s === 'sfx_stop');

  async function doEquip() {
    setBusy(true);
    try {
      if (item.equipped && item.slot) await unequipCosmetic(item.slot);
      else await equipCosmetic(item);
      await refetch();
      router.back();
    } catch (e) {
      Alert.alert("Couldn't do that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Start / End / Both. Each option is a toggle against the current state, so tapping the lit one
   * clears those slots — that's what makes a separate Unequip button unnecessary here.
   *
   * Deliberately does NOT navigate back the way doEquip does: choosing a slot is a decision people
   * revise ("actually, both"), and bouncing to the grid after every tap would make the second
   * thought cost a round trip.
   */
  async function chooseSfxSlots(choice: SfxChoice) {
    const targets: SfxSlot[] = choice === 'both' ? [...SFX_SLOTS] : [choice];
    const alreadyExactly = targets.every((s) => sfxSlots.includes(s)) && sfxSlots.length === targets.length;
    setBusy(true);
    try {
      if (alreadyExactly) {
        for (const slot of targets) await unequipCosmetic(slot);
      } else {
        // Clear any slot this item holds that the new choice doesn't, so picking Start after Both
        // actually vacates End rather than leaving it behind.
        for (const slot of sfxSlots.filter((s) => !targets.includes(s))) await unequipCosmetic(slot);
        for (const slot of targets) await equipCosmetic(item, slot);
      }
      await refetch();
    } catch (e) {
      Alert.alert("Couldn't do that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  // The gate is exactly what it was: a throwaway Common or Uncommon still sells in one tap, and
  // anything you cannot get back — permanent, earned, or Epic+ — is asked about first.
  const permanent = item.oneOfOne || item.type === 'MEDAL' || item.seasonStamped;
  const needsConfirm = permanent || item.source === 'earned' || ['epic', 'legendary', 'mythic'].includes(item.rarity);

  async function runSell() {
    setBusy(true);
    // Selling deletes the item; leaving its preview playing over the reward would be the one sound
    // in the app with nothing left to point at.
    stopPreviewNow();
    // Snapshotted BEFORE the sale and before any refresh — it is the figure the reward frame counts
    // UP FROM, so reading it afterwards would have the balance start where it ends.
    const balanceBefore = walletEmbers;
    try {
      // Untouched: the RPC decides the payout, and `embers` is what it actually granted. The
      // reward frame shows that number, never SALVAGE_EMBERS.
      const embers = await salvageCosmetic(item);
      setConfirming(false);
      setSold({ name: item.name, embers, balanceBefore, inventoryAtSale: inventory });
      // One broadcast rather than a local `refetch()`: this screen's own useInventory subscribes to
      // it (that is what feeds `serverBalance` below), and so does every other pill still mounted —
      // the inventory grid behind this screen, the shop, the Forge. See lib/economy/wallet-refresh.
      requestInventoryRefresh();
    } catch (e) {
      setConfirming(false);
      Alert.alert("Couldn't sell that", getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  if (confirming) {
    return (
      <SellConfirmScreen
        item={item}
        payout={payout}
        balance={walletEmbers}
        busy={busy}
        onConfirm={() => void runSell()}
        onCancel={() => setConfirming(false)}
      />
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      {/* The back chevron used to float over the hero art; it lives in the kit header now, and the
          hero is a panel under it. The bar names the slot so the screen says what it equips into. */}
      <SpaceHeader title={item.slot ? SLOT_LABEL[item.slot] : 'Showcase'} subtitle="Inventory" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <View style={[styles.glow, { backgroundColor: rarityGlow(item.rarity, 0.5) }]} />
          {/* The same 3px rarity rule the grid tile carries (mock 216), so tapping a tile lands on
              a screen wearing the tile's colour rather than on a neutral hero. */}
          <View style={[styles.rarityBar, { backgroundColor: RARITY_COLOR[item.rarity] }]} />
          <ItemArt item={item} size={120} />
        </View>

        {/* An audio cosmetic's art is a placeholder for the thing you actually own — the sound.
            The audition sits directly under it, which is as close to "the item itself" as this
            screen can get (PUNCHLIST_11). Renders nothing for items with no clip. */}
        <View style={styles.previewRow}>
          <PreviewButton item={item} />
        </View>

        <View style={styles.body}>
          {/* A campfire finisher's name is its grant label ("Goat 2nd Place Finisher"), not the template's. */}
          <Text style={styles.name}>{item.labelIsStamp ? `"${titleLabel(item).name}"` : item.name}</Text>
          <View style={styles.rarityRow}>
            <RarityLabel rarity={item.rarity} type={item.type} size={10} />
            {/* Mock 247: the Emberfall mark beside the rarity tag on every season item. */}
            {isSeasonItem(item) ? <SeasonChip size="sm" /> : null}
          </View>
          <Text style={styles.lore}>{item.lore}</Text>

          {/* Mock 254's status + use beats — the same stages the unlock reveal shows. */}
          <CosmeticContextPair item={item} />

          <View style={styles.tags}>
            <SourceTag source={item.source} />
            {/* The real stamp from the grant ("🌍 GLOBAL #1 · S1") when there is one. The generic
                "season-stamped" fallback is the SeasonChip beside the rarity now (mock 247). */}
            {item.seasonStamp && !item.labelIsStamp ? (
              <View style={styles.stamp}>
                <Text style={styles.stampText}>{item.seasonStamp}</Text>
              </View>
            ) : null}
          </View>

          {item.provenance ? <Text style={styles.provenance}>{item.provenance}</Text> : null}

          {/* Relics + Medals are showcase-only — no equip, provenance instead (21i). */}
          {item.showcaseOnly ? (
            <View style={styles.swap}>
              <Text style={styles.swapText}>
                This is a showcase piece. It lives in your vault rather than a slot — there&apos;s nothing to equip.
              </Text>
            </View>
          ) : isSfx ? (
            <View style={styles.sfxPicker}>
              <SfxSlotPicker slots={sfxSlots} onChoose={chooseSfxSlots} disabled={busy} />
            </View>
          ) : (
            <View style={styles.swap}>
              <Text style={styles.swapText}>
                {item.equipped
                  ? `Equipped now. Unequipping leaves your ${SLOT_LABEL[item.slot!]} slot empty.`
                  : current
                    ? `Equipping this replaces your current ${SLOT_LABEL[item.slot!]}, `
                    : `Nothing is in your ${SLOT_LABEL[item.slot!]} slot yet.`}
                {!item.equipped && current ? <Text style={styles.swapBold}>{current.name}</Text> : null}
                {!item.equipped && current ? '. One active at a time.' : ''}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.ctas}>
          {/* SFX equips through the Start/End/Both picker above — a single Equip button here would
              have to silently pick a slot on the user's behalf. */}
          {!item.showcaseOnly && !isSfx ? (
            <SpaceButton
              label={item.equipped ? `Unequip ${SLOT_LABEL[item.slot!]}` : `Equip ${SLOT_LABEL[item.slot!]}`}
              // Unequip is the step back, so it drops to the secondary panel; Equip is the ember action.
              variant={item.equipped ? 'secondary' : 'primary'}
              onPress={doEquip}
              disabled={busy}
            />
          ) : null}

          {/* Starter items have no Sell at all (#88). They're the floor a slot falls back to, so
              salvaging one would leave a slot with nothing to return to — the server refuses it
              regardless, and a button that always errors is worse than no button. */}
          {isDefaultItem(item.id) ? (
            <Text style={styles.sellNote}>Part of your starter set · permanent, can&apos;t be sold</Text>
          ) : ECONOMY_V2_ENABLED ? (
            // Economy v2: no salvage, no Forge. What you own stays yours.
            <Text style={styles.sellNote}>Yours to keep · the Forge and selling are retired</Text>
          ) : item.source === 'earned' ? (
            // 0213 — earned prestige (season titles, relics, medals, campfire finisher titles) is
            // never liquidatable. salvage_cosmetic refuses it, so there is no button to fail.
            <Text style={styles.sellNote}>
              {isCampfireFinisherKey(item.id) ? 'Earned with your campfire' : 'Earned'} · permanent, can&apos;t be sold
            </Text>
          ) : (
            <>
              {/* The Forge shortcut (mock 156 frame 2), sitting where it belongs: next to Sell, on
                  the screen you are already on when you have decided you don't want something.
                  That is the decision the Forge competes for — sell it for embers, or feed it in.
                  Offering the choice anywhere else would mean asking it before it has been made.

                  Only shown for items the Forge can actually take. isForgeFuel is the client's
                  mirror of forge_combine's gate, so a season item, a relic or starter gear never
                  gets a button that would fail — and the server refuses them anyway. Mythics get no
                  button either: there is no rung above them, so they are output only. */}
              {isForgeFuel(item) && forgeStepFor(item.rarity) ? (
                <Pressable
                  style={styles.forgeBtn}
                  onPress={() =>
                    router.push({
                      pathname: '/forge',
                      // Carried through so the Forge opens on the right recipe with this item
                      // already in a slot — "send to Forge" should not mean "find it again".
                      params: { rarity: item.rarity, items: item.ownedId },
                    })
                  }
                  disabled={busy}>
                  <PhiloiIcon name="forge" size={16} color={Colors.navEmber2} />
                  {/* No rung math on the tail: "3 epics make a legendary" is the Forge screen's
                      job, and it made this button read like a spec sheet. */}
                  <Text style={styles.forgeBtnText}>Send to the Forge</Text>
                </Pressable>
              ) : null}
              <Pressable
                style={styles.sellBtn}
                onPress={() => (needsConfirm ? setConfirming(true) : void runSell())}
                disabled={busy}>
                <View style={styles.sellBtnRow}>
                  <Text style={styles.sellBtnText}>Sell ·</Text>
                  <EmberIcon size={14} />
                  <Text style={styles.sellBtnText}>
                    {formatEmbers(payout)}{' '}
                    <Text style={styles.sellSub}>
                      · {SALVAGE_PCT[item.rarity]}% salvage ({item.rarity})
                    </Text>
                  </Text>
                </View>
              </Pressable>
              <Text style={styles.sellNote}>
                Selling unequips it and is permanent{needsConfirm ? ' · confirm required' : ''}
              </Text>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  content: {
    paddingBottom: Spacing.six,
  },
  // A kit panel with the rarity rule on its top edge — the same hero the shop's item screen wears,
  // so a thing you're looking at to buy and the thing once owned read as one object.
  hero: {
    height: 210,
    marginHorizontal: SPACE_GUTTER,
    marginBottom: Spacing.three,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    backgroundColor: Colors.spacePanel,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  glow: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
  },
  rarityBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    opacity: 0.9,
  },
  body: {
    paddingHorizontal: SPACE_GUTTER,
  },
  name: {
    fontFamily: Fonts.bodyBold,
    fontSize: 22,
    color: Colors.ink,
  },
  rarityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginTop: 2,
  },
  lore: {
    fontFamily: Fonts.body,
    fontStyle: 'italic',
    fontSize: 12.5,
    lineHeight: 19,
    color: Colors.spaceDim,
    marginTop: Spacing.twelve,
  },
  tags: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  stamp: {
    backgroundColor: 'rgba(185,139,255,0.14)',
    borderRadius: Radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  stampText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 8,
    letterSpacing: 0.8,
    color: Colors.legend,
  },
  provenance: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceDim,
    marginTop: Spacing.two,
  },
  previewRow: {
    alignItems: 'center',
    marginBottom: Spacing.two,
  },
  sfxPicker: {
    marginTop: Spacing.three,
  },
  swap: {
    marginTop: Spacing.three,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 14,
    padding: Spacing.twelve,
  },
  swapText: {
    fontFamily: Fonts.body,
    fontSize: 11.5,
    lineHeight: 17,
    color: Colors.spaceDim,
  },
  swapBold: {
    fontFamily: Fonts.bodyBold,
    color: Colors.ink,
  },
  ctas: {
    paddingHorizontal: SPACE_GUTTER,
    paddingTop: Spacing.four,
    gap: Spacing.two,
  },
  // Ember-outlined rather than filled: Sell is the established action on this screen and the Forge
  // is the alternative to it, not a replacement — a solid ember slab here would outrank Equip.
  forgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    backgroundColor: 'rgba(255,122,47,0.08)',
    borderWidth: 1,
    borderColor: Colors.navEmber,
    borderRadius: 16,
    minHeight: 50,
    paddingHorizontal: Spacing.two,
  },
  forgeBtnText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.navEmber2,
    textAlign: 'center',
  },
  // SpaceButton's secondary, hand-built because the label carries an inline ember glyph.
  sellBtn: {
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 16,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sellBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sellBtnText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.ink,
  },
  sellSub: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceDim,
  },
  sellNote: {
    fontFamily: Fonts.body,
    fontSize: 10.5,
    color: Colors.spaceDim,
    textAlign: 'center',
  },
});
