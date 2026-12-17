import { Ionicons } from '@expo/vector-icons';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/ui/primary-button';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

// The reward-row language shared by mocks 47 and 103 (`.rw` / `.ri` / `.rlab` / `.rval`).
//
// One primitive rather than two near-identical copies: the mocks explicitly call for "same reward
// row language as mock 47", and every payout lists the same kinds of thing (XP, a badge, a
// cosmetic). Two implementations would drift the moment one of them gained another.
//
// A row is deliberately dumb — it renders what it is handed. Deciding WHAT was won belongs to the
// server (grant_reward); a screen that computed its own reward list could disagree with what was
// actually paid.

export type RewardRowKind = 'xp' | 'badge' | 'cosmetic';

export type RewardRowSpec = {
  kind: RewardRowKind;
  /** Bold first line — "XP", "\"Firestarter\" badge". */
  title: string;
  /** The quiet second line explaining where it came from. Optional. */
  detail?: string;
  /** Right-aligned amount (mock 47's `.rval`), e.g. "+1,000". Omit for rows with a chip instead. */
  value?: string;
  /** Small pill after the title — "LEGENDARY", "EARNED". */
  chip?: { label: string; color: string };
  /** Where it landed — mock 103's `.dest`, e.g. "→ earned". */
  destination?: string;
  /** The row's own colour — the cosmetic's rarity, the tier's accent. */
  accent?: string;
  /**
   * THE REWARD'S OWN ART, drawn in the icon tile in place of the kind glyph (mock 216). Passed as
   * a node rather than as an id because this row is deliberately dumb — it renders what it is
   * handed.
   */
  art?: ReactNode;
  /** Already taken — the row dims and its control becomes a tick. */
  claimed?: boolean;
  /**
   * The claim, INSIDE the row, in the slot `destination` would have used. Takes precedence over
   * `value` and `destination` — a row that can be claimed is a row whose right-hand side is the
   * claim.
   */
  claim?: { label: string; onPress: () => void; disabled?: boolean };
  /**
   * A cosmetic's action. Equip, not Claim — §0b of the parity pass.
   *
   * A title or a skin the event granted is ALREADY OWNED by the time this screen renders (the
   * grant minted it server-side, like everything else here). There is nothing to claim and nowhere
   * to fly it to: the only thing left to do with it is put it on. So the row carries the same verb
   * the unlock reveal uses, and `equipped` is its finished state rather than `claimed`.
   */
  equip?: { onPress: () => void; disabled?: boolean; equipped?: boolean };
};

const KIND_ICON: Record<RewardRowKind, { name: keyof typeof Ionicons.glyphMap; tint: string; bg: string }> = {
  xp: { name: 'flash', tint: Colors.amber, bg: 'rgba(242,163,60,0.16)' },
  badge: { name: 'star', tint: Colors.green, bg: 'rgba(61,168,92,0.16)' },
  cosmetic: { name: 'sparkles', tint: '#C99BF7', bg: 'rgba(168,85,247,0.16)' },
};

