import type { RefObject } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth/auth-context';
import { storyWatermark } from '@/lib/souvenirs/data';
import { canShareStoryToInstagram, canShareStoryToSnapchat, sendStory, type StoryTarget } from '@/lib/story-sticker/share';

// The one-tap way out for every full-frame story (SOUVENIRS §5). Instagram first: it posts straight
// into the person's Stories composer, already full-bleed. Snapchat next, straight into Snap's
// Preview screen via Creative Kit Lite (share sheet when it can't run). Save and the system sheet
// cover everything else. Every target exports the same frame, so every target carries the
// philoi.app/username footer; Snapchat also gets it as the caption, since Lite can't attach a link.

export type StorySurface = 'souvenir' | 'afterglow' | 'moment' | 'builder';

type Props = {
  exportRef: RefObject<View | null>;
  surface: StorySurface;
  dialogTitle: string;
  disabled?: boolean;
  /** Called before capture: lets the builder drop its selection chrome first. */
  beforeCapture?: () => Promise<void> | void;
};

const TARGETS: { key: StoryTarget; label: string; icon: IconName }[] = [
  { key: 'instagram', label: 'Stories', icon: 'camera' },
  { key: 'snapchat', label: 'Snapchat', icon: 'bolt' },
  { key: 'save', label: 'Save', icon: 'down' },
  { key: 'system', label: 'More', icon: 'share' },
];

export function StoryShareBar({ exportRef, surface, dialogTitle, disabled, beforeCapture }: Props) {
  const [busy, setBusy] = useState<StoryTarget | null>(null);
  const [saved, setSaved] = useState(false);
  const igDirect = canShareStoryToInstagram();
  const snapDirect = canShareStoryToSnapchat();
  const { profile } = useAuth();
  const caption = storyWatermark(profile?.handle) ?? 'philoi.app';

  async function run(target: StoryTarget) {
    if (busy || disabled) return;
    setBusy(target);
    try {
      await beforeCapture?.();
      const ok = await sendStory(exportRef, target, dialogTitle, caption);
      if (ok && target === 'save') setSaved(true);
      if (ok) {
        void track('story_shared', {
          surface,
          target,
          ig_direct: target === 'instagram' ? igDirect : null,
          snap_direct: target === 'snapchat' ? snapDirect : null,
        });
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={styles.row}>
      {TARGETS.map((t) => {
        const label = t.key === 'save' && saved ? 'Saved' : t.label;
        return (
          <Pressable
            key={t.key}
            onPress={() => run(t.key)}
            disabled={disabled || busy !== null}
            style={({ pressed }) => [styles.btn, t.key === 'instagram' && styles.primary, (pressed || disabled) && styles.dim]}
            accessibilityRole="button"
            accessibilityLabel={t.key === 'instagram' ? 'Share to Instagram Stories' : t.key === 'snapchat' ? 'Share to Snapchat' : label}>
            <View style={styles.iconWrap}>
              {busy === t.key ? (
                <ActivityIndicator size="small" color={t.key === 'instagram' ? '#160826' : '#F4F0FF'} />
              ) : (
                <Icon name={t.key === 'save' && saved ? 'check' : t.icon} size={20} color={t.key === 'instagram' ? '#160826' : '#F4F0FF'} />
              )}
            </View>
            <Text style={[styles.label, t.key === 'instagram' && styles.primaryLabel]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  primary: { backgroundColor: '#ffb0d6', borderColor: 'transparent' },
  dim: { opacity: 0.6 },
  iconWrap: { height: 22, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: Fonts.bodyBold, fontSize: 12, color: '#F4F0FF' },
  primaryLabel: { color: '#160826' },
});
