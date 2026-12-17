import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/icon';
import { TextInput } from '@/components/ui/text-input';
import { V2 } from '@/components/v2/tokens';
import { fetchGifs, type GiphyGif } from '@/lib/giphy';

// THE GIF PICKER (spec 24 §8) — the shared chat tray's GIF option, for DMs and campfires alike.
// Trending until you type, then GIPHY search (pg-13, 24 at a time). Tapping a tile hands it to the
// caller, which sends it; the sheet stays open (with that tile spinning) until the send lands, and
// closes itself only on success. "Powered by GIPHY" is GIPHY's attribution requirement.

const SEARCH_DELAY_MS = 350;

type Load =
  | { phase: 'loading' }
  | { phase: 'ready'; gifs: GiphyGif[] }
  | { phase: 'failed' };

export function GifPickerSheet({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  /** Sends the GIF. Throw to keep the sheet open (the caller says why). */
  onPick: (gif: GiphyGif) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [query, setQuery] = useState('');
  // The query the list is showing, set after the typing pause.
  const [settled, setSettled] = useState('');
  const [load, setLoad] = useState<Load>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSettled(query.trim()), query.trim() ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!visible) return;
    const ctrl = new AbortController();
    fetchGifs(settled, ctrl.signal)
      .then((gifs) => {
        if (!ctrl.signal.aborted) setLoad({ phase: 'ready', gifs });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoad({ phase: 'failed' });
      });
    return () => ctrl.abort();
  }, [visible, settled, attempt]);

  function changeQuery(text: string) {
    setQuery(text);
    if (text.trim() !== settled) setLoad({ phase: 'loading' });
  }

  function retry() {
    setLoad({ phase: 'loading' });
    setAttempt((a) => a + 1);
  }

  function close() {
    if (sendingId) return;
    onClose();
  }

  async function pick(gif: GiphyGif) {
    if (sendingId) return;
    setSendingId(gif.id);
    try {
      await onPick(gif);
      setQuery('');
      onClose();
    } catch {
      // The caller already said why; the sheet stays so another tap can retry.
    } finally {
      setSendingId(null);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.scrim} onPress={close} accessibilityLabel="Close GIFs" />
      <View style={[styles.sheet, { height: Math.round(height * 0.72), paddingBottom: 10 + insets.bottom }]}>
        <View style={styles.grabber} />
        <View style={styles.headRow}>
          <Text style={styles.title}>GIFs</Text>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
            <Icon name="close" size={18} color={V2.dim} />
          </Pressable>
        </View>
        <View style={styles.searchRow}>
          <Icon name="search" size={16} color={V2.dim} />
          <TextInput
            style={styles.search}
            placeholder="Search GIPHY"
            value={query}
            onChangeText={changeQuery}
            autoCorrect={false}
            returnKeyType="search"
            maxLength={50}
            accessibilityLabel="Search GIFs"
          />
        </View>
        <Text style={styles.section}>{settled ? 'Results' : 'Trending'}</Text>

        {load.phase === 'loading' ? (
          <View style={styles.center}>
            <ActivityIndicator color={V2.ember} />
          </View>
        ) : load.phase === 'failed' ? (
          <View style={styles.center}>
            <Text style={styles.empty}>Couldn’t load GIFs.</Text>
            <Pressable onPress={retry} accessibilityRole="button" style={styles.retry}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : load.gifs.length === 0 ? (
          <View style={styles.center}>
            <Text style={styles.empty}>No GIFs for that. Try another word.</Text>
          </View>
        ) : (
          <FlatList
            data={load.gifs}
            keyExtractor={(g) => g.id}
            numColumns={2}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.grid}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable
                onPress={() => void pick(item)}
                disabled={sendingId !== null}
                accessibilityRole="button"
                accessibilityLabel={item.title ? `Send GIF: ${item.title}` : 'Send this GIF'}
                style={styles.tile}>
                <Image
                  source={{ uri: reduced ? item.previewStillUrl : item.previewUrl }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={100}
                  accessible={false}
                />
                {sendingId === item.id ? (
                  <View style={styles.tileBusy}>
                    <ActivityIndicator color={V2.ink} />
                  </View>
                ) : null}
              </Pressable>
            )}
          />
        )}

        <Text style={styles.attribution}>Powered by GIPHY</Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(5,3,12,0.55)' },
  sheet: {
    backgroundColor: V2.bg,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginBottom: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  title: { color: V2.ink, fontSize: 17, fontWeight: '800' },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
  },
  search: {
    flex: 1,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingVertical: 9,
    paddingHorizontal: 4,
    fontSize: 14,
    color: V2.ink,
  },
  section: {
    color: V2.dim,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 8,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  empty: { color: V2.dim, fontSize: 13 },
  retry: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: V2.line },
  retryText: { color: V2.ink, fontSize: 13, fontWeight: '700' },
  grid: { paddingBottom: 8, gap: 6 },
  gridRow: { gap: 6 },
  tile: {
    flex: 1,
    aspectRatio: 1.4,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#2d2342',
  },
  tileBusy: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attribution: {
    alignSelf: 'center',
    marginTop: 6,
    color: V2.dim,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
});
