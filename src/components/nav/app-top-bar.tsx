import { Image } from 'expo-image';
import { useFocusEffect, usePathname, useRouter } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useNavDrawer } from '@/components/nav/app-drawer';
import { NavGlyph, type NavGlyphName } from '@/components/ui/nav-glyph';
import { UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';
import { useDmUnread } from '@/hooks/use-dm-unread';
import { useNotifications } from '@/hooks/use-notifications';

// THE TOP-RIGHT GLOBALS (ShareSpot mock 344): brand left; Messages · Notifications · Menu right, on
// every tab — three, never more. Search is a bottom-bar tab now, so it left this row; ✉ Messages took
// its place and carries the 1:1 DM unread count the old bottom-bar Chat slot used to. Group chats live
// in Rooms (Home → Rooms), never behind this icon.

export function AppTopBar({
  title,
  right,
  showMessages = true,
}: {
  title?: string;
  right?: ReactNode;
  /** Off on the Chat tab: that list already holds every DM, and its own New-message button sits here. */
  showMessages?: boolean;
}) {
  const router = useRouter();
  const onMessages = usePathname() === '/messages' || !showMessages;
  const { open } = useNavDrawer();
  const { unread, refreshCount } = useNotifications();
  const dmUnread = useDmUnread();

  // The count refreshes on focus: tabs stay mounted (frozen) for the life of the app, so a mount-only
  // read would show this morning's number all day.
  useFocusEffect(
    useCallback(() => {
      refreshCount();
    }, [refreshCount])
  );

  return (
    <View style={styles.bar}>
      {title ? (
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
      ) : (
        <View style={styles.brand}>
          <NavGlyph name="flame" size={20} color={Colors.navEmber} />
          <Text style={styles.brandText}>philoi</Text>
        </View>
      )}
      <View style={styles.actions}>
        {right}
        {onMessages ? null : (
          <GlobalButton glyph="plane" label="Messages" badge={dmUnread} onPress={() => router.push('/messages')} />
        )}
        <GlobalButton glyph="bell" label="Notifications" badge={unread} onPress={() => router.push('/notifications')} />
        <GlobalButton glyph="menu" label="Menu" onPress={open} />
        {/* v2: You/profile left the bottom bar (Log · Map · + · Board · Chat) — it's this avatar now. */}
        {UI_V2 ? <ProfileAvatarButton /> : null}
      </View>
    </View>
  );
}

function ProfileAvatarButton() {
  const router = useRouter();
  const { profile } = useAuth();
  const initials = (profile?.display_name || profile?.handle || '?').slice(0, 2).toUpperCase();
  return (
    <Pressable
      onPress={() => router.navigate('/profile')}
      hitSlop={6}
      style={[styles.btn, styles.avatarBtn]}
      accessibilityRole="button"
      accessibilityLabel="Your profile">
      {profile?.avatar_url ? (
        <Image source={{ uri: profile.avatar_url }} style={styles.avatarImg} contentFit="cover" />
      ) : (
        <Text style={styles.avatarText}>{initials}</Text>
      )}
    </Pressable>
  );
}

function GlobalButton({
  glyph,
  label,
  badge = 0,
  onPress,
}: {
  glyph: NavGlyphName;
  label: string;
  badge?: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={styles.btn}
      accessibilityRole="button"
      accessibilityLabel={badge > 0 ? `${label}, ${badge} unread` : label}>
      <NavGlyph name={glyph} size={19} color={Colors.ink} />
      {badge > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  brandText: {
    fontFamily: Fonts.black,
    fontSize: 18,
    color: Colors.ink,
    letterSpacing: -0.3,
  },
  title: {
    flexShrink: 1,
    fontFamily: Fonts.bodyBold,
    fontSize: 20,
    color: Colors.ink,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  btn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtn: { overflow: 'hidden', borderColor: Colors.navEmber2 },
  avatarImg: { width: '100%', height: '100%' },
  avatarText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: Colors.ink },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: Colors.navEmber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontFamily: Fonts.black,
    fontSize: 9,
    color: '#1A1030',
  },
});
