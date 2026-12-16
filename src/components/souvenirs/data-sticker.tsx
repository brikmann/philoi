import { LinearGradient } from '@/components/ui/linear-gradient';
import { StyleSheet, Text, View } from 'react-native';

import { AFTERGLOW } from '@/components/log/afterglow-toggle';
import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import type { DataSticker } from '@/lib/souvenirs/stickers';

// Renders one data sticker (SOUVENIRS §4). Placeholder art for the bespoke sticker program: brand
// colours, bespoke icons, no emoji. Each style is one small block so the art program can replace
// them one at a time.

export function DataStickerView({ sticker }: { sticker: DataSticker }) {
  switch (sticker.style) {
    case 'night':
      return (
        <LinearGradient colors={['rgba(255,143,196,0.92)', 'rgba(185,139,255,0.92)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.night}>
          <Text style={styles.nightText}>{sticker.text}</Text>
        </LinearGradient>
      );
    case 'stamp':
      return (
        <View style={styles.stamp}>
          {sticker.icon ? <Icon name={sticker.icon} size={18} color="#FFB05A" /> : null}
          <Text style={styles.stampText}>{sticker.text.toUpperCase()}</Text>
        </View>
      );
    case 'tag':
      return (
        <View style={styles.tag}>
          {sticker.icon ? <Icon name={sticker.icon} size={14} color="#160826" /> : null}
          <Text style={styles.tagText}>{sticker.text}</Text>
        </View>
      );
    default:
      return (
        <View style={styles.pill}>
          {sticker.icon ? <Icon name={sticker.icon} size={15} color={AFTERGLOW.pink} /> : null}
          <Text style={styles.pillText}>{sticker.text}</Text>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  night: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  nightText: { fontFamily: Fonts.black, fontSize: 15, color: '#160826' },
  stamp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#FFB05A',
    backgroundColor: 'rgba(22,8,38,0.78)',
  },
  stampText: { fontFamily: Fonts.black, fontSize: 15, letterSpacing: 1, color: '#FFD27A' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 6, backgroundColor: '#F4F0FF' },
  tagText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#160826' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(14,10,28,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  pillText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: '#F4F0FF' },
});
