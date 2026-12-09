import { Redirect, useLocalSearchParams } from 'expo-router';

// The Board's old address. Server-written push routes (0205–0289) and installed builds still open
// /(tabs)/leaderboards; the screen itself is (tabs)/board.tsx, at philoi.app/board.
export default function LeaderboardsRedirect() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: '/board', params }} />;
}
