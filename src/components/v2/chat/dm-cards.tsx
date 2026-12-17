import { Pressable, StyleSheet, Text, View } from 'react-native';

import { resolveCosmetics } from '@/components/identity-v2/equipped';
import { CardThemeBackdrop } from '@/components/identity-v2/renderers';
import { Icon, type IconName } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import type { PublicLoadout } from '@/hooks/use-public-loadouts';
import { sharingMinutesLabel, type SharingMinutes } from '@/lib/api/live-location';

// DM CARDS (21_FIX_map_nav_v4 §C.2 / §D) — the attach-tray shares that travel as a TEXT body.
//
// Why text: prod has no chat attachment column for these (0284 is unapplied, and even 0284 has no
// cheer / poll / live-location / afterglow kind). A plain body is what dm_send (pre-0284) AND
// chat_send (0284) both store, what every installed build already renders, and what dm_send's push
// shows as its preview. So each body is a sentence that reads fine on its own in an old build or a
// notification, and this build recognises the exact shape and draws a card. The same trick as
// shared-location.tsx's venue share, minus its emoji prefix (no emoji in UI).
//
// Bodies (never coordinates, never anything the recipient can't already see):
//   Shared live location · 1 hr                     (15 min | 1 hr | 8 hr | until I turn it off)
//   Cheered you on
//   Shared a session · Deep work
//   Poll · Where tonight?\n1. Library\n2. Wilf's    (2–4 options)
//   Voted for Library · Where tonight?              (a vote; tallied against the poll above it)
//   Shared an Afterglow moment · Phil's\nhttps://philoi.app/agora/<post uuid>

const SEP = ' · ';

const LIVE_PREFIX = 'Shared live location';
const CHEER_BODY = 'Cheered you on';
const SESSION_PREFIX = 'Shared a session';
const POLL_PREFIX = 'Poll';
const VOTE_PREFIX = 'Voted for ';
const AFTERGLOW_PREFIX = 'Shared an Afterglow moment';
const POST_URL = 'https://philoi.app/agora/';

export const POLL_MAX_OPTIONS = 4;
export const POLL_MIN_OPTIONS = 2;
const POLL_TEXT_MAX = 80;

const LIVE_LABELS: Record<string, SharingMinutes> = {
  '15 min': 15,
  '1 hr': 60,
  '8 hr': 480,
  'until I turn it off': null,
};

export type DmCard =
  | { type: 'live'; minutes: SharingMinutes }
  | { type: 'cheer' }
  | { type: 'session'; label: string }
  | { type: 'poll'; question: string; options: string[] }
  | { type: 'vote'; option: string; question: string }
  | { type: 'afterglow'; postId: string; place: string | null };

function clean(s: string, max = POLL_TEXT_MAX): string {
  // One line, no separator sequences that would make the body ambiguous to parse back.
  return s.replace(/\s+/g, ' ').replaceAll(SEP, ' - ').trim().slice(0, max);
}

// ── encode ──

export function liveLocationBody(minutes: SharingMinutes): string {
  const label = minutes === null ? 'until I turn it off' : sharingMinutesLabel(minutes);
  return `${LIVE_PREFIX}${SEP}${label}`;
}

export function cheerBody(): string {
  return CHEER_BODY;
}

export function sessionBody(label: string): string {
  return `${SESSION_PREFIX}${SEP}${clean(label) || 'Lock-in'}`;
}

export function pollBody(question: string, options: string[]): string {
  const opts = options.map((o) => clean(o)).filter(Boolean).slice(0, POLL_MAX_OPTIONS);
  return [`${POLL_PREFIX}${SEP}${clean(question, 140)}`, ...opts.map((o, i) => `${i + 1}. ${o}`)].join('\n');
}

export function voteBody(option: string, question: string): string {
  return `${VOTE_PREFIX}${option}${SEP}${question}`;
}

