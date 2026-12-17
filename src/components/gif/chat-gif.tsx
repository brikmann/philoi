import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { gifUrls, type ChatGifRef } from '@/lib/giphy';

// A GIF in a message (spec 24 §8, mock F): inline, playing and silent (a GIF has no sound), tap to
// pause and tap again to play. With Reduce Motion on it starts on GIPHY's still first frame and only
// moves when tapped. The sizes come from the body, so the row doesn't jump when the bytes land.

export function ChatGif({
  gif,
  width = 240,
  onLongPress,
}: {
  gif: ChatGifRef;
  /** A number in a bubble; '100%' inside a campfire post card. */
  width?: DimensionValue;
  onLongPress?: () => void;
}) {
  const reduced = useReducedMotion();
  // null = nobody has tapped yet: playing unless Reduce Motion is on.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const playing = chosen ?? !reduced;
  // Reduce Motion's first view is the still file; once played, the animated file stays mounted and
  // pausing freezes it where it is.
  const showStill = chosen === null && reduced;
  const ref = useRef<Image>(null);
  const urls = gifUrls(gif);
  const ratio = gif.width && gif.height ? Math.min(Math.max(gif.width / gif.height, 0.6), 1.8) : 4 / 3;

  function toggle() {
    const next = !playing;
    setChosen(next);
    if (showStill) return;
    const view = ref.current;
    const run = next ? view?.startAnimating : view?.stopAnimating;
    run?.call(view)?.catch(() => {});
  }

  return (
    <Pressable
      onPress={toggle}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={playing ? 'GIF, playing. Tap to pause' : 'GIF, paused. Tap to play'}
      style={[styles.frame, { width, aspectRatio: ratio }]}>
      <Image
        ref={ref}
        source={{ uri: showStill ? urls.still : urls.animated }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        autoplay={playing}
        transition={120}
        accessible={false}
      />
      {!playing ? (
        <View style={styles.play} pointerEvents="none">
          <Icon name="play" size={18} color={V2.ink} />
        </View>
      ) : null}
      <View style={styles.badge} pointerEvents="none">
        <Text style={styles.badgeText}>GIF</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  frame: {
    maxWidth: '100%',
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#2d2342',
    alignItems: 'center',
    justifyContent: 'center',
  },
  play: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  badgeText: { color: V2.ink, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.5 },
});
