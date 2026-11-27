import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';

import { SearchBoard } from '@/components/discover/search-board';

// SEARCH = THE DISCOVERY BOARD (ShareSpot ss2, mock 345; was Phase 8.3's Discover). The route keeps its `social` filename because a
// campfire's "posts" button and installed builds deep-link /social?channel=campfire:<id>.
//
// The landing is the discovery board: People / Rooms / Clubs / Posts swipe rows
// (components/discover/search-board.tsx). Match-first, not an infinite scroll.
//
// The immersive full-screen square (mocks 317/326, components/agora/immersive-feed + feed-page) is
// retired (launch FIX-F). Its animated session/reward fills were the last place a post opened as
// anything but the post itself. "Open the square" and every ?channel= link now open the classic
// Agora list (/agora), where a tap on a post opens /agora/[id] with its comments.
//
// The conversation list that used to be this tab's second pane is the Chat tab now ((tabs)/chat.tsx).
// An old ?pane=chats link forwards there.

export default function DiscoverScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ channel?: string; pane?: string }>();

  useEffect(() => {
    if (params.pane === 'chats') {
      router.setParams({ pane: undefined });
      router.navigate('/chat' as never);
    }
  }, [params.pane, router]);

  // The tab stays mounted, so a channel link can arrive at any time: hand it to the Agora list.
  useEffect(() => {
    if (!params.channel) return;
    const channel = params.channel;
    router.setParams({ channel: undefined });
    router.push({ pathname: '/agora', params: { channel } });
  }, [params.channel, router]);

  return <SearchBoard onOpenFeed={() => router.push('/agora')} />;
}
