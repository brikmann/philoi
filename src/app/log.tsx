import { Redirect } from 'expo-router';

// v2 name for the home feed. The Log IS the (tabs) index; this only makes `/log` links resolve.
export default function LogRedirect() {
  return <Redirect href="/" />;
}
