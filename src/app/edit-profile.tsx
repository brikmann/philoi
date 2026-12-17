import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Screen } from '@/components/ui/screen';
import { SpaceButton, SpaceCard, SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { TextInput } from '@/components/ui/text-input';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { updateProfile, uploadAvatar } from '@/lib/api/profile';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';

/** Spec 24 #11. The DB allows 160 (profiles_bio_length); the product cap is 150. */
const BIO_MAX = 150;

export default function EditProfileScreen() {
  const router = useRouter();
  const { session, profile, refreshProfile } = useAuth();
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [university, setUniversity] = useState(profile?.university ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [avatarUri, setAvatarUri] = useState<string | null>(profile?.avatar_url ?? null);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePickAvatar() {
    setError(null);
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Philoi needs photo access to update your avatar.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (result.canceled || !result.assets[0] || !session) return;

    setUploadingAvatar(true);
    try {
      const url = await uploadAvatar(session.user.id, result.assets[0].uri);
      setAvatarUri(url);
      await refreshProfile();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not upload your photo — try again.'));
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleSave() {
    if (!session) return;
    setSaving(true);
    setError(null);
    try {
      await updateProfile(session.user.id, { handle, university, displayName, bio });
      await refreshProfile();
      router.back();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not save your profile.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    // The route is headerless (_layout), so the screen brings its own header and back: it had
    // none, and on iOS the only way out was saving (2026-12-16 sim run).
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Edit profile" />
      {/* Scrolls now that the bio made the form taller than a small phone with the keyboard up. */}
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">

      <Pressable
        onPress={handlePickAvatar}
        style={styles.avatarPicker}
        disabled={uploadingAvatar}
        accessibilityLabel="Change profile photo"
        accessibilityRole="button">
        {/* Gold ring — the avatar is identity, and gold is the identity colour. */}
        <View style={styles.avatarRing}>
          {avatarUri ? (
            <Image source={{ uri: avatarUri }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={styles.avatarInitial}>{profile?.display_name?.charAt(0).toUpperCase() ?? '?'}</Text>
            </View>
          )}
          <View style={styles.avatarBadge}>
            <UiGlyph name="edit" size={13} color="#2A0F05" />
          </View>
        </View>
        <Text style={styles.avatarLabel}>{uploadingAvatar ? 'Uploading…' : 'Change photo'}</Text>
      </Pressable>

      <SpaceCard style={styles.form}>
        <View style={styles.field}>
          <Text style={styles.label}>Name</Text>
          <TextInput autoCapitalize="words" placeholder="Your name" value={displayName} onChangeText={setDisplayName} maxLength={40} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Handle</Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="e.g. jordan23"
            value={handle}
            onChangeText={setHandle}
            maxLength={20}
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>School (optional)</Text>
          <TextInput
            autoCapitalize="words"
            placeholder="e.g. Wilfrid Laurier University"
            value={university}
            onChangeText={setUniversity}
            maxLength={80}
          />
        </View>
        {/* Spec 24 #11: plain text everywhere it shows (links never become tappable), emoji allowed.
            Counted in UTF-16 units like the input's maxLength, so the counter and the cap agree. */}
        <View style={styles.field}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>Bio</Text>
            <Text style={[styles.counter, bio.length >= BIO_MAX && styles.counterFull]}>
              {bio.length}/{BIO_MAX}
            </Text>
          </View>
          <TextInput
            placeholder="A line about you"
            value={bio}
            onChangeText={setBio}
            maxLength={BIO_MAX}
            multiline
            textAlignVertical="top"
            style={styles.bioInput}
            accessibilityLabel="Bio"
            accessibilityHint={`Up to ${BIO_MAX} characters`}
          />
        </View>

        {error && <Text style={styles.error}>{error}</Text>}
      </SpaceCard>

      <SpaceButton label="Save changes" onPress={handleSave} loading={saving} disabled={uploadingAvatar} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.four,
    paddingTop: Spacing.four,
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: Spacing.six,
  },
  avatarPicker: {
    alignItems: 'center',
    gap: Spacing.two,
  },
  avatarRing: {
    padding: 3,
    borderRadius: 50,
    borderWidth: 2,
    borderColor: Colors.gold,
  },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
  },
  avatarFallback: {
    backgroundColor: Colors.spacePanel2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    color: Colors.ink,
    fontFamily: Fonts.black,
    fontSize: 32,
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.navEmber,
    borderWidth: 2,
    borderColor: Colors.spaceBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    fontFamily: Fonts.bodyBold,
    color: Colors.navEmber2,
    fontSize: 13,
  },
  form: {
    gap: Spacing.three,
  },
  field: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  counter: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceFaint,
    fontVariant: ['tabular-nums'],
  },
  counterFull: {
    color: Colors.navEmber2,
  },
  bioInput: {
    minHeight: 84,
  },
  // SpaceSection's uppercase label, inline over its field.
  label: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: Colors.spaceFaint,
  },
  error: {
    fontFamily: Fonts.body,
    fontSize: 13,
    color: Colors.danger,
  },
});
