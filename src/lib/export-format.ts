// YOUR DATA, AS FILES (PHILOI_PLUS_SPEC §4: Export is free for everyone; PIPEDA access).
// Pure, no imports: scripts/check-export-format.mts runs this file under node.
//
// Two shapes of the same export:
//   JSON: everything, nested ({ profile, sessions, posts }), for keeping or moving elsewhere.
//   CSV:  one timeline row per session or post, for opening in a spreadsheet.

export type ExportSession = {
  id: string;
  created_at: string;
  category: string | null;
  activity: string | null;
  goal_type: string | null;
  goal_label: string | null;
  goal_detail: string | null;
  duration_seconds: number | null;
  distance_m: number | null;
  caption: string | null;
  status: string | null;
  source: string | null;
};

export type ExportPost = {
  id: string;
  created_at: string;
  body: string | null;
  photo_url: string | null;
};

export type ExportBundle = {
  exported_at: string;
  app: 'Philoi';
  profile: Record<string, unknown> | null;
  sessions: ExportSession[];
  posts: ExportPost[];
};

/** RFC 4180: quote when a field holds a comma, quote, CR or LF; double inner quotes. Neutralise a
 *  leading =,+,-,@ so a spreadsheet never runs a caption as a formula. */
export function csvField(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_COLUMNS = ['type', 'date', 'id', 'category', 'goal', 'minutes', 'distance_km', 'text', 'photo_url'] as const;

/** Sessions and posts as one CSV, oldest first. CRLF line ends (what spreadsheets expect). */
export function timelineCsv(bundle: Pick<ExportBundle, 'sessions' | 'posts'>): string {
  type Row = { date: string; cells: unknown[] };
  const rows: Row[] = [
    ...bundle.sessions.map((s) => ({
      date: s.created_at,
      cells: [
        'session',
        s.created_at,
        s.id,
        s.category ?? s.goal_type,
        s.goal_label ?? s.goal_detail,
        s.duration_seconds == null ? null : Math.round(s.duration_seconds / 60),
        s.distance_m == null ? null : Math.round(s.distance_m / 10) / 100,
        s.caption,
        null,
      ],
    })),
    ...bundle.posts.map((p) => ({
      date: p.created_at,
      cells: ['post', p.created_at, p.id, null, null, null, null, p.body, p.photo_url],
    })),
  ];
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return [CSV_COLUMNS.join(','), ...rows.map((r) => r.cells.map(csvField).join(','))].join('\r\n') + '\r\n';
}

/** "philoi-export-2026-12-09" — local date, safe in every file system. */
export function exportBaseName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `philoi-export-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
