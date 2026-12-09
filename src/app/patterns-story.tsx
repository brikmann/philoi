import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useRef, useState, type Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { INKS, OVERLAY_WIDTH, type Ink } from '@/components/share-overlay/ink';
import { PLUS_BALANCE_HEIGHT, PlusBalanceOverlay } from '@/components/share-overlay/plus-balance';
import { PLUS_TERM_HEIGHT, PlusTermOverlay } from '@/components/share-overlay/plus-term';
import { Icon } from '@/components/ui/icon';
import { UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts } from '@/constants/theme';
import { useEntitlement } from '@/hooks/use-entitlement';
import { usePatterns } from '@/hooks/use-patterns';
import { useFlameRamp } from '@/lib/economy/flame-ramp';
import { dailyMinutes, daysPerWeek, domainSplit, heatStats, heatThresholds, weekGrid } from '@/lib/patterns';
import {
  canShareToInstagramStories,
  captureSticker,
  saveStickerToLibrary,
  shareStickerSystem,
  shareStickerToInstagram,
} from '@/lib/story-sticker/share';
import { termByKey, termOf } from '@/lib/term';

// /patterns-story?kind=term|balance&term=F26 — the Philoi+ term + balance shares (PHILOI_PLUS_SPEC
// §3d, SHARE-1 plus-term / plus-balance). A transparent sticker, not a card: the PNG keeps its alpha
// so Instagram lays only the ink over the student's own photo. Light / Dark / Flame ink, the equipped
// flame tints the accent. The preview sits on a stand-in photo; the export instance is painted
// off-screen with nothing behind it.
//
// Plus only, gated in place rather than by Redirect: membership (and the __DEV__ override) resolve a
// beat after mount, and a redirect on that first "no" would bounce a real member to the paywall.

export default function PatternsStoryScreen() {
  const { isMember } = useEntitlement();
  if (!UI_V2) return <Redirect href="/" />;
  return isMember ? <PatternsStory /> : <PlusOnly />;
}

