import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { forwardRef, useRef, useState } from 'react';
import { Modal, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { V2, V2_EMBER_GRADIENT } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { campfireUrl } from '@/lib/api/rooms';
import { useAuth } from '@/lib/auth/auth-context';
import {
  canShareToInstagramStories,
  captureSticker,
  shareStickerSystem,
  shareStickerToInstagram,
} from '@/lib/story-sticker/share';

// SHARE CAMPFIRE → INSTAGRAM STORIES (FIX-G). The drawer's "Share campfire" opened the plain text
// share sheet, with no Instagram target. This sheet previews a story card (avatar, name, "come sit
// at my campfire", philoi.app/{username}) and hands it to the Stories composer through the same
// native hand-off the lock-in sticker uses (modules/philoi-story-share, lib/story-sticker/share).
// When Instagram, the native module or the Facebook App ID is missing, the button falls back to
// the system share sheet with the image, and "Share link" still sends the URL as text.

type Busy = 'instagram' | 'image' | null;

export function ShareCampfireSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const cardRef = useRef<View>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [busy, setBusy] = useState<Busy>(null);
  const [copied, setCopied] = useState(false);

  const display = campfireUrl(profile?.handle);
  const href = display ? `https://${display}` : null;
  const igReady = canShareToInstagramStories();

  async function shareImage(target: Exclude<Busy, null>) {
    if (busy || !href) return;
    setBusy(target);
    try {
      const uri = await captureSticker(cardRef, size);
      if (!uri) return;
      let done = false;
      if (target === 'instagram') done = await shareStickerToInstagram(uri);
      if (!done) await shareStickerSystem(uri);
      void track('campfire_shared', { target: target === 'instagram' && done ? 'instagram_stories' : 'image' });
    } catch (e) {
      console.warn('[share-campfire] share failed:', e);
    } finally {
      setBusy(null);
    }
  }

  async function shareLink() {
    if (!href) return;
    void track('campfire_shared', { target: 'link' });
    await Share.share({ message: `Come see my campfire on Philoi — ${href}`, url: href }).catch(() => {});
  }

  async function copy() {
    if (!href) return;
    await Clipboard.setStringAsync(href);
    void track('campfire_shared', { target: 'copy' });
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.grabber} />
          <Text style={styles.title}>Share your campfire</Text>

          {href && display && profile ? (
            <>
              <View style={styles.preview}>
                <CampfireStoryCard
                  ref={cardRef}
                  name={profile.display_name || profile.handle || 'Me'}
                  avatarUrl={profile.avatar_url}
                  url={display}
                  onLayout={(w, h) => setSize({ width: w, height: h })}
                />
              </View>

              <Pressable
                style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
                onPress={() => void shareImage(igReady ? 'instagram' : 'image')}
                disabled={!!busy || size.width === 0}
                accessibilityRole="button">
                <LinearGradient colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryFill}>
                  <Text style={styles.primaryText}>
                    {busy ? 'Opening…' : igReady ? 'Share to Instagram Stories' : 'Share image'}
                  </Text>
                </LinearGradient>
              </Pressable>

              <View style={styles.row}>
                <Pressable style={styles.secondary} onPress={() => void shareLink()} accessibilityRole="button">
                  <Text style={styles.secondaryText}>📣 Share link</Text>
                </Pressable>
                <Pressable style={styles.secondary} onPress={() => void copy()} accessibilityRole="button">
                  <Text style={styles.secondaryText}>{copied ? 'Copied ✓' : '🔗 Copy link'}</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <Text style={styles.empty}>Pick a username first. It becomes your campfire link.</Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

type CardProps = {
  name: string;
  avatarUrl: string | null | undefined;
  url: string;
  onLayout: (width: number, height: number) => void;
};

/** The story card. Fixed 280pt layout so the exported PNG is the same on every phone. */
const CampfireStoryCard = forwardRef<View, CardProps>(function CampfireStoryCard({ name, avatarUrl, url, onLayout }, ref) {
  return (
    <View
      ref={ref}
      collapsable={false}
      style={styles.card}
      onLayout={(e) => onLayout(e.nativeEvent.layout.width, e.nativeEvent.layout.height)}>
      <LinearGradient
        colors={['#2A1640', V2.cardSolid, V2.bg]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Text style={styles.cardBrand}>PHILOI</Text>
      <View style={styles.avatarRing}>
        <LinearGradient colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.avatarRingFill}>
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarEmpty]}>
              <Text style={styles.avatarLetter}>{name.slice(0, 1).toUpperCase()}</Text>
            </View>
          )}
        </LinearGradient>
      </View>
      <Text style={styles.cardName} numberOfLines={1}>
        {name} 🔥
      </Text>
      <Text style={styles.cardHook}>Come sit at my campfire.</Text>
      <View style={styles.urlPill}>
        <Text style={styles.urlText} numberOfLines={1}>
          {url}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(6,4,10,0.62)' },
  sheet: {
    backgroundColor: V2.cardSolid,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 14,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line },
  title: { fontFamily: Fonts.black, fontSize: 20, color: V2.ink },
  preview: { alignItems: 'center' },
  card: {
    width: 280,
    alignItems: 'center',
    paddingTop: 22,
    paddingBottom: 26,
    paddingHorizontal: 20,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,0.35)',
  },
  cardBrand: { fontFamily: Fonts.black, fontSize: 11, letterSpacing: 3, color: V2.ember2, marginBottom: 18 },
  avatarRing: { width: 104, height: 104, borderRadius: 52, overflow: 'hidden' },
  avatarRingFill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 96, height: 96, borderRadius: 48, borderWidth: 3, borderColor: V2.bg },
  avatarEmpty: { backgroundColor: '#241A3A', alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { fontFamily: Fonts.black, fontSize: 38, color: V2.ink },
  cardName: { fontFamily: Fonts.black, fontSize: 24, color: V2.ink, marginTop: 14 },
  cardHook: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.dim, marginTop: 4 },
  urlPill: {
    marginTop: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,122,47,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,122,47,0.4)',
  },
  urlText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ember2 },
  primary: { borderRadius: 16, overflow: 'hidden' },
  primaryFill: { paddingVertical: 15, alignItems: 'center' },
  primaryText: { fontFamily: Fonts.black, fontSize: 15, color: V2.ctaInk },
  pressed: { opacity: 0.85 },
  row: { flexDirection: 'row', gap: 8 },
  secondary: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: '#241A3A',
    borderWidth: 1,
    borderColor: V2.line,
  },
  secondaryText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  empty: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: V2.dim, paddingVertical: 16 },
});
