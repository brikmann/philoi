import { router } from 'expo-router';

// SHARED CONTRACT for spec 26 §E / 27 §3: the one way into the composer with a lane preselected.
// Owner: Agent 2 (Posts), who may change what /compose does with these params but must keep this
// signature. Agent 3 (Circles/Rooms) calls it from the Circle "+ Post" button and room surfaces.
//
// /compose (app/compose.tsx) reads lane / laneId / laneName into its "Posting to" row and, on Share,
// writes through create_forest_post (forest) or create_campfire_post (campfire, room — a Room is a
// `groups` row). laneName is only the label until the person changes it; the server checks
// membership. No lane = the person's Log, with the audience dial.

export type ComposerLane =
  | { kind: 'forest'; id: string; name?: string }
  | { kind: 'campfire'; id: string; name?: string }
  | { kind: 'room'; id: string; name?: string };

export function openComposer(opts: { lane?: ComposerLane } = {}): void {
  const { lane } = opts;
  router.push(
    lane
      ? { pathname: '/compose', params: { lane: lane.kind, laneId: lane.id, ...(lane.name ? { laneName: lane.name } : {}) } }
      : '/compose',
  );
}
