import { Redirect } from 'expo-router';

// v2 name for the leaderboards tab. Pushes and server-written routes still use /(tabs)/leaderboards;
// this only makes `/board` links resolve.
export default function BoardRedirect() {
  return <Redirect href="/leaderboards" />;
}
