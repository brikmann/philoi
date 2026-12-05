import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CampfireQr } from '@/components/campfire-showcase/campfire-qr';
import { EmberFill } from '@/components/ui/ember-fill';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { campfireUrl } from '@/lib/api/rooms';
import { useAuth } from '@/lib/auth/auth-context';

// ShareSpot 366 · "Share your campfire" — the "wanna see my campfire" moment. A QR plus
// philoi.app/{username} (never an @ in the URL — ShareSpot §1) and Copy / Share. Opened from the
// Campfire's share glyph and the ☰ drawer's header card (ss1). No params: it is always YOUR link.
export default function ShareCampfireScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const [copied, setCopied] = useState(false);

  const display = campfireUrl(profile?.handle);
  const href = display ? `https://${display}` : null;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/profile'));

  async function copy() {
    if (!href) return;
    await Clipboard.setStringAsync(href);
    setCopied(true);
    track('campfire_link_copied', {});
    setTimeout(() => setCopied(false), 1600);
  }

  async function share() {
    if (!href) return;
    track('campfire_link_shared', {});
    await Share.share({ message: `Come see my campfire on Philoi — ${href}`, url: href }).catch(() => {});
  }

  return (
    <View style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, Spacing.four) }]}>
        <View style={styles.grabber} />
        <Text style={styles.title}>Share your campfire</Text>

        {href && display ? (
          <>
            <View style={styles.qrCard}>
              <CampfireQr value={href} size={168} />
            </View>
            <Text style={styles.url} selectable>
              {display}
            </Text>
            <View style={styles.actions}>
              <Pressable style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]} onPress={copy} accessibilityRole="button">
                <Text style={styles.copyText}>{copied ? 'Copied ✓' : 'Copy link'}</Text>
              </Pressable>
              <Pressable style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]} onPress={share} accessibilityRole="button">
                <EmberFill radius={14} direction="diagonal">
                  <View style={styles.shareInner}>
                    <Text style={styles.shareText}>Share</Text>
                  </View>
                </EmberFill>
              </Pressable>
            </View>
          </>
        ) : (
          <Text style={styles.empty}>Pick a username first — it becomes your campfire link.</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(6,4,14,0.62)',
  },
  sheet: {
    marginHorizontal: Spacing.two,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: '#1A1230',
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: '#2E2348',
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.twelve,
    alignItems: 'center',
  },
  grabber: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#2E2348',
    marginBottom: Spacing.four,
  },
  title: {
    fontFamily: Fonts.bodyBold,
    fontSize: 18,
    color: Colors.ink,
    marginBottom: Spacing.four,
  },
  qrCard: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
  },
  url: {
    fontFamily: Fonts.bodyBold,
    fontSize: 16,
    color: '#ffb05a',
    marginTop: Spacing.three,
    marginBottom: Spacing.four,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.twelve,
    alignSelf: 'stretch',
  },
  copyBtn: {
    flex: 1,
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 16,
    color: '#ffb05a',
  },
  shareBtn: {
    flex: 1,
    height: 50,
    borderRadius: 14,
    overflow: 'hidden',
  },
  shareInner: {
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareText: {
    fontFamily: Fonts.black,
    fontSize: 16,
    color: '#1a0e05',
  },
  pressed: {
    opacity: 0.8,
  },
  empty: {
    fontFamily: Fonts.body,
    fontSize: 14,
    color: Colors.spaceDim,
    textAlign: 'center',
    marginBottom: Spacing.four,
  },
});
