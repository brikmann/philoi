import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CampfireBannerArt } from '@/components/campfire-banner-art';
import { CampfireBannerPicker } from '@/components/campfire-banner-picker';
import { CampfireEmojiPicker } from '@/components/campfire/campfire-emoji-picker';
import { BrandingEditor, EMPTY_BRANDING } from '@/components/discover/branding-editor';
import { PrivacySelector } from '@/components/privacy-selector';
import { NavGlyph } from '@/components/ui/nav-glyph';
import { Screen } from '@/components/ui/screen';
import { SPACE_GUTTER, SpaceButton, SpaceHeader, SpaceIconButton } from '@/components/ui/space-kit';
import { TextInput } from '@/components/ui/text-input';
import { DisciplineIcon, type DisciplineIconName } from '@/components/ui/discipline-icon';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useGroup } from '@/hooks/use-group';
import { setGroupBranding, type Branding, type BrandingValue } from '@/lib/api/branding';
import { setCampfireBanner, updateCampfireHouseRules, updateCampfirePrivacy, updateGroup } from '@/lib/api/groups';
import { DEFAULT_LOADOUT, getItem } from '@/lib/economy/catalog';
import { getErrorMessage } from '@/lib/errors';
import { GOAL_TYPE_GLYPH } from '@/lib/goal-types';
import { RANK_TIER_LABEL, RANK_TIER_METAL } from '@/lib/rank-tiers';
import type { CampfirePrivacy, GoalType, RankTierName } from '@/types/database';

// Same lightweight theme set as group/create.tsx — kept in sync there rather than shared,
// since duplicating a 4-line array is cheaper than a shared-module indirection for two files.
const THEME_OPTIONS: { value: GoalType; icon: DisciplineIconName }[] = [
  { value: 'custom', icon: 'flame' },
  { value: 'study', icon: GOAL_TYPE_GLYPH.study },
  { value: 'gym', icon: GOAL_TYPE_GLYPH.gym },
  { value: 'run', icon: GOAL_TYPE_GLYPH.run },
];

// §1 · THE EMOJI AND THE BANNER ARE OWNER-EDITABLE. THIS REVERSES R1.
//
// Round 2's R1 made the emoji immutable after creation and this screen enforced it: the theme
// tiles were deleted and handleSave echoed `group.emoji` straight back. R2 did the same for the
// banner — the choice moved into the create flow and "Set banner" came out of the options sheet.
//
// Both are reversed here, on Noah's call, and the on-device run is why. Immutability assumed the
// value was set well at creation. It is not: creation DERIVES the emoji from the goal type, so
// every campfire is born wearing a generic flame, and the banner defaults to null. A campfire
// called Goat showed up as "🔥 Goat" with no way to fix it — which is exactly the "header copy
// is generic" report. An identity you cannot set is not an identity, it is a placeholder.
//
// So both fields live here now, and both SAVE WITH THE FORM rather than on tap — see the banner
// picker's deferred mode for why that distinction matters.

// The join gate's choices (design-mocks/94). Deliberately NOT the full ten-tier ladder — a gate is a
// filter on strangers, and past Diamond there is nobody left to filter. Null is the first option
// because "anyone" is the honest default for a campfire that hasn't decided.
const GATE_OPTIONS: (RankTierName | null)[] = [null, 'bronze', 'silver', 'gold', 'platinum', 'diamond'];

