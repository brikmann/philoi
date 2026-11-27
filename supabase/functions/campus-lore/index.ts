// Campus lore — generate once per school with the Anthropic API, cache forever (direction §8,
// agent file 20, migration 0311).
//
// POST { school: string } → { lore: CampusLore, cached: boolean }
//
//   1. Cache first: campus_lore holds ONE canonical row per school_key. A hit returns it with no
//      model call — every student at a school sees the same lore.
//   2. Miss: a per-user cap (3 fresh generations a day, logged in campus_lore_generations) so a
//      client typing arbitrary school names cannot run up the bill. A cached school never counts.
//   3. Two model calls: a RESEARCH pass with web search, so founding year / colours / namesake are
//      grounded in real pages rather than recalled, then a FORMAT pass with a JSON schema. Kept
//      apart because search results carry citations, and structured output and citations don't mix.
//   4. Validate server-side (hex colours, a plausible year, length caps) before anything is cached.
//      A generation that fails validation is NOT cached; the client falls back to generic lore.
//   5. Insert with ON CONFLICT DO NOTHING and re-read, so two first-time students racing the same
//      school both get the single row that won.
//
// Student edits arrive as campus_lore_suggestions and are applied by a human (source='edited').
//
// Requires on the project (ANTHROPIC_API_KEY is already set for ai-coach):
//   supabase secrets set ANTHROPIC_API_KEY=...
// Deploy from a clean export — `functions deploy` ships the working tree, _shared included:
//   supabase functions deploy campus-lore

import Anthropic from 'npm:@anthropic-ai/sdk@0.71.0';
import { createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';

const MODEL = 'claude-opus-5-5';
const DAILY_GENERATIONS = 3;

type CampusLore = {
  school: string;
  mascot: string;
  colors: { primary: string; secondary: string };
  founded: number;
  location: string;
  namesake: string | null;
  heritage: string;
  knownFor: string[];
};

const LORE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['school', 'mascot', 'colors', 'founded', 'location', 'namesake', 'heritage', 'knownFor'],
  properties: {
    school: { type: 'string' },
    mascot: { type: 'string' },
    colors: {
      type: 'object',
      additionalProperties: false,
      required: ['primary', 'secondary'],
      properties: { primary: { type: 'string' }, secondary: { type: 'string' } },
    },
    founded: { type: 'integer' },
    location: { type: 'string' },
    namesake: { type: ['string', 'null'] },
    heritage: { type: 'string' },
    knownFor: { type: 'array', items: { type: 'string' } },
  },
};

const RESEARCH_SYSTEM = `You research a university for a student app's "campus lore" card. Use web search, preferring the university's official site and its athletics site, to find: the official full name; the athletics team or mascot name students actually use (e.g. "Golden Hawks", "Mustangs"); the two official brand colours as hex codes (from the brand or visual identity guide when one exists); the founding year; the city and province or state; who or what the school is named after, if anyone; one or two facts about its history; and four or five things the student body is genuinely known for (traditions, spirit, notable programs, beloved spots). Write plain notes. Say "unknown" for anything you could not confirm rather than guessing.`;

const FORMAT_SYSTEM = `Turn research notes about a university into the app's lore object.
- mascot: the singular, colloquial team or mascot name ("Golden Hawk", "Mustang"). "student" if unknown.
- colors.primary / colors.secondary: 6-digit hex like "#6a2fa0". The primary is the dominant brand colour. Use "#6a2fa0" and "#ffd166" if unknown.
- founded: the year as an integer, 0 if unknown.
- namesake: a short line ("Sir Wilfrid Laurier, Canada's 7th prime minister"), or null.
- heritage: one or two sentences, factual, from the notes only. No superlatives the notes don't support.
- knownFor: four or five short lines (under 110 characters each) in a warm student voice. Keep them kind and inclusive: no drinking-focused lines, nothing that mocks another school or a group of people.
Never invent a fact the notes don't contain.`;

