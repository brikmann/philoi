import { Directory, File, Paths } from 'expo-file-system';

// TL-1 §2 / §4 / T7 · where a timelapse lives on the phone.
//
//   cache/timelapse/<sessionId>/f_<seq>.jpg   the stills, while filming and until the clip screen
//                                             is left (Length can re-encode until then)
//   cache/timelapse/<sessionId>/state.json    { intervalMs, times: { seq: capturedAtMs } } —
//                                             survives a relaunch mid-session (22_FIX §A2)
//   documents/timelapse-clips/<id>.mp4 + .json  kept clips (clean, no sticker) until the user
//                                             deletes them in Settings → Timelapse → Manage
//
// Nothing here is ever uploaded. Only a clip someone chooses to Post leaves the phone, through the
// Agora video pipeline (TL-1 T6/T7).

const FRAMES_ROOT = 'timelapse';
const CLIPS_ROOT = 'timelapse-clips';

function framesRoot(): Directory {
  return new Directory(Paths.cache, FRAMES_ROOT);
}

export function sessionDir(sessionId: string): Directory {
  const dir = new Directory(Paths.cache, FRAMES_ROOT, sessionId);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function frameFile(sessionId: string, seq: number): File {
  return new File(sessionDir(sessionId), `f_${String(seq).padStart(6, '0')}.jpg`);
}

/** Move a still the camera wrote (somewhere in cache) into the session folder as `seq`. */
export async function keepCapturedFrame(sessionId: string, seq: number, cameraUri: string): Promise<void> {
  const src = new File(cameraUri);
  await src.move(frameFile(sessionId, seq));
}

export function deleteFrame(sessionId: string, seq: number): void {
  try {
    const f = frameFile(sessionId, seq);
    if (f.exists) f.delete();
  } catch {
    // A frame that can't be deleted is a few KB of cache; never an error on a running lock-in.
  }
}

/** Sequence numbers on disk for a session, oldest first (relaunch recovery). */
export function listFrameSeqs(sessionId: string): number[] {
  const dir = new Directory(Paths.cache, FRAMES_ROOT, sessionId);
  if (!dir.exists) return [];
  const seqs: number[] = [];
  for (const entry of dir.list()) {
    const m = /^f_(\d+)\.jpg$/.exec(entry.name);
    if (m) seqs.push(Number(m[1]));
  }
  return seqs.sort((a, b) => a - b);
}

type CaptureFile = { intervalMs?: number; times?: Record<string, number> };

function readCaptureFile(sessionId: string): CaptureFile | null {
  try {
    const f = new File(Paths.cache, FRAMES_ROOT, sessionId, 'state.json');
    if (!f.exists) return null;
    return JSON.parse(f.textSync()) as CaptureFile;
  } catch {
    return null;
  }
}

export function readCaptureInterval(sessionId: string): number | null {
  const v = readCaptureFile(sessionId)?.intervalMs;
  return typeof v === 'number' && v > 0 ? v : null;
}

/**
 * Capture time (ms) of each of `seqs`, in order. A still with no recorded time (a session filmed
 * by a build before 22_FIX, or a lost write) gets one interpolated from its neighbours, or an even
 * 0.5 s spacing when none were recorded at all, so the clip plan always has a time per still.
 */
export function readCaptureTimes(sessionId: string, seqs: number[]): number[] {
  const rec = readCaptureFile(sessionId)?.times ?? {};
  const raw = seqs.map((s) => (typeof rec[String(s)] === 'number' ? rec[String(s)] : null));
  if (raw.every((t) => t == null)) return seqs.map((_, i) => i * 500);
  const out: number[] = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] != null) {
      out[i] = raw[i] as number;
      continue;
    }
    let lo = i - 1;
    while (lo >= 0 && raw[lo] == null) lo--;
    let hi = i + 1;
    while (hi < raw.length && raw[hi] == null) hi++;
    if (lo >= 0 && hi < raw.length) out[i] = (raw[lo] as number) + (((raw[hi] as number) - (raw[lo] as number)) * (i - lo)) / (hi - lo);
    else if (lo >= 0) out[i] = (raw[lo] as number) + (i - lo) * 500;
    else out[i] = (raw[hi] as number) - (hi - i) * 500;
  }
  return out;
}

/** The capture state a relaunch needs: the interval and every kept still's capture time. */
export function writeCaptureState(sessionId: string, intervalMs: number, kept: number[], times: number[]): void {
  try {
    const rec: Record<string, number> = {};
    kept.forEach((s, i) => {
      if (typeof times[i] === 'number') rec[String(s)] = Math.round(times[i]);
    });
    new File(sessionDir(sessionId), 'state.json').write(JSON.stringify({ intervalMs, times: rec }));
  } catch {
    // Worst case a relaunch restarts the schedule and plans by even spacing — still bounded.
  }
}

export function deleteSessionFrames(sessionId: string): void {
  try {
    const dir = new Directory(Paths.cache, FRAMES_ROOT, sessionId);
    if (dir.exists) dir.delete();
  } catch {
    // Cache; the OS reclaims it eventually.
  }
}

/** Session ids that still have a frames folder on disk. */
export function listFrameSessions(): string[] {
  const root = framesRoot();
  if (!root.exists) return [];
  return root
    .list()
    .filter((e): e is Directory => e instanceof Directory)
    .map((d) => d.name);
}

// ─────────────────────────────── kept clips ───────────────────────────────

export type ClipMeta = {
  id: string;
  /** "Studying · KP344" */
  label: string;
  /** Credited lock-in seconds the clip condenses. */
  sessionSeconds: number;
  lengthS: number;
  createdAt: string;
  checkInId: string | null;
};

export type KeptClip = ClipMeta & { uri: string; bytes: number };

function clipsDir(): Directory {
  const dir = new Directory(Paths.document, CLIPS_ROOT);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function clipFile(id: string): File {
  return new File(clipsDir(), `${id}.mp4`);
}

/** A scratch file for one export (e.g. the baked Save copy). Caller deletes it. */
export function scratchClipFile(tag: string): File {
  return new File(Paths.cache, `timelapse-${tag}-${Date.now()}.mp4`);
}

export function writeClipMeta(meta: ClipMeta): void {
  try {
    new File(clipsDir(), `${meta.id}.json`).write(JSON.stringify(meta));
  } catch {
    // The clip still lists (from the .mp4) with a generic label.
  }
}

export function listKeptClips(): KeptClip[] {
  const dir = clipsDir();
  const out: KeptClip[] = [];
  for (const entry of dir.list()) {
    if (!(entry instanceof File) || !entry.name.endsWith('.mp4')) continue;
    const id = entry.name.slice(0, -4);
    let meta: ClipMeta = { id, label: 'Lock-in', sessionSeconds: 0, lengthS: 10, createdAt: '', checkInId: null };
    try {
      const m = new File(dir, `${id}.json`);
      if (m.exists) meta = { ...meta, ...(JSON.parse(m.textSync()) as Partial<ClipMeta>), id };
    } catch {
      // Keep the defaults.
    }
    out.push({ ...meta, uri: entry.uri, bytes: entry.size ?? 0 });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deleteKeptClip(id: string): void {
  const dir = clipsDir();
  for (const name of [`${id}.mp4`, `${id}.json`]) {
    try {
      const f = new File(dir, name);
      if (f.exists) f.delete();
    } catch {
      // Already gone.
    }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