// design-mocks/10's create form, pre-filled — same stage/field/icon-tile styling. Privacy
// (PHILOI_UI_SPEC.md §14: "editable by the owner in campfire settings / Edit campfire at any
// point") is the one setting from create that's also editable here; class/course fields
// aren't (course-tagging a campfire after the fact isn't part of this pass).
export default function EditGroupScreen() {
  const router = useRouter();
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const { group, refetch } = useGroup(groupId);
  const [name, setName] = useState('');
  // Display only now (the name field's glyph). Nothing on this screen writes it.
  const [goalType, setGoalType] = useState<GoalType>('custom');
  const [privacy, setPrivacy] = useState<CampfirePrivacy>('open');
  const [minJoinTier, setMinJoinTier] = useState<RankTierName | null>(null);
  const [houseRule, setHouseRule] = useState('');
  const [emoji, setEmoji] = useState('🔥');
  const [bannerId, setBannerId] = useState<string | null>(null);
  const [bannerPickerOpen, setBannerPickerOpen] = useState(false);
  // Spec 24 item 1 (0339): the room's Search card. groups(*) carries the columns; the generated
  // Group type predates them.
  const savedBranding = brandingOf(group);
  const [branding, setBranding] = useState<BrandingValue>(EMPTY_BRANDING);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!group) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- seeds the form from the fetched group (pre-existing)
    setName(group.name);
    setGoalType(group.goal_type);
    setPrivacy(group.privacy);
    setMinJoinTier(group.min_join_tier);
    setHouseRule(group.house_rule ?? '');
    setEmoji(group.emoji || '🔥');
    setBannerId(group.banner_item_id);
    setBranding(brandingOf(group));
  }, [group]);

  async function handleSave() {
    if (!name.trim()) {
      setError('Give your campfire a name.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // §1: the emoji is the picker's value now, not an echo of what was already there.
      // update_campfire_details(p_name, p_emoji) already took both arguments, so this needs no
      // migration — the second one was simply never being used for anything.
      await updateGroup(groupId, { name: name.trim(), emoji });
      if (group && privacy !== group.privacy) {
        await updateCampfirePrivacy(groupId, privacy);
      }
      // Owner-only server-side (set_campfire_banner checks ownership), and written only when it
      // actually moved — an unconditional call would fail for an ADMIN who is not the owner while
      // they were legitimately editing the name.
      if (group && bannerId !== group.banner_item_id) {
        await setCampfireBanner(groupId, bannerId);
      }
      // Owner or admin (set_group_branding gates on is_campfire_admin), written only when it moved.
      if (
        group &&
        (branding.cover_url !== savedBranding.cover_url ||
          branding.logo_url !== savedBranding.logo_url ||
          branding.brand_color !== savedBranding.brand_color)
      ) {
        await setGroupBranding(groupId, branding);
      }
      // Owner-only RPC — a member editing here would already have been stopped by the update above,
      // but the house rules carry their own check server-side either way.
      if (group && (minJoinTier !== group.min_join_tier || houseRule.trim() !== (group.house_rule ?? ''))) {
        await updateCampfireHouseRules(groupId, { minJoinTier, houseRule: houseRule.trim() || null });
      }
      await refetch();
      router.back();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not update your campfire.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen padded={false} style={styles.container}>
      {/* A modal, so the kit header without a back chevron — the close sits on the right, where it
          always was. */}
      <SpaceHeader
        title="Edit campfire"
        back={false}
        right={
          <SpaceIconButton onPress={() => router.back()} label="Close">
            <UiGlyph name="close" size={16} color={Colors.ink} />
          </SpaceIconButton>
        }
      />

      {/* No KeyboardAvoidingView here: <Screen> already wraps the page in one, and a second 'padding'
          one nested inside it double-counts the keyboard on iOS. */}
      <View style={styles.flex}>
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <Text style={styles.lbl}>Name</Text>
          <View style={styles.field}>
            <View style={styles.fieldIcon}>
              <DisciplineIcon name={THEME_OPTIONS.find((t) => t.value === goalType)?.icon ?? 'flame'} size={15} color={Colors.navEmber2} />
            </View>
            <TextInput style={styles.fieldInput} placeholder="e.g. Morning Lifters" value={name} onChangeText={setName} maxLength={40} />
          </View>

          <Text style={styles.lbl}>Emoji</Text>
          <CampfireEmojiPicker value={emoji} onChange={setEmoji} />

          {/* The banner opens the SAME picker the options sheet used to, in deferred mode so it
              reports a choice instead of writing one. The swatch is a live preview of what is
              selected — the real scene at tile size, not a colour chip, since the banners differ
              by scene rather than by hue. */}
          <Text style={styles.lbl}>Banner</Text>
          <Pressable
            style={styles.bannerRow}
            onPress={() => setBannerPickerOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Choose this campfire's banner">
            <View style={styles.bannerSwatch}>
              <CampfireBannerArt itemKey={bannerId} fadeTo="#161022" />
            </View>
            <Text style={styles.bannerLabel}>{bannerName(bannerId)}</Text>
            <UiGlyph name="forward" size={14} color={Colors.spaceFaint} />
          </Pressable>

          {/* How the room looks in Search (spec 24 mock A). Saves with the form, like the banner. */}
          <Text style={styles.lbl}>Cover, logo and colour</Text>
          <BrandingEditor id={groupId} name={name || group?.name || 'Your room'} value={branding} onChange={setBranding} />

          <Text style={styles.lbl}>Who can join</Text>
          <PrivacySelector value={privacy} onChange={setPrivacy} />

          {/* The join gate (mock 94's chip). Applies to people finding you through discovery — an
              invite code still gets someone in, because that is a member vouching in person.
              Ranks are retired under economy v2: no control (groups.min_join_tier stays in the DB
              and is saved back unchanged). */}
          {ECONOMY_V2_ENABLED ? null : (
          <>
          <Text style={styles.lbl}>Minimum rank to join</Text>
          <View style={styles.gateRow}>
            {GATE_OPTIONS.map((tier) => {
              const on = minJoinTier === tier;
              const metal = tier ? RANK_TIER_METAL[tier] : null;
              return (
                <Pressable
                  key={tier ?? 'any'}
                  onPress={() => setMinJoinTier(tier)}
                  style={[styles.gatePill, on && styles.gatePillOn, on && metal ? { borderColor: metal.outer } : null]}>
                  <Text style={[styles.gateLabel, on ? { color: metal?.text ?? Colors.navEmber2 } : null]}>
                    {tier ? `${RANK_TIER_LABEL[tier]}+` : 'Anyone'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          </>
          )}

          <Text style={styles.lbl}>House rule</Text>
          <View style={styles.field}>
            <View style={styles.fieldIcon}>
              <NavGlyph name="flame" size={14} color={Colors.navEmber2} />
            </View>
            <TextInput
              style={styles.fieldInput}
              placeholder="e.g. 2h/day minimum, six days a week"
              value={houseRule}
              onChangeText={setHouseRule}
              maxLength={160}
              multiline
            />
          </View>

          {error && <Text style={styles.error}>{error}</Text>}
        </ScrollView>

        <SpaceButton
          label="Save changes"
          onPress={handleSave}
          loading={loading}
          leading={<UiGlyph name="check" size={16} color="#2A0F05" />}
          style={styles.saveBtn}
        />
      </View>

      <CampfireBannerPicker
        visible={bannerPickerOpen}
        onClose={() => setBannerPickerOpen(false)}
        campfireName={name || group?.name || 'Your campfire'}
        groupId={groupId}
        currentBannerId={bannerId}
        onChanged={refetch}
        // Deferred — Save changes commits it, not the tap.
        onSelect={setBannerId}
      />
    </Screen>
  );
}

function brandingOf(group: object | null | undefined): BrandingValue {
  const b = (group ?? {}) as Branding;
  return { cover_url: b.cover_url ?? null, logo_url: b.logo_url ?? null, brand_color: b.brand_color ?? null };
}

/** The banner's display name, or the base hearth's when nothing has been chosen. */
function bannerName(itemKey: string | null): string {
  return getItem(itemKey ?? DEFAULT_LOADOUT.banner ?? '')?.name ?? 'Hearthlight';
}

const styles = StyleSheet.create({
  container: {
    paddingTop: Spacing.two,
    // Save changes sat on the safe-area line. SafeAreaView clears the home indicator; this is the
    // breathing room above it (CAMPFIRE_REDESIGN_SPEC: "CTAs above the bottom safe area"). This
    // modal hides the global bottom bar, so it keeps its own bottom edge.
    paddingBottom: Spacing.three,
  },
  flex: {
    flex: 1,
  },
  form: {
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: 16,
  },
  // The kit's section label (SpaceSection's type), at form spacing rather than its 24px top gap.
  lbl: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: Colors.spaceFaint,
    marginTop: 16,
    marginBottom: 8,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  fieldIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: 'rgba(255,122,47,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldInput: {
    flex: 1,
    backgroundColor: 'transparent',
    borderWidth: 0,
    padding: 0,
    fontSize: 13.5,
    color: Colors.ink,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 14,
    padding: 10,
  },
  bannerSwatch: {
    width: 76,
    height: 42,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: '#120C1A',
  },
  bannerLabel: {
    flex: 1,
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13.5,
    color: Colors.ink,
  },
  gateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  // SpaceChip's shape. Not SpaceChip itself: a selected gate takes its tier's metal colours, which
  // the kit chip (ember-only when on) has no slot for.
  gatePill: {
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: Radius.pill,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  gatePillOn: {
    backgroundColor: 'rgba(255,122,47,0.12)',
    borderColor: Colors.navEmber,
  },
  gateLabel: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12.5,
    color: Colors.spaceDim,
  },
  error: {
    fontFamily: Fonts.body,
    color: Colors.danger,
    marginTop: 10,
  },
  saveBtn: {
    marginHorizontal: SPACE_GUTTER,
  },
});