export function afterglowBody(postId: string, place: string | null): string {
  const head = place?.trim() ? `${AFTERGLOW_PREFIX}${SEP}${clean(place, 60)}` : AFTERGLOW_PREFIX;
  return `${head}\n${POST_URL}${postId.toLowerCase()}`;
}

// ── parse ──

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const AFTERGLOW_RE = new RegExp(`^${AFTERGLOW_PREFIX}(?: · (.{1,60}))?\\n${POST_URL.replace(/[.]/g, '\\.')}(${UUID})$`);
const OPTION_RE = /^([1-4])\. (.{1,80})$/;

/** The card a DM body encodes, or null for an ordinary message. */
export function parseDmCard(body: string | null | undefined): DmCard | null {
  const text = (body ?? '').trim();
  if (!text) return null;

  if (text === CHEER_BODY) return { type: 'cheer' };

  if (text.startsWith(`${LIVE_PREFIX}${SEP}`)) {
    const label = text.slice(LIVE_PREFIX.length + SEP.length);
    return label in LIVE_LABELS ? { type: 'live', minutes: LIVE_LABELS[label] } : null;
  }

  if (text.startsWith(`${SESSION_PREFIX}${SEP}`) && !text.includes('\n')) {
    const label = text.slice(SESSION_PREFIX.length + SEP.length).trim();
    return label ? { type: 'session', label } : null;
  }

  if (text.startsWith(`${POLL_PREFIX}${SEP}`)) {
    const [head, ...rest] = text.split('\n');
    const question = head.slice(POLL_PREFIX.length + SEP.length).trim();
    const options: string[] = [];
    for (const [i, line] of rest.entries()) {
      const m = OPTION_RE.exec(line.trim());
      if (!m || Number(m[1]) !== i + 1) return null;
      options.push(m[2]);
    }
    if (!question || options.length < POLL_MIN_OPTIONS || options.length > POLL_MAX_OPTIONS) return null;
    return { type: 'poll', question, options };
  }

  if (text.startsWith(VOTE_PREFIX) && !text.includes('\n')) {
    const rest = text.slice(VOTE_PREFIX.length);
    const at = rest.indexOf(SEP);
    if (at <= 0) return null;
    return { type: 'vote', option: rest.slice(0, at), question: rest.slice(at + SEP.length) };
  }

  const ag = AFTERGLOW_RE.exec(text);
  if (ag) return { type: 'afterglow', place: ag[1] ?? null, postId: ag[2] };

  return null;
}

// ── poll tally ──

type TallyRow = { id: string; sender_id: string; body: string | null };
export type PollTally = { counts: number[]; mine: number | null; total: number };

/**
 * Every poll's votes, keyed by the poll message id. A vote counts toward the NEAREST earlier poll
 * with the same question and that option; a voter's latest vote wins (re-tapping changes it).
 * `rows` must be oldest-first, which is how fetchDmMessages returns them.
 */
export function tallyPolls(rows: TallyRow[], myId: string | null | undefined): Map<string, PollTally> {
  const polls: { id: string; question: string; options: string[]; votes: Map<string, number> }[] = [];
  for (const row of rows) {
    const card = parseDmCard(row.body);
    if (card?.type === 'poll') {
      polls.push({ id: row.id, question: card.question, options: card.options, votes: new Map() });
    } else if (card?.type === 'vote') {
      for (let i = polls.length - 1; i >= 0; i -= 1) {
        const p = polls[i];
        const at = p.question === card.question ? p.options.indexOf(card.option) : -1;
        if (at >= 0) {
          p.votes.set(row.sender_id, at);
          break;
        }
      }
    }
  }
  const out = new Map<string, PollTally>();
  for (const p of polls) {
    const counts = p.options.map(() => 0);
    p.votes.forEach((at) => (counts[at] += 1));
    out.set(p.id, { counts, mine: myId ? (p.votes.get(myId) ?? null) : null, total: p.votes.size });
  }
  return out;
}

/** "Live now" vs "Ended" for a live-location card. Null minutes = until they turn it off. */
export function liveShareActive(createdAt: string, minutes: SharingMinutes, now = Date.now()): boolean {
  if (minutes === null) return true;
  return new Date(createdAt).getTime() + minutes * 60_000 > now;
}

