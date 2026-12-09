import { Redirect, useLocalSearchParams } from 'expo-router';

// The lock-in hub's old address (installed builds, older links). The hub is (tabs)/lock-in.tsx, at
// philoi.app/lock-in; a running session is /lock-in/session.
export default function LockinRedirect() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: '/lock-in', params }} />;
}
