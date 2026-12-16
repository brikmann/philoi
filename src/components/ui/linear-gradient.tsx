import { LinearGradient as ExpoLinearGradient } from 'expo-linear-gradient';
import type { ComponentProps } from 'react';

// Every gradient in the app goes through here, never 'expo-linear-gradient' directly.
//
// On Android, expo-linear-gradient renders `<View {...props} style={style}>` around the native
// gradient and the children. With only layout styles (height, padding, borderRadius) Fabric
// FLATTENS that View away and hoists its children into the parent. The moment the style gains a
// paint prop (opacity for a busy/disabled dim, a transform, a background) the View becomes real,
// and Fabric re-parents the gradient and children into it in the same commit. On Android that
// throws "addViewAt: View already has a parent", React Native drops the whole surface, and the app
// is a blank plum screen until relaunched. That was the Session Done → Done "crash" (2026-12-16
// cloud-sim run, logcat). A view that is real from its first frame never moves, so this pins it.
export function LinearGradient(props: ComponentProps<typeof ExpoLinearGradient>) {
  return <ExpoLinearGradient collapsable={false} {...props} />;
}
