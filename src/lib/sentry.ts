import Constants from 'expo-constants';
import * as Sentry from '@sentry/react-native';

const { sentryDsn } = Constants.expoConfig?.extra ?? {};

// No-op when SENTRY_DSN isn't set (e.g. the "development" EAS profile, deliberately excluded
// — dev-client sessions already have Metro/red-box visibility, so crash reporting there would
// just be noise). Set SENTRY_DSN in .env / the eas.json build profile to enable.
//
// typeof, not truthiness: an unset SENTRY_DSN reaches the embedded iOS config as `{}`, not null,
// and `{}` is truthy. Sentry.init({ dsn: {} }) then hands the object to [NSURL URLWithString:] in
// RNSentry's native init and the app dies ~2 s after launch (every iOS simulator build cut from a
// tree without a local .env, 2026-12-18).
if (typeof sentryDsn === 'string' && sentryDsn.length > 0) {
  Sentry.init({
    dsn: sentryDsn,
    sendDefaultPii: false,
  });
} else if (__DEV__) {
  console.warn('[sentry] SENTRY_DSN is not set — crash reports will not be sent.');
}

export { Sentry };
