import qrcode from 'qrcode-generator';
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

// A QR for philoi.app/{username} (ShareSpot 366). Encoded in JS by qrcode-generator (no native
// code, so it ships on any build) and drawn as ONE svg path — a row-run per dark stretch rather
// than a <Rect> per module, so a v3 code is ~30 path segments, not ~600 views.
export function CampfireQr({ value, size = 180, fg = '#0E0A1C', bg = '#FFFFFF' }: { value: string; size?: number; fg?: string; bg?: string }) {
  const { d, count } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    let path = '';
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) {
          c++;
          continue;
        }
        const start = c;
        while (c < n && qr.isDark(r, c)) c++;
        path += `M${start} ${r}h${c - start}v1h${start - c}z`;
      }
    }
    return { d: path, count: n };
  }, [value]);

  // 2-module quiet zone on every side — scanners need it, and the white card supplies the rest.
  const q = 2;
  const box = count + q * 2;
  return (
    <Svg width={size} height={size} viewBox={`${-q} ${-q} ${box} ${box}`} accessibilityLabel={`QR code for ${value}`}>
      <Rect x={-q} y={-q} width={box} height={box} fill={bg} />
      <Path d={d} fill={fg} />
    </Svg>
  );
}
