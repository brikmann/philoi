import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActionSheetIOS, Linking, Platform } from 'react-native';

import { directionsUrl, type DirectionsApp } from '@/lib/campus-geo';
import { decodePolyline } from '@/lib/polyline';
import { supabase } from '@/lib/supabase';

// Opens walking directions (spec 23 §2). Android: Google Maps' universal link, one tap. iOS: if
// Google Maps is installed (comgooglemaps is in LSApplicationQueriesSchemes), ask once — "Google Maps
// · walking" or "Apple Maps · walking" — and remember the answer; otherwise Apple Maps directly.
//
// The destination is chosen by the caller (a venue centroid, or a friend's live point while they
// share it with you). Nothing here logs or tracks it.

const PREF_KEY = 'philoi.directions.app';

async function googleInstalled(): Promise<boolean> {
  try {
    return await Linking.canOpenURL('comgooglemaps://');
  } catch {
    return false;
  }
}

function askIos(): Promise<DirectionsApp | null> {
  return new Promise((resolve) => {
    ActionSheetIOS.showActionSheetWithOptions(
      { options: ['Google Maps · walking', 'Apple Maps · walking', 'Cancel'], cancelButtonIndex: 2, title: 'Directions' },
      (i) => resolve(i === 0 ? 'google' : i === 1 ? 'apple' : null)
    );
  });
}

export async function openDirections(dest: { lat: number; lng: number; label: string }): Promise<void> {
  let app: DirectionsApp | undefined;
  if (Platform.OS === 'ios' && (await googleInstalled())) {
    const saved = await AsyncStorage.getItem(PREF_KEY).catch(() => null);
    if (saved === 'google' || saved === 'apple') {
      app = saved;
    } else {
      const picked = await askIos();
      if (!picked) return;
      app = picked;
      AsyncStorage.setItem(PREF_KEY, picked).catch(() => {});
    }
  }
  const url = directionsUrl({ os: Platform.OS, lat: dest.lat, lng: dest.lng, label: dest.label, app });
  await Linking.openURL(url).catch(() => {});
}

// ── the in-app route preview (spec 24 item 5) ─────────────────────────────────────────────────
//
// supabase/functions/routes calls Google's Routes API (computeRoutes, WALK) with the server key and
// caches 60 s per ~20 m origin/destination cell. Any failure (not deployed, no key, rate limit,
// offline, no route) comes back as null and the screen draws its straight-line estimate instead.

export type LatLng = { lat: number; lng: number };
export type RouteStep = { instruction: string; maneuver: string | null; start: LatLng; end: LatLng };
export type WalkingRoute = {
  durationS: number;
  distanceM: number;
  points: LatLng[];
  steps: RouteStep[];
  /** true = the server answered from its 60 s cache (no Routes API call was billed). */
  cached: boolean;
};

export async function fetchWalkingRoute(origin: LatLng, destination: LatLng): Promise<WalkingRoute | null> {
  try {
    const { data, error } = await supabase.functions.invoke<{
      duration_s: number;
      distance_m: number;
      polyline: string;
      steps: RouteStep[];
      cached: boolean;
    }>('routes', { body: { origin, destination } });
    if (error || !data || typeof data.polyline !== 'string') return null;
    const points = decodePolyline(data.polyline);
    if (points.length < 2) return null;
    return {
      durationS: data.duration_s,
      distanceM: data.distance_m,
      points,
      steps: Array.isArray(data.steps) ? data.steps : [],
      cached: !!data.cached,
    };
  } catch {
    return null;
  }
}