function normalize(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function clean(raw: unknown, school: string): CampusLore | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const colors = (r.colors ?? {}) as Record<string, unknown>;
  const primary = str(colors.primary, 7);
  const secondary = str(colors.secondary, 7);
  const founded = typeof r.founded === 'number' && Number.isInteger(r.founded) ? r.founded : 0;
  const heritage = str(r.heritage, 600);
  const knownFor = Array.isArray(r.knownFor)
    ? r.knownFor.map((k) => str(k, 160)).filter((k) => k.length > 0).slice(0, 6)
    : [];
  if (!HEX.test(primary) || !HEX.test(secondary)) return null;
  if (founded !== 0 && (founded < 1000 || founded > new Date().getFullYear())) return null;
  if (heritage.length < 20) return null;
  return {
    school: str(r.school, 120) || school,
    mascot: str(r.mascot, 60) || 'student',
    colors: { primary: primary.toLowerCase(), secondary: secondary.toLowerCase() },
    founded,
    location: str(r.location, 120),
    namesake: typeof r.namesake === 'string' && r.namesake.trim() ? str(r.namesake, 160) : null,
    heritage,
    knownFor,
  };
}

function textOf(content: Array<{ type: string; text?: string }>): string {
  return content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

async function research(client: Anthropic, school: string): Promise<string | null> {
  let messages: unknown[] = [{ role: 'user', content: `University: ${school}` }];
  // Web search can end a turn with pause_turn on a long search; resend to let it finish.
  for (let i = 0; i < 4; i++) {
    // ⚠️ Cast: the pinned SDK (0.71.0) has no types for fallbacks / output_config / web_search_20260209.
    const res = (await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4096,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: RESEARCH_SYSTEM,
      tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 4 }],
      messages,
    } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming)) as unknown as {
      stop_reason: string;
      content: Array<{ type: string; text?: string }>;
    };
    if (res.stop_reason === 'refusal') return null;
    if (res.stop_reason === 'pause_turn') {
      messages = [...messages, { role: 'assistant', content: res.content }];
      continue;
    }
    const notes = textOf(res.content);
    return notes.length > 0 ? notes : null;
  }
  return null;
}

async function format(client: Anthropic, school: string, notes: string): Promise<CampusLore | null> {
  const res = (await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2048,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: LORE_SCHEMA } },
    system: FORMAT_SYSTEM,
    messages: [{ role: 'user', content: `University: ${school}\n\n<notes>\n${notes}\n</notes>` }],
  } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming)) as unknown as {
    stop_reason: string;
    content: Array<{ type: string; text?: string }>;
  };
  if (res.stop_reason !== 'end_turn') return null;
  try {
    return clean(JSON.parse(textOf(res.content)), school);
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing Authorization header.' }, 401);
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: 'Not authenticated.' }, 401);

    const body = await req.json().catch(() => ({}));
    const school = typeof body.school === 'string' ? body.school.trim().replace(/\s+/g, ' ') : '';
    if (school.length < 3 || school.length > 120) return json({ error: 'Pick a school first.' }, 400);
    const key = normalize(school);

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const { data: hit } = await admin.from('campus_lore').select('lore').eq('school_key', key).maybeSingle();
    if (hit?.lore) return json({ lore: hit.lore, cached: true });

    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { count } = await admin
      .from('campus_lore_generations')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('created_at', since);
    if ((count ?? 0) >= DAILY_GENERATIONS) return json({ error: 'lore_rate_limited' }, 429);

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) return json({ error: 'ANTHROPIC_API_KEY is not set on this project.' }, 500);
    const client = new Anthropic({ apiKey });

    const notes = await research(client, school);
    const lore = notes ? await format(client, school, notes) : null;
    await admin.from('campus_lore_generations').insert({ user_id: user.id, school_key: key, ok: lore !== null });
    if (!lore) return json({ lore: null, cached: false });

    await admin
      .from('campus_lore')
      .upsert({ school_key: key, school: lore.school, lore, source: 'generated', model: MODEL }, { onConflict: 'school_key', ignoreDuplicates: true });
    const { data: row } = await admin.from('campus_lore').select('lore').eq('school_key', key).maybeSingle();
    return json({ lore: row?.lore ?? lore, cached: false });
  } catch (e) {
    console.error('[campus-lore]', e);
    return json({ error: 'Lore is unavailable right now.' }, 500);
  }
});

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
