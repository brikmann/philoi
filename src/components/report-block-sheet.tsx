import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

/** Mock H's red — the destructive row and the confirm's Remove. */
const REMOVE_RED = '#ff7a7a';

type ReportBlockSheetProps = {
  visible: boolean;
  onClose: () => void;
  onReport: () => void;
  onBlock: () => void;
  /** Profile menu (mock H) — "Share profile", the first row. Omit where there is nothing to share. */
  onShare?: () => void;
  /** Profile menu, friends only (spec 23 / mock H): the per-friend arrival-alert mute. */
  arrivalAlerts?: { muted: boolean; onToggle: () => void };
  /**
   * Only for an accepted friend (0337 remove_friend): "Remove {first} as a friend" in red. Tapping
   * it swaps the sheet for mock H's confirm IN THE SAME MODAL — closing one RN Modal and opening a
   * second in the same tick is how iOS drops the second one.
   */
  removeFriend?: {
    firstName: string;
    avatarUrl?: string | null;
    onConfirm: () => void;
  };
};

// The ⋯ sheet for someone else: report and block everywhere, plus the profile-only rows (punchlist 2
// §1 replaced the raw Alert with this; spec 24 #13 / mock H set the profile order):
//   Share profile · Mute arrival alerts · Remove {first} as a friend · Block · Report
// Every surface passes only the rows it has, so lists that only report/block keep a two-row sheet.
export function ReportBlockSheet({ visible, onClose, onReport, onBlock, onShare, arrivalAlerts, removeFriend }: ReportBlockSheetProps) {
  const [confirming, setConfirming] = useState(false);

  function close() {
    setConfirming(false);
    onClose();
  }

  function run(action: () => void) {
    close();
    action();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={[styles.backdrop, confirming && styles.backdropCentered]} onPress={close}>
        {confirming && removeFriend ? (
          <Pressable style={styles.confirm} onPress={() => {}} accessibilityViewIsModal>
            <View style={styles.confirmAvatar}>
              {removeFriend.avatarUrl ? (
                <Image source={{ uri: removeFriend.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : (
                <Text style={styles.confirmInitial}>{(removeFriend.firstName.charAt(0) || '?').toUpperCase()}</Text>
              )}
            </View>
            <Text style={styles.confirmTitle} accessibilityRole="header">
              Remove {removeFriend.firstName}?
            </Text>
            <Text style={styles.confirmBody}>
              You&rsquo;ll stop seeing each other on the map and stop sharing live location. Your DMs stay.{' '}
              {removeFriend.firstName} won&rsquo;t be notified.
            </Text>
            <Pressable
              style={[styles.confirmBtn, styles.confirmBtnRemove]}
              onPress={() => run(removeFriend.onConfirm)}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${removeFriend.firstName}`}>
              <Text style={styles.confirmBtnRemoveText}>Remove</Text>
            </Pressable>
            <Pressable style={styles.confirmBtn} onPress={close} accessibilityRole="button">
              <Text style={styles.confirmBtnText}>Cancel</Text>
            </Pressable>
          </Pressable>
        ) : (
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.grabber} />
            {onShare ? (
              <Pressable style={styles.row} onPress={() => run(onShare)} accessibilityRole="button">
                <Ionicons name="share-outline" size={19} color={Colors.ink} />
                <Text style={styles.rowLabel}>Share profile</Text>
              </Pressable>
            ) : null}
            {arrivalAlerts ? (
              <Pressable style={styles.row} onPress={() => run(arrivalAlerts.onToggle)} accessibilityRole="button">
                <Ionicons
                  name={arrivalAlerts.muted ? 'notifications-outline' : 'notifications-off-outline'}
                  size={19}
                  color={Colors.ink}
                />
                <Text style={styles.rowLabel}>{arrivalAlerts.muted ? 'Unmute arrival alerts' : 'Mute arrival alerts'}</Text>
              </Pressable>
            ) : null}
            {removeFriend ? (
              <Pressable style={styles.row} onPress={() => setConfirming(true)} accessibilityRole="button">
                <Ionicons name="person-remove-outline" size={19} color={REMOVE_RED} />
                <Text style={[styles.rowLabel, styles.rowLabelRemove]}>Remove {removeFriend.firstName} as a friend</Text>
              </Pressable>
            ) : null}
            <Pressable style={styles.row} onPress={() => run(onBlock)} accessibilityRole="button">
              <Ionicons name="ban-outline" size={19} color={Colors.ink} />
              <Text style={styles.rowLabel}>Block</Text>
            </Pressable>
            <Pressable style={[styles.row, styles.rowLast]} onPress={() => run(onReport)} accessibilityRole="button">
              <Ionicons name="flag-outline" size={19} color={Colors.muted} />
              <Text style={[styles.rowLabel, styles.rowLabelQuiet]}>Report</Text>
            </Pressable>
            <Pressable style={styles.cancelRow} onPress={close} accessibilityRole="button">
              <Text style={styles.cancelLabel}>Cancel</Text>
            </Pressable>
          </Pressable>
        )}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  backdropCentered: {
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
  },
  sheet: {
    backgroundColor: Colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.five,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.line,
    marginTop: Spacing.two,
    marginBottom: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
    borderBottomWidth: 1,
    borderBottomColor: Colors.line,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  rowLabel: {
    flexShrink: 1,
    fontFamily: Fonts.bodySemiBold,
    fontSize: 15,
    color: Colors.ink,
  },
  rowLabelRemove: {
    fontFamily: Fonts.bodyBold,
    color: REMOVE_RED,
  },
  rowLabelQuiet: {
    color: Colors.muted,
  },
  cancelRow: {
    marginTop: Spacing.three,
    paddingVertical: Spacing.three,
    alignItems: 'center',
    backgroundColor: Colors.cardDark,
    borderRadius: Radius.button,
  },
  cancelLabel: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 15,
    color: Colors.muted,
  },
  // Mock H's confirm: a centred card, avatar, title, what changes, then Remove over Cancel.
  confirm: {
    backgroundColor: Colors.card,
    borderRadius: 20,
    padding: Spacing.four,
    alignItems: 'center',
  },
  confirmAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: Colors.cardDark,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
  },
  confirmInitial: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.ink,
  },
  confirmTitle: {
    fontFamily: Fonts.black,
    fontSize: 15,
    color: Colors.ink,
    textAlign: 'center',
  },
  confirmBody: {
    marginTop: 6,
    marginBottom: Spacing.three,
    fontFamily: Fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: Colors.muted,
    textAlign: 'center',
  },
  confirmBtn: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: Spacing.three,
    borderRadius: Radius.button,
    backgroundColor: Colors.cardDark,
    marginTop: Spacing.two,
  },
  confirmBtnRemove: {
    backgroundColor: REMOVE_RED,
    marginTop: 0,
  },
  confirmBtnRemoveText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 15,
    color: '#2A0F05',
  },
  confirmBtnText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 15,
    color: Colors.ink,
  },
});
