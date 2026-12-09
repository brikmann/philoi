import { decode } from 'base64-arraybuffer';
import * as Crypto from 'expo-crypto';
import { readFileBytes } from '@/lib/file-bytes';

import { supabase } from '@/lib/supabase';

// S2 CLUBS — real student organizations (EVENTS_AND_CLUBS.md §2–§3, migration 0314).
//
// Not the interest-group "Circles" (forests, src/lib/api/discover.ts). A club is its own entity,
// operated by verified students acting in club mode from their own accounts (see 0314's header
// for why it isn't a separate login). Every write is an RPC; the client never touches the tables.

export type ClubLink = { label: string; url: string };

export type ClubStatus = 'pending' | 'verified' | 'revoked';

export type ClubCategory =
  | 'academic'
  | 'athletics'
  | 'arts'
  | 'culture'
  | 'faith'
  | 'greek'
  | 'professional'
  | 'service'
  | 'social'
  | 'other';

export const CLUB_CATEGORIES: { key: ClubCategory; label: string }[] = [
  { key: 'academic', label: 'Academic' },
  { key: 'athletics', label: 'Athletics' },
  { key: 'arts', label: 'Arts' },
  { key: 'culture', label: 'Culture' },
  { key: 'faith', label: 'Faith' },
  { key: 'greek', label: 'Greek life' },
  { key: 'professional', label: 'Professional' },
  { key: 'service', label: 'Service' },
  { key: 'social', label: 'Social' },
  { key: 'other', label: 'Other' },
];

/** One SU-roster club, from club_directory_search. `contact_hint` is the MASKED on-file email. */
export type ClubDirectoryRow = {
  id: string;
  name: string;
  category: string | null;
  contact_hint: string | null;
  claimed: boolean;
};

export type MyClub = {
  id: string;
  name: string;
  slug: string;
  category: ClubCategory | null;
  logo_url: string | null;
  bio: string | null;
  default_links: ClubLink[];
  status: ClubStatus;
  verified_at: string | null;
  role: 'owner' | 'admin';
  /** false = "request to add": not on the SU roster, so verification needs the Philoi team. */
  on_roster: boolean;
  /** Masked address Gate 2 emails (§4); null when not on the roster. */
  contact_hint: string | null;
  admin_count: number;
};

export type ClubInvite = {
  id: string;
  club_id: string;
  club_name: string;
  club_logo_url: string | null;
  club_status: ClubStatus;
  invited_by_name: string | null;
  created_at: string;
};

/** Max links a club may store (0314's check) and the label length it allows. */
export const CLUB_LINK_MAX = 6;
export const CLUB_LINK_LABEL_MAX = 24;

export async function searchClubDirectory(query: string): Promise<ClubDirectoryRow[]> {
  const { data, error } = await supabase.rpc('club_directory_search', { p_query: query.trim() || null });
  if (error) throw error;
  return data ?? [];
}

export async function createClub(input: {
  directoryId: string | null;
  name: string;
  category: ClubCategory | null;
  bio: string | null;
  logoUrl: string | null;
  links: ClubLink[];
}): Promise<string> {
  const { data, error } = await supabase.rpc('club_create', {
    p_directory_id: input.directoryId,
    p_name: input.name,
    p_category: input.category,
    p_bio: input.bio,
    p_logo_url: input.logoUrl,
    p_default_links: input.links,
  });
  if (error) throw error;
  return data;
}

export async function updateClub(
  clubId: string,
  patch: { name?: string; category?: ClubCategory | ''; bio?: string; logoUrl?: string; links?: ClubLink[] },
): Promise<void> {
  const { error } = await supabase.rpc('club_update', {
    p_club_id: clubId,
    p_name: patch.name ?? null,
    p_category: patch.category ?? null,
    p_bio: patch.bio ?? null,
    p_logo_url: patch.logoUrl ?? null,
    p_default_links: patch.links ?? null,
  });
  if (error) throw error;
}

export async function fetchMyClubs(): Promise<MyClub[]> {
  const { data, error } = await supabase.rpc('my_clubs');
  if (error) throw error;
  return (data ?? []).map((c) => ({ ...c, default_links: Array.isArray(c.default_links) ? c.default_links : [] }));
}

export async function inviteClubExec(clubId: string, email: string): Promise<void> {
  const { error } = await supabase.rpc('club_invite_exec', { p_club_id: clubId, p_email: email });
  if (error) throw error;
}

export async function fetchMyClubInvites(): Promise<ClubInvite[]> {
  const { data, error } = await supabase.rpc('my_club_invites');
  if (error) throw error;
  return data ?? [];
}

export async function acceptClubInvite(inviteId: string): Promise<string> {
  const { data, error } = await supabase.rpc('club_accept_invite', { p_invite_id: inviteId });
  if (error) throw error;
  return data;
}

/** Trim + drop empty rows; the server re-validates (https only, label 1–24). */
export function cleanClubLinks(links: ClubLink[]): ClubLink[] {
  return links
    .map((l) => ({ label: l.label.trim(), url: l.url.trim() }))
    .filter((l) => l.label || l.url)
    .map((l) => ({ ...l, url: l.url && !/^https?:\/\//i.test(l.url) ? `https://${l.url}` : l.url }));
}

const LOGO_BUCKET = 'club-logos';

/** Uploads a square logo under the caller's own folder (0314's bucket policy and club_logo_ok both
 * require it) and returns its public URL, ready for createClub/updateClub. */
export async function uploadClubLogo(userId: string, imageUri: string): Promise<string> {
  const path = `${userId}/${Crypto.randomUUID()}.jpg`;
  const { base64 } = await readFileBytes(imageUri);
  const { error } = await supabase.storage.from(LOGO_BUCKET).upload(path, decode(base64), { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return supabase.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl;
}
