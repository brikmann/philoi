import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ItemArt } from '@/components/economy/item-art';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import {
  ACHIEVEMENT_FILTERS,
  ACHIEVEMENT_SECTIONS,
  attachmentView,
} from '@/lib/agora-attachment';
import type { AgoraAttachmentView } from '@/lib/agora-attachment';
import { fetchAgoraAchievements, fetchAgoraLockIns } from '@/lib/api/agora';
import { formatDistanceKm, formatSessionDuration, formatRelativeTime } from '@/lib/format';
import { GOAL_TYPE_ICON, GOAL_TYPE_META } from '@/lib/goal-types';
import type { AgoraAchievement, AgoraLockIn, GoalType } from '@/types/database';

// Mock 162 panels 4 and 5 — the two "pull from what's already yours" sheets the composer attaches
// from. Both render their rows through `attachmentView`, the same function that draws the posted
// card, so what you pick in the sheet is literally what everyone else will see.

/** The shell both sheets share, so the square has one bottom-sheet language and not three. */
function PickerSheet({
  visible,
  title,
  hint,
  height,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  hint?: string;
  height: `${number}%`;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={styles.wrap}>
        <View style={[styles.sheet, { height }]}>
          <View style={styles.grabber} />
          <View style={styles.headRow}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <Ionicons name="close" size={19} color={Colors.textTertiary} />
            </Pressable>
          </View>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
          {children}
        </View>
      </View>
    </Modal>
  );
}

// ───────────────────────────── achievements ─────────────────────────────

export type AchievementChoice = {
  kind: AgoraAchievement['kind'];
  refId: string | null;
  key: string | null;
  /** Purely for the composer's "attached" chip — the post's own copy is frozen server-side. */
  label: string;
};

