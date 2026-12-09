// On the web, philoi.app/<handle> is a profile (src/app/[handle].tsx). Expo Router matches a
// static route before the dynamic one, so a user whose handle equals a top-level route name would
// never be reachable at their own URL — /settings is always Settings. These names can't be claimed.
//
// Every hyphen-free top-level route (handles are [a-z0-9_], so `add-friend` can never collide),
// every (tabs) route, and a few names worth holding for later. Add to it when a new top-level
// route lands.
const RESERVED = new Set(
  (
    'about activity admin afterglow agora api app archive assets auth board campfires campus ' +
    'challenge challenges chat cindy club collection compose discover dm duel edit fitness forest ' +
    'forests forge friends goal group help home house interests inventory invite join leaderboards ' +
    'legal loadout lockin log login logout map me messages milestone new notifications paywall ' +
    'people philoi privacy profile report room search settings shop signin signup social souvenir ' +
    'static support terms tutorial u user users versus watch www'
  ).split(' '),
);

export function isReservedHandle(normalized: string): boolean {
  return RESERVED.has(normalized);
}

export const RESERVED_HANDLE_MESSAGE = "That name is reserved — try another.";