// ── render ──

/** The starter card is the plain surface everywhere (log-post-card's rule), so it draws nothing. */
const STARTER_CARD = 'card-base-hearth';

/**
 * Spec 24 #12 — a SHARE (a session or an Afterglow moment from the sender's Log) sits on the
 * sender's equipped card style, the same faint wash their post wears in the Log feed. Resolved only
 * from the loadout handed in: an unloaded sender wears nothing, never the viewer's card.
 */
function SenderCardWash({ loadout }: { loadout?: PublicLoadout }) {
  const card = loadout?.card;
  if (!card || card.id === STARTER_CARD) return null;
  return (
    <View pointerEvents="none" collapsable={false} style={[StyleSheet.absoluteFill, styles.wash]}>
      <CardThemeBackdrop theme={resolveCosmetics({ card }).cardTheme} radius={16} />
    </View>
  );
}

export function DmCardView({
  card,
  own,
  senderName,
  createdAt,
  tally,
  onVote,
  onOpenMap,
  onOpenPost,
  onLongPress,
  loadout,
}: {
  card: DmCard;
  own: boolean;
  senderName: string;
  createdAt: string;
  tally?: PollTally;
  onVote?: (option: string, question: string) => void;
  onOpenMap?: () => void;
  onOpenPost?: (postId: string) => void;
  onLongPress?: () => void;
  /** The SENDER's public loadout (usePublicLoadouts, batched by the thread). Shares wear its card. */
  loadout?: PublicLoadout;
}) {
  if (card.type === 'vote') {
    return (
      <Pressable onLongPress={onLongPress} style={styles.voteLine} accessibilityRole="text">
        <Icon name="check" size={12} color={V2.dim} />
        <Text style={styles.voteText} numberOfLines={1}>
          {own ? 'You' : senderName} voted {card.option}
        </Text>
      </Pressable>
    );
  }

  if (card.type === 'poll') {
    const total = tally?.total ?? 0;
    return (
      <Pressable onLongPress={onLongPress} style={[styles.card, own && styles.cardOwn, styles.pollCard]}>
        <View style={styles.headRow}>
          <Tile icon="chart" tint="#7ad0ff" />
          <View style={styles.text}>
            <Text style={styles.kicker}>Poll</Text>
            <Text style={styles.title}>{card.question}</Text>
          </View>
        </View>
        {card.options.map((opt, i) => {
          const n = tally?.counts[i] ?? 0;
          const share = total > 0 ? n / total : 0;
          const picked = tally?.mine === i;
          return (
            <Pressable
              key={`${i}-${opt}`}
              onPress={() => onVote?.(opt, card.question)}
              disabled={!onVote || picked}
              accessibilityRole="button"
              accessibilityLabel={`Vote ${opt}, ${n} vote${n === 1 ? '' : 's'}`}
              accessibilityState={{ selected: picked }}
              style={[styles.option, picked && styles.optionOn]}>
              <View style={[styles.optionFill, { width: `${Math.round(share * 100)}%` }]} pointerEvents="none" />
              <Text style={styles.optionText} numberOfLines={1}>
                {opt}
              </Text>
              <Text style={styles.optionCount}>{n}</Text>
            </Pressable>
          );
        })}
        <Text style={styles.sub}>{total === 0 ? 'Tap to vote' : `${total} vote${total === 1 ? '' : 's'}`}</Text>
      </Pressable>
    );
  }

  if (card.type === 'live') {
    const active = liveShareActive(createdAt, card.minutes);
    const label = card.minutes === null ? 'Until turned off' : sharingMinutesLabel(card.minutes);
    return (
      <Pressable
        onPress={active ? onOpenMap : undefined}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={`${own ? 'You shared' : `${senderName} shared`} live location, ${label}${active ? '' : ', ended'}`}
        style={[styles.card, own && styles.cardOwn]}>
        <View style={styles.headRow}>
          <View>
            <Tile icon="pin" tint="#35d07f" />
            {active ? <View style={styles.liveDot} /> : null}
          </View>
          <View style={styles.text}>
            <Text style={[styles.kicker, active && styles.kickerLive]}>{active ? 'Live location' : 'Live location ended'}</Text>
            <Text style={styles.title} numberOfLines={1}>
              {own ? 'You shared' : `${senderName} shared`} · {label}
            </Text>
            {active && !own ? <Text style={styles.sub}>See them on the map</Text> : null}
          </View>
        </View>
      </Pressable>
    );
  }

  if (card.type === 'cheer') {
    return (
      <Pressable onLongPress={onLongPress} style={[styles.card, own && styles.cardOwn]} accessibilityRole="text">
        <View style={styles.headRow}>
          <Tile icon="cheer" tint={V2.ember} />
          <View style={styles.text}>
            <Text style={styles.kicker}>Cheer</Text>
            <Text style={styles.title}>{own ? 'You cheered them on' : `${senderName} cheered you on`}</Text>
          </View>
        </View>
      </Pressable>
    );
  }

  if (card.type === 'session') {
    return (
      <Pressable onLongPress={onLongPress} style={[styles.card, own && styles.cardOwn]} accessibilityRole="text">
        <SenderCardWash loadout={loadout} />
        <View style={styles.headRow}>
          <Tile icon="session" tint={V2.legend} />
          <View style={styles.text}>
            <Text style={styles.kicker}>From the Log</Text>
            <Text style={styles.title} numberOfLines={2}>
              {card.label}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  }

  // afterglow
  return (
    <Pressable
      onPress={() => onOpenPost?.(card.postId)}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel="Open Afterglow moment"
      style={[styles.card, styles.afterglowCard, own && styles.cardOwn]}>
      <SenderCardWash loadout={loadout} />
      <View style={styles.headRow}>
        <Tile icon="moon" tint="#b98bff" />
        <View style={styles.text}>
          <Text style={[styles.kicker, styles.kickerAfterglow]}>Afterglow</Text>
          <Text style={styles.title} numberOfLines={1}>
            {card.place ?? 'A moment from tonight'}
          </Text>
          <Text style={styles.sub}>Tap to open</Text>
        </View>
      </View>
    </Pressable>
  );
}

function Tile({ icon, tint }: { icon: IconName; tint: string }) {
  return (
    <View style={[styles.tile, { backgroundColor: `${tint}26`, borderColor: `${tint}66` }]}>
      <Icon name={icon} size={18} color={tint} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 10,
    paddingRight: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
    minWidth: 200,
    maxWidth: 270,
    gap: 8,
  },
  cardOwn: { borderColor: 'rgba(255,122,47,0.45)' },
  wash: { opacity: 0.45, borderRadius: 16, overflow: 'hidden' },
  pollCard: { minWidth: 230 },
  afterglowCard: { backgroundColor: '#1d1036' },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tile: { width: 38, height: 38, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  liveDot: {
    position: 'absolute',
    right: -2,
    top: -2,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: '#35d07f',
    borderWidth: 2,
    borderColor: V2.cardSolid,
  },
  text: { flexShrink: 1 },
  kicker: { color: V2.dim, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  kickerLive: { color: '#35d07f' },
  kickerAfterglow: { color: '#d7b8ff' },
  title: { color: V2.ink, fontSize: 14.5, fontWeight: '700', marginTop: 1 },
  sub: { color: V2.dim, fontSize: 11.5, marginTop: 1 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: V2.line,
    overflow: 'hidden',
  },
  optionOn: { borderColor: V2.ember },
  optionFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,122,47,0.18)' },
  optionText: { flex: 1, color: V2.ink, fontSize: 13.5, fontWeight: '600' },
  optionCount: { color: V2.dim, fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  voteLine: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 2 },
  voteText: { color: V2.dim, fontSize: 12, fontStyle: 'italic' },
});
