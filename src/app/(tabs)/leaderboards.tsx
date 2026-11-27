import { BoardV2 } from '@/components/v2/board/board-v2';

// THE BOARD. The route keeps its `leaderboards` name because pushes and server-written links
// deep-link /(tabs)/leaderboards (with ?scope= / ?board=, which BoardV2 reads).
//
// FIX-C (launch): the v2 Board ships to everyone, whatever UI_V2 says. The v1 Standings screen
// (BoardRow list, "Jumped to your spot · #1 of 1", rank ladder for private dials, row → Versus) is
// retired. Progression is lifetime XP only, so the board has no tier, division or season labels.
export default function LeaderboardTab() {
  return <BoardV2 />;
}
