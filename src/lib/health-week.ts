import { importHealthWorkouts, pushWeekSteps, type HealthImportOutcome } from '@/lib/api/integrations';
import { deviceHealthSource, getDeviceStepsBetween, getDeviceWorkoutsBetween, type DeviceWorkout } from '@/lib/fitness-sync';

// THIS WEEK FROM THE PHONE (CORE-1 §E.23, mock 32 — and the "This week" block on the profile, mock 33).
//
// Read on screen open only. No background polling: Apple Health / Health Connect stay the source,
// and nothing here runs unless a screen that shows it is open.
//
// What leaves the phone, and only with its switch on:
//   · the WEEK'S STEP TOTAL, one number, when "Show weekly steps on my profile" is on (set_my_week_steps
//     refuses server-side while it's off);
//   · cardio / strength workouts of 10+ minutes as lock-ins, when "Turn workouts into lock-ins" is on.
// Per-day steps, heart rate, calories and everything else stay on the device.

/** Local Monday 00:00 of this week. */
export function localWeekStart(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7; // Mon = 0
  d.setDate(d.getDate() - dow);
  return d;
}

export type HealthWeek = {
  /** Mon..Sun; null for days that haven't happened yet. */
  stepsByDay: (number | null)[];
  steps: number;
  workouts: (DeviceWorkout & { outcome: HealthImportOutcome | null; checkInId: string | null })[];
  activeSeconds: number;
};

export async function readHealthWeek(opts: { importWorkouts: boolean; shareSteps: boolean }): Promise<HealthWeek> {
  const now = new Date();
  const monday = localWeekStart(now);
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = new Date(monday);
    start.setDate(monday.getDate() + i);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    return { start, end };
  });

  const stepsByDay = await Promise.all(
    days.map(({ start, end }) =>
      start > now ? Promise.resolve(null) : getDeviceStepsBetween(start, end < now ? end : now).catch(() => 0)
    )
  );
  const steps = stepsByDay.reduce<number>((n, s) => n + (s ?? 0), 0);

  const raw = await getDeviceWorkoutsBetween(monday, now).catch(() => [] as DeviceWorkout[]);
  const workouts = raw
    .filter((w) => w.durationSeconds > 0)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .map((w) => ({ ...w, outcome: null as HealthImportOutcome | null, checkInId: null as string | null }));

  const source = deviceHealthSource();
  if (opts.importWorkouts && source) {
    const importable = workouts.filter((w): w is typeof w & { kind: 'cardio' | 'strength' } => w.kind !== 'other');
    try {
      const results = await importHealthWorkouts(
        source,
        importable.map((w) => ({
          id: w.id,
          kind: w.kind,
          startedAt: w.startedAt,
          durationSeconds: w.durationSeconds,
          distanceM: w.distanceM,
          title: w.title,
        }))
      );
      for (const w of workouts) {
        const r = results.get(w.id);
        if (r) {
          w.outcome = r.outcome;
          w.checkInId = r.checkInId;
        }
      }
    } catch {
      // Best-effort: the screen still shows the week; the next open tries again.
    }
  }

  if (opts.shareSteps) await pushWeekSteps(monday, steps).catch(() => {});

  return { stepsByDay, steps, workouts, activeSeconds: workouts.reduce((n, w) => n + w.durationSeconds, 0) };
}
