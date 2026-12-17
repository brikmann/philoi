import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandCover, ErrorLine } from '@/components/discover/kit';
import { ForestSheet } from '@/components/forests/forest-bits';
import { Icon } from '@/components/ui/icon';
import { SpaceButton } from '@/components/ui/space-kit';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import {
  BRAND_COLORS,
  brandColorFor,
  fetchForestBranding,
  setForestBranding,
  uploadBrandImage,
  type BrandImageKind,
  type BrandingValue,
} from '@/lib/api/branding';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';

// THE OWNER'S BRANDING CONTROLS (spec 24 item 1, migration 0339): cover photo, logo and brand colour
// for a room or a circle, previewed exactly as the Search card draws them.
//
// Controlled: a pick uploads straight away (so Save never waits on a photo) and reports the new URL
// through onChange; the parent commits all three with one RPC — the room's "Save changes", or the
// circle sheet's Save below. An upload that is never saved is just an orphan in the caller's folder.

export const EMPTY_BRANDING: BrandingValue = { cover_url: null, logo_url: null, brand_color: null };

export function BrandingEditor({
  id,
  name,
  value,
  onChange,
}: {
  id: string;
  name: string;
  value: BrandingValue;
  onChange: (next: BrandingValue) => void;
}) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [busy, setBusy] = useState<BrandImageKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = brandColorFor(id, value.brand_color);

  async function pick(kind: BrandImageKind) {
    if (busy || !userId) return;
    setError(null);
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Philoi needs photo access to set a picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    setBusy(kind);
    try {
      const url = await uploadBrandImage(userId, asset.uri, kind);
      onChange({ ...value, [kind === 'cover' ? 'cover_url' : 'logo_url']: url });
    } catch (e) {
      setError(getErrorMessage(e, 'Could not upload that photo. Try again.'));
    } finally {
      setBusy(null);
    }
  }

  function clear(kind: BrandImageKind) {
    setError(null);
    onChange({ ...value, [kind === 'cover' ? 'cover_url' : 'logo_url']: null });
  }

  return (
    <View>
      <View style={styles.preview}>
        <BrandCover id={id} name={name} branding={value} />
        <Text style={styles.previewName} numberOfLines={1}>
          {name}
        </Text>
      </View>

      <ImageRow
        label="Cover photo"
        hint="Cropped to 3:1. Without one, your colour shows."
        set={!!value.cover_url}
        busy={busy === 'cover'}
        disabled={busy !== null}
        onPick={() => void pick('cover')}
        onClear={() => clear('cover')}
      />
      <ImageRow
        label="Logo"
        hint="Square. Without one, your initials show."
        set={!!value.logo_url}
        busy={busy === 'logo'}
        disabled={busy !== null}
        onPick={() => void pick('logo')}
        onClear={() => clear('logo')}
      />

      <Text style={styles.label}>Brand colour</Text>
      <View style={styles.swatches} accessibilityRole="radiogroup">
        {BRAND_COLORS.map((c) => {
          const on = c === selected;
          return (
            <Pressable
              key={c}
              onPress={() => onChange({ ...value, brand_color: c })}
              style={[styles.swatchRing, on && styles.swatchRingOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`Colour ${c}`}
              hitSlop={4}>
              <View style={[styles.swatch, { backgroundColor: c }]} />
            </Pressable>
          );
        })}
      </View>
      <ErrorLine message={error} />
    </View>
  );
}

function ImageRow({
  label,
  hint,
  set,
  busy,
  disabled,
  onPick,
  onClear,
}: {
  label: string;
  hint: string;
  set: boolean;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
  onClear: () => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowHint}>{hint}</Text>
      </View>
      {set && !busy ? (
        <Pressable onPress={onClear} disabled={disabled} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Remove ${label.toLowerCase()}`}>
          <Text style={styles.remove}>Remove</Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={onPick}
        disabled={disabled}
        style={({ pressed }) => [styles.choose, (pressed || disabled) && styles.dim]}
        accessibilityRole="button"
        accessibilityLabel={`${set ? 'Change' : 'Choose'} ${label.toLowerCase()}`}>
        {busy ? (
          <ActivityIndicator size="small" color={Colors.navEmber2} />
        ) : (
          <>
            <Icon name="photo" size={13} color={Colors.navEmber2} />
            <Text style={styles.chooseText}>{set ? 'Change' : 'Choose'}</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

/** A circle's branding, from the owner's ⋯ menu: loads the current values, saves all three at once. */
export function ForestBrandingSheet({
  forestId,
  name,
  visible,
  onClose,
}: {
  forestId: string;
  name: string;
  visible: boolean;
  onClose: () => void;
}) {
  const [value, setValue] = useState<BrandingValue | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    fetchForestBranding(forestId)
      .then((v) => live && setValue(v))
      .catch((e) => {
        if (!live) return;
        setValue(EMPTY_BRANDING);
        setError(getErrorMessage(e, 'Could not load the current look.'));
      });
    return () => {
      live = false;
    };
  }, [visible, forestId]);

  function close() {
    setValue(null);
    setError(null);
    onClose();
  }

  async function save() {
    if (!value || saving) return;
    setSaving(true);
    setError(null);
    try {
      await setForestBranding(forestId, value);
      close();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not save. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ForestSheet visible={visible} onClose={close} title="Cover, logo and colour">
      {value ? (
        <>
          <BrandingEditor id={forestId} name={name} value={value} onChange={setValue} />
          <ErrorLine message={error} />
          <SpaceButton label="Save" onPress={() => void save()} loading={saving} style={styles.save} />
        </>
      ) : (
        <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
      )}
    </ForestSheet>
  );
}

const styles = StyleSheet.create({
  preview: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    marginBottom: Spacing.twelve,
  },
  previewName: {
    paddingHorizontal: Spacing.twelve,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.twelve,
    fontFamily: Fonts.bodyBold,
    fontSize: 15,
    color: Colors.ink,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingVertical: Spacing.two,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: Colors.ink },
  rowHint: { marginTop: 2, fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },
  remove: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.spaceDim },
  choose: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minWidth: 92,
    height: 32,
    paddingHorizontal: Spacing.twelve,
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    borderColor: Colors.navEmber2,
  },
  chooseText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.navEmber2 },
  dim: { opacity: 0.6 },
  label: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: Colors.spaceFaint,
    marginTop: Spacing.twelve,
    marginBottom: Spacing.two,
  },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  swatchRing: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchRingOn: { borderColor: Colors.ink },
  swatch: { width: 26, height: 26, borderRadius: 13 },
  save: { marginTop: Spacing.three },
  loader: { marginVertical: Spacing.four },
});
