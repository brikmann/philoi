import { ChatsHub } from '@/components/chat/chats-hub';
import { ChatListV2 } from '@/components/v2/chat/chat-list-v2';
import { UI_V2 } from '@/constants/feature-flags';

// CHAT (mock 331) — friends, forests and campfires in one conversation list. See
// components/chat/chats-hub.tsx. Under UI_V2 the v2 list (agent 10): pinned campfires, live-on-campus
// dots, All / Groups / Requests. See components/v2/chat/chat-list-v2.tsx.

export default function ChatScreen() {
  return UI_V2 ? <ChatListV2 /> : <ChatsHub />;
}