export function AgoraAchievementPicker({
  visible,
  onClose,
  onPick,
  initialFilter = 'all',
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (choice: AchievementChoice) => void;
  /** Which chip the sheet opens on — the composer's 🏋 Fitness PR opens it on 'fitness'. */
  initialFilter?: string;
}) {
  const [rows, setRows] = useState<AgoraAchievement[] | null>(null);
  const [filter, setFilter] = useState(initialFilter);
  const [openedOn, setOpenedOn] = useState<string | null>(null);

  // Re-seed the chip each time the sheet opens, from the button that opened it. Done during
  // render (the "adjust state on prop change" pattern), not in an effect.
  const openKey = visible ? initialFilter : null;
  if (openKey !== openedOn) {
    setOpenedOn(openKey);
    if (openKey !== null) setFilter(openKey);
  }

  useEffect(() => {
    if (!visible) return;
    let live = true;
    fetchAgoraAchievements()
      .then((r) => {
        if (live) setRows(r);
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, [visible]);

  // Grouped into the mock's four sections rather than shown as one flat list: "everything you've
  // ever earned" is a long scroll, and the headers are what make it navigable without search.
  const sections = useMemo(() => {
    const all = rows ?? [];
    return ACHIEVEMENT_SECTIONS.map((s) => ({
      ...s,
      items: all.filter((r) => r.section === s.key && (filter === 'all' || filter === s.key)),
    })).filter((s) => s.items.length > 0);
  }, [rows, filter]);

  return (
    <PickerSheet
      visible={visible}
      title="Share an achievement"
      hint="Anything you've earned or posted"
      height="86%"
      onClose={onClose}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipBar}
        contentContainerStyle={styles.chips}>
        {ACHIEVEMENT_FILTERS.map((f) => (
          <Pressable
            key={f.key}
            onPress={() => setFilter(f.key)}
            style={[styles.chip, filter === f.key && styles.chipOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === f.key }}>
            <Text
              style={[styles.chipText, filter === f.key && styles.chipTextOn]}
              numberOfLines={1}>
              {f.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {rows === null ? (
        <ActivityIndicator color={Colors.coral} style={styles.loader} />
      ) : sections.length === 0 ? (
        <Text style={styles.empty}>
          Nothing here yet. Lock in, keep a streak, or post a milestone — then come back and show it off.
        </Text>
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {sections.map((section) => (
            <View key={section.key}>
              <Text style={styles.sectionLabel}>{section.label}</Text>
              {section.items.map((row) => {
                const view = attachmentView(row.kind, row.facts);
                if (!view) return null;
                return (
                  <Pressable
                    key={`${row.kind}:${row.ref_id ?? row.item_key ?? section.key}`}
                    style={styles.row}
                    accessibilityRole="button"
                    onPress={() =>
                      onPick({
                        kind: row.kind,
                        refId: row.ref_id,
                        key: row.item_key,
                        label: view.title,
                      })
                    }>
                    <AchievementIcon view={view} />
                    <View style={styles.rowText}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {view.title}
                      </Text>
                      {view.subtitle ? (
                        <Text style={styles.rowSub} numberOfLines={1}>
                          {view.subtitle}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={Colors.textTertiary} />
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      )}
    </PickerSheet>
  );
}

/**
 * The 40px tile at the head of a row.
 *
 * A COLLECTIBLE DRAWS ITSELF. `view.art` is the catalog entry, so a relic, a flame or a card gets
 * the same 2.5D art the shop and the inventory render it with — which is the whole point of a
 * sheet whose job is picking something to show off. Everything else (a rank, a streak, a
 * milestone) has no drawing, and keeps the tinted glyph it has always had.
 *
 * The art sits on a NEUTRAL tile rather than on `view.tint`, because for a cosmetic that tint is
 * the item's own first gradient stop — the item would be drawn in its own colour, on its own
 * colour, and vanish.
 */
function AchievementIcon({ view }: { view: AgoraAttachmentView }) {
  if (view.art) {
    return (
      <View style={[styles.rowIcon, styles.rowIconArt]}>
        {/* `off`: this list scrolls and a row is 40px, well under FLOAT_MIN_SIZE anyway — stated
            rather than inferred so the sheet can never start floating a screenful of icons. */}
        <ItemArt item={view.art} size={30} motion="off" />
      </View>
    );
  }
  return (
    <View style={[styles.rowIcon, { backgroundColor: view.tint }]}>
      <Ionicons name={view.icon} size={19} color={Colors.ink} />
    </View>
  );
}

// ───────────────────────────── lock-ins ─────────────────────────────

export function AgoraLockInPicker({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (choice: AchievementChoice) => void;
}) {
  const [rows, setRows] = useState<AgoraLockIn[] | null>(null);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    fetchAgoraLockIns()
      .then((r) => {
        if (live) setRows(r);
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, [visible]);

  return (
    <PickerSheet
      visible={visible}
      title="Share a lock-in"
      hint="A session you've finished"
      height="76%"
      onClose={onClose}>
      {rows === null ? (
        <ActivityIndicator color={Colors.coral} style={styles.loader} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text style={styles.empty}>No finished sessions yet. Lock in once and it shows up here.</Text>
          }
          renderItem={({ item }) => {
            const goal = (item.goal_type ?? 'custom') as GoalType;
            const meta = GOAL_TYPE_META[goal] ?? GOAL_TYPE_META.custom;
            const bits = [
              item.duration_seconds ? formatSessionDuration(item.duration_seconds) : null,
              item.distance_m ? formatDistanceKm(item.distance_m) : null,
              formatRelativeTime(item.completed_at),
            ].filter(Boolean);
            return (
              <Pressable
                style={styles.row}
                accessibilityRole="button"
                onPress={() =>
                  onPick({
                    kind: 'lockin',
                    refId: item.id,
                    key: null,
                    label: item.goal_label?.trim() || meta.label,
                  })
                }>
                <View style={[styles.rowIcon, styles.rowIconMuted]}>
                  <Ionicons name={GOAL_TYPE_ICON[goal] ?? 'lock-closed-outline'} size={19} color={Colors.amber} />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {item.goal_label?.trim() || meta.label}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {bits.join(' · ')}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={Colors.textTertiary} />
              </Pressable>
            );
          }}
        />
      )}
    </PickerSheet>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(6,5,10,0.6)',
  },
  wrap: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Colors.cream,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: Colors.lineStrong,
    paddingBottom: Spacing.four,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 3,
    backgroundColor: Colors.trackAlt,
    alignSelf: 'center',
    marginTop: Spacing.two,
    marginBottom: 10,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.four,
  },
  title: {
    fontFamily: Fonts.bodyBold,
    fontSize: 15,
    color: Colors.ink,
  },
  hint: {
    fontFamily: Fonts.body,
    fontSize: 10.5,
    color: Colors.textTertiary,
    paddingHorizontal: Spacing.four,
    marginTop: 2,
  },
  // THE ROW SIZES TO ITS PILLS AND SCROLLS — same fix, and same reason, as the Agora feed's own
  // filter bar. A horizontal ScrollView carries flexGrow/flexShrink 1 of its own, so left alone it
  // lets the content container be measured at exactly the viewport width; five pills do not fit,
  // and the labels inside then re-measure against whatever width is left. That is what made a pill
  // change size when you tapped one — nothing about the selected style is any bigger than the
  // unselected one, the row was simply being re-squeezed on every re-render. flexGrow/flexShrink 0
  // here, flexShrink 0 on every pill and label, and a pill holds its size for good.
  chipBar: {
    flexGrow: 0,
    flexShrink: 0,
  },
  chips: {
    gap: 6,
    alignItems: 'center',
    flexGrow: 0,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.twelve,
  },
  chip: {
    borderRadius: Radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
    flexShrink: 0,
    backgroundColor: Colors.card,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
  },
  chipOn: {
    backgroundColor: Colors.amber,
    borderColor: Colors.amber,
  },
  chipText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    flexShrink: 0,
    color: Colors.muted,
  },
  chipTextOn: {
    color: Colors.onEmber,
  },
  loader: {
    marginTop: Spacing.five,
  },
  empty: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    lineHeight: 19,
    color: Colors.textTertiary,
    textAlign: 'center',
    paddingHorizontal: Spacing.five,
    marginTop: Spacing.five,
  },
  list: {
    paddingBottom: Spacing.five,
  },
  sectionLabel: {
    fontFamily: Fonts.bodyBold,
    fontSize: 9,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: Colors.textTertiary,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.twelve,
    paddingBottom: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingVertical: 10,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconMuted: {
    backgroundColor: Colors.card,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
  },
  // Neutral on purpose — see AchievementIcon. The item brings its own colour.
  rowIconArt: {
    backgroundColor: Colors.cardDark,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    overflow: 'hidden',
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12.5,
    color: Colors.ink,
  },
  rowSub: {
    fontFamily: Fonts.body,
    fontSize: 10.5,
    color: Colors.muted,
    marginTop: 2,
  },
});