function PlusOnly() {
  const router = useRouter();
  return (
    <View style={[styles.root, styles.stage]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Text style={styles.label}>Term shares are part of Philoi+.</Text>
      <Pressable onPress={() => router.replace('/paywall')} accessibilityRole="button" style={styles.cta}>
        <Text style={styles.ctaText}>See Philoi+</Text>
      </Pressable>
    </View>
  );
}

/** Stand-in photos for the preview: a dusk shot for light/flame ink, a bright one for dark ink. */
const BACKDROP: Record<Ink, [string, string, string]> = {
  light: ['#3B2A55', '#7A4B5E', '#C9875A'],
  flame: ['#2A2140', '#4C3A5C', '#8A6A70'],
  dark: ['#F4E9DA', '#E8D3BC', '#D6B99A'],
};

type Target = 'instagram' | 'save' | 'system';

function PatternsStory() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  const params = useLocalSearchParams<{ kind?: string; term?: string }>();
  const kind = params.kind === 'balance' ? 'balance' : 'term';
  const ramp = useFlameRamp();
  const exportRef = useRef<View>(null);
  const [ink, setInk] = useState<Ink>('light');
  const [busy, setBusy] = useState<Target | null>(null);
  const igReady = canShareToInstagramStories();

  const [now] = useState(() => new Date());
  const term = useMemo(() => termByKey(params.term ?? '') ?? termOf(now), [params.term, now]);
  const current = term.end > now;
  // The current term only counts up to now, so a future day never draws as an empty one.
  const shown = useMemo(() => ({ start: term.start, end: current ? new Date(now.getTime() + 1) : term.end }), [term, now, current]);
  const { sessions } = usePatterns(shown);

  const daily = useMemo(() => dailyMinutes(sessions ?? [], shown), [sessions, shown]);
  const thresholds = useMemo(() => heatThresholds(daily.values()), [daily]);
  const weeks = useMemo(() => weekGrid(term), [term]);
  const stats = useMemo(() => heatStats(daily), [daily]);
  const split = useMemo(() => domainSplit(sessions ?? [], shown), [sessions, shown]);

  const height = kind === 'balance' ? PLUS_BALANCE_HEIGHT : PLUS_TERM_HEIGHT;
  const scale = Math.min(1.1, (screenW - 56) / OVERLAY_WIDTH);
  const empty = sessions !== null && (kind === 'balance' ? split.total === 0 : stats.daysActive === 0);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/patterns'));

  const overlay = (ref?: Ref<View>) =>
    kind === 'balance' ? (
      <PlusBalanceOverlay ref={ref} ink={ink} ramp={ramp} data={{ termLabel: term.label, split }} />
    ) : (
      <PlusTermOverlay
        ref={ref}
        ink={ink}
        ramp={ramp}
        data={{
          termLabel: term.label,
          current,
          weeks,
          daily,
          thresholds,
          inRange: (d) => d >= shown.start && d < shown.end,
          daysActive: stats.daysActive,
          totalMinutes: stats.totalMinutes,
          longestRun: stats.longestRun,
          perWeek: daysPerWeek(stats.daysActive, shown),
        }}
      />
    );

  async function send(target: Target) {
    if (busy) return;
    setBusy(target);
    try {
      const uri = await captureSticker(exportRef, { width: OVERLAY_WIDTH, height });
      if (!uri) return;
      if (target === 'save') {
        await saveStickerToLibrary(uri);
        return;
      }
      const done = target === 'instagram' && igReady ? await shareStickerToInstagram(uri) : false;
      if (!done) await shareStickerSystem(uri, kind === 'balance' ? 'Share your balance' : 'Share your term');
    } catch (e) {
      console.warn('[patterns-story] share failed:', e);
    } finally {
      setBusy(null);
    }
  }

  const ready = sessions !== null && !empty;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 14 }]}>
      <Stack.Screen options={{ headerShown: false, animation: 'fade' }} />
      <View style={styles.header}>
        <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.round}>
          <Icon name="close" size={18} color={Colors.ink} />
        </Pressable>
        <Text style={styles.label}>{kind === 'balance' ? 'Share balance' : 'Share term'}</Text>
        <View style={styles.round} />
      </View>

      <View style={styles.stage}>
        <LinearGradient colors={BACKDROP[ink]} style={[styles.photo, { width: screenW - 32 }]}>
          {sessions === null ? (
            <ActivityIndicator color={ink === 'dark' ? '#140E22' : Colors.ink} />
          ) : empty ? (
            <Text style={[styles.empty, ink === 'dark' && { color: '#140E22' }]}>Nothing logged this term yet.</Text>
          ) : (
            <View style={{ width: OVERLAY_WIDTH * scale, height: height * scale }}>
              <View style={{ width: OVERLAY_WIDTH, height, transform: [{ translateX: (OVERLAY_WIDTH * (scale - 1)) / 2 }, { translateY: (height * (scale - 1)) / 2 }, { scale }] }}>
                {overlay()}
              </View>
            </View>
          )}
        </LinearGradient>
        <Text style={styles.hint}>Transparent sticker: it goes over your own photo.</Text>
      </View>

      <View style={styles.inks} accessibilityRole="radiogroup">
        {INKS.map((o) => {
          const on = o.key === ink;
          return (
            <Pressable
              key={o.key}
              onPress={() => setInk(o.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.chip, on && styles.chipOn]}>
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.actions}>
        <ActionButton
          primary
          icon="share"
          label={igReady ? 'Instagram Story' : 'Share'}
          busy={busy === 'instagram'}
          disabled={!ready}
          onPress={() => void send('instagram')}
        />
        <ActionButton icon="photo" label="Save" busy={busy === 'save'} disabled={!ready} onPress={() => void send('save')} />
        {igReady ? (
          <ActionButton icon="more" label="More" busy={busy === 'system'} disabled={!ready} onPress={() => void send('system')} />
        ) : null}
      </View>

      {ready ? (
        <View style={styles.offscreen} pointerEvents="none">
          {overlay(exportRef)}
        </View>
      ) : null}
    </View>
  );
}

function ActionButton({
  icon,
  label,
  primary,
  busy,
  disabled,
  onPress,
}: {
  icon: 'share' | 'photo' | 'more';
  label: string;
  primary?: boolean;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.action, primary && styles.actionPrimary, (disabled || busy) && styles.actionOff]}>
      {busy ? (
        <ActivityIndicator size="small" color={primary ? V2.onEmber : Colors.ink} />
      ) : (
        <Icon name={icon} size={16} color={primary ? V2.onEmber : Colors.ink} />
      )}
      <Text style={[styles.actionText, primary && styles.actionTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060414' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  label: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  photo: { flex: 1, maxHeight: 520, borderRadius: 22, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  empty: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  hint: { color: Colors.muted, fontFamily: Fonts.body, fontSize: 12 },
  inks: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 14 },
  chip: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: V2_RADIUS.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  chipOn: { backgroundColor: Colors.ink, borderColor: Colors.ink },
  chipText: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 13 },
  chipTextOn: { color: '#140E22' },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 14 },
  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    borderRadius: V2_RADIUS.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  actionPrimary: { flex: 1.6, backgroundColor: V2.ember2 },
  actionOff: { opacity: 0.5 },
  actionText: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 13.5 },
  actionTextPrimary: { color: V2.onEmber, fontFamily: Fonts.black },
  cta: { marginTop: 14, backgroundColor: V2.ember2, borderRadius: V2_RADIUS.pill, paddingHorizontal: 18, paddingVertical: 9 },
  ctaText: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 13.5 },
  offscreen: { position: 'absolute', top: -10000, left: 0 },
});