// Memoised: `rows` is already a stable useMemo, so this stops parent re-renders redrawing rows that
// cannot have changed.
export const RewardRow = memo(function RewardRow({ spec }: { spec: RewardRowSpec }) {
  const base = KIND_ICON[spec.kind];
  // The accent wins where it is given, so a row's icon, chip and action all carry one colour and
  // that colour is the reward's own rarity rather than a per-screen guess.
  const icon = spec.accent ? { ...base, tint: spec.accent, bg: withAlpha(spec.accent) } : base;
  const done = spec.claimed || spec.equip?.equipped;

  return (
    <View style={[styles.row, done && styles.rowClaimed]}>
      <View style={[styles.iconTile, { backgroundColor: icon.bg }]}>
        {spec.art ?? <Ionicons name={icon.name} size={16} color={icon.tint} />}
      </View>

      <View style={styles.labels}>
        <View style={styles.titleLine}>
          <Text style={styles.title} numberOfLines={1}>
            {spec.title}
          </Text>
          {spec.chip ? (
            <View style={[styles.chip, { backgroundColor: withAlpha(spec.chip.color) }]}>
              <Text style={[styles.chipText, { color: spec.chip.color }]}>{spec.chip.label}</Text>
            </View>
          ) : null}
        </View>
        {spec.detail ? (
          <Text style={styles.detail} numberOfLines={2}>
            {spec.detail}
          </Text>
        ) : null}
      </View>

      {done ? (
        // Taken. Not a disabled button — a disabled control still reads as something you failed to
        // press, and this is the opposite: the one row on screen that is finished.
        <View style={styles.takenSlot} accessibilityLabel="Claimed">
          <Ionicons name="checkmark" size={15} color={Colors.green} />
        </View>
      ) : spec.equip ? (
        // Mock 170's `.cbtn.equip` — gold, and deliberately not the ember PrimaryButton the Claim
        // rows use. Equipping is not claiming, and giving the two the same button would say it is.
        <Pressable
          style={[styles.equipBtn, spec.equip.disabled && styles.equipBtnDisabled]}
          onPress={spec.equip.onPress}
          disabled={spec.equip.disabled}
          accessibilityRole="button">
          <Text style={styles.equipBtnText}>Equip</Text>
        </Pressable>
      ) : spec.claim ? (
        // 🎨 THE REAL PRIMARY BUTTON, at row size. This was drawn with EmberFill, which paints the
        // same two ember stops but HORIZONTALLY and at a pill radius — while every other primary
        // CTA in the app is those stops at 135° with Radius.button. Identical palette, visibly
        // different object, which is what "isn't the ember UI the other buttons use" was. Now it is
        // literally the same component, so its press state, its disabled state and its gradient can
        // never drift from the rest again.
        <View style={styles.claimSlot}>
          <PrimaryButton
            label={spec.claim.label}
            onPress={spec.claim.onPress}
            disabled={spec.claim.disabled}
            compact
          />
        </View>
      ) : spec.value ? (
        <Text style={[styles.value, { color: icon.tint }]}>{spec.value}</Text>
      ) : spec.destination ? (
        <Text style={styles.destination}>{spec.destination}</Text>
      ) : null}
    </View>
  );
});

/** The chip background is the chip's own colour at low alpha — one input, so a new rarity can't
 * arrive with a background that doesn't match its text. */
function withAlpha(hex: string): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, 0.18)`;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    backgroundColor: Colors.achieverBg,
    borderRadius: Radius.card,
    paddingVertical: Spacing.twelve,
    paddingHorizontal: Spacing.twelve,
  },
  iconTile: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labels: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontFamily: Fonts.bodyBold,
    fontSize: 13.5,
    color: Colors.ink,
    flexShrink: 1,
  },
  detail: {
    fontFamily: Fonts.body,
    fontSize: 11.5,
    color: Colors.muted,
  },
  chip: {
    borderRadius: Radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  chipText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.4,
  },
  value: {
    fontFamily: Fonts.bodyBold,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  destination: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.textTertiary,
  },
  // The button sizes itself; this only stops the row's flex from squeezing it when the title runs
  // long.
  claimSlot: {
    flexShrink: 0,
  },
  // Dimmed rather than hidden. The manifest is a receipt as much as a set of controls — a row that
  // vanished on claim would leave the screen shrinking under the user's thumb and take the record
  // of what they won with it.
  rowClaimed: {
    opacity: 0.55,
  },
  takenSlot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(61,168,92,0.16)',
    flexShrink: 0,
  },
  equipBtnDisabled: {
    opacity: 0.45,
  },
  equipBtn: {
    backgroundColor: Colors.amber,
    borderRadius: Radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
    flexShrink: 0,
  },
  equipBtnText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12.5,
    color: '#241207',
  },
});
