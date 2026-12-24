import { router } from 'expo-router';

// SHARED CONTRACT for spec 26 §E / 27 §3: the one way into the composer with a lane preselected.
// Owner: Agent 2 (Posts), who may change what /compose does with these params but must keep this
// signature. Agent 3 (Circles/Rooms) calls it from the Circle "+ Post" button and room surfaces.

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
