import type { ReactNode } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';

// One draggable / pinchable / rotatable thing on the story canvas (SOUVENIRS §4). The same three
// gestures Instagram's story editor uses, simultaneously, so the muscle memory carries over: one
// finger moves, two fingers scale and rotate, and dragging onto the trash at the bottom deletes.
//
// Position is the layer's CENTRE in canvas points. The layer measures itself once (onLayout) so a
// sticker or a line of text of any size rotates and scales about its own middle.

export type LayerPlacement = { x: number; y: number; scale: number; rotation: number };

type Props = {
  id: string;
  initial: LayerPlacement;
  canvas: { width: number; height: number };
  /** 1 while any layer is being dragged — the parent shows the trash. */
  dragging: SharedValue<number>;
  /** 1 while the dragged layer is over the trash — the parent lights it. */
  overTrash: SharedValue<number>;
  onFront: (id: string) => void;
  onRemove: (id: string) => void;
  onDoubleTap?: (id: string) => void;
  children: ReactNode;
};

/** The trash zone, in canvas points: a circle above the bottom edge, centred. */
export const TRASH = { fromBottom: 64, radius: 46 };

export function CanvasLayer({ id, initial, canvas, dragging, overTrash, onFront, onRemove, onDoubleTap, children }: Props) {
  const x = useSharedValue(initial.x);
  const y = useSharedValue(initial.y);
  const scale = useSharedValue(initial.scale);
  const rotation = useSharedValue(initial.rotation);
  const w = useSharedValue(0);
  const h = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0, scale: 1, rotation: 0 });
  /** This layer is the one being dragged (overTrash is shared by every layer). */
  const active = useSharedValue(0);

  const cx = canvas.width / 2;
  const cy = canvas.height - TRASH.fromBottom;

  const pan = Gesture.Pan()
    .averageTouches(true)
    .onBegin(() => {
      runOnJS(onFront)(id);
    })
    .onStart(() => {
      start.value = { ...start.value, x: x.value, y: y.value };
      dragging.set(1);
      active.value = 1;
    })
    .onUpdate((e) => {
      x.value = start.value.x + e.translationX;
      y.value = start.value.y + e.translationY;
      const dx = x.value - cx;
      const dy = y.value - cy;
      overTrash.set(dx * dx + dy * dy < TRASH.radius * TRASH.radius ? 1 : 0);
    })
    .onFinalize(() => {
      const hit = active.value === 1 && overTrash.get() === 1;
      active.value = 0;
      dragging.set(0);
      overTrash.set(0);
      if (hit) runOnJS(onRemove)(id);
    });

  const pinch = Gesture.Pinch()
    .onStart(() => {
      start.value = { ...start.value, scale: scale.value };
    })
    .onUpdate((e) => {
      scale.value = Math.min(6, Math.max(0.2, start.value.scale * e.scale));
    });

  const rotate = Gesture.Rotation()
    .onStart(() => {
      start.value = { ...start.value, rotation: rotation.value };
    })
    .onUpdate((e) => {
      rotation.value = start.value.rotation + e.rotation;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((_e, ok) => {
      if (ok && onDoubleTap) runOnJS(onDoubleTap)(id);
    });

  const gesture = Gesture.Simultaneous(pan, pinch, rotate, doubleTap);

  const style = useAnimatedStyle(() => ({
    opacity: w.value === 0 ? 0 : 1,
    transform: [
      { translateX: x.value - w.value / 2 },
      { translateY: y.value - h.value / 2 },
      { rotate: `${rotation.value}rad` },
      { scale: scale.value * (active.value === 1 && overTrash.get() === 1 ? 0.6 : 1) },
    ],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[{ position: 'absolute', left: 0, top: 0 }, style]}
        onLayout={(e) => {
          w.value = e.nativeEvent.layout.width;
          h.value = e.nativeEvent.layout.height;
        }}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}
