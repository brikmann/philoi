-- 0325 — Venue boundaries (PostGIS geofences) for auto check-in, a real venue seed, and the
-- presence read rule pinned to self + friends (V4 map/nav · spec 21 §B).
--
-- ─────────────────────────────── WHY ───────────────────────────────
--
-- Auto check-in ("You're at {place}") tests the device against a venue's boundary. 0308 gave every
-- place a centre + radius_m, hand-placed and in places 100–200 m off (the 0308 Turret pin sat across
-- the street from the Fred Nichols Centre it is inside). This migration:
--
--   1. enables PostGIS (schema `extensions`) and adds campus_places.geofence geography(Polygon,4326),
--      nullable. Null = no polygon, the centre + radius_m circle is the boundary (unchanged fallback);
--   2. seeds every polygon and pin from OpenStreetMap (Overpass API, fetched 2026-12-15, ODbL — the
--      raw responses are kept with the V4 work). Nothing is hand-placed. For a polygon row lat/lng is
--      the polygon's area centroid and radius_m the circle that encloses it, so set_presence's
--      radius snap and the client's polygon test agree. A venue OSM only has as a point (a shop or
--      bar node, a room) gets lat/lng from that node, a storefront-sized radius_m and no polygon;
--   3. adds get_place_geofences(), the one read the client's check-in loop needs (GeoJSON polygons);
--   4. pins the presence read rule: an individual's row is visible to self and friends only.
--
-- ── Existing rows ──
--
-- The 17 rows 0308 seeded keep their id, key, name, category and sort_order. Only lat, lng,
-- radius_m, geofence (and the new osm_ref) move. Ids are what presence / check_in_places /
-- place_promos / club_events reference, so nothing downstream changes. Bombshelter (UW, 'bomber')
-- has no OSM feature: it keeps its 0308 pin and radius and gets no polygon.
--
-- ── Off-campus venues are seeded once per campus ──
--
-- set_presence (0308) accepts only a place whose campus = the caller's verified campus, and
-- place_live_counts groups by place. Uptown food, gyms and nightlife are where BOTH schools go, so
-- each is seeded twice (same key, campus = each school). Each school's map shows its own copy and
-- its own thresholded count. No change to set_presence.
--
-- ── Overlapping boundaries are expected ──
--
-- The Terrace, The Turret and The Concourse are inside the Fred Nichols Centre; the Quad borders it.
-- The client should check in to the SMALLEST containing boundary (polygon area, else circle area).
--
-- ── Presence: who sees an individual ──
--
-- Read from prod 2026-12-15 before writing this: presence_read (0308) is already
--   own row OR (live, on a venue, not ghosted, is_friend_of(user_id), not blocked either way),
-- and every function that returns another user's presence individually (friends_on_map) carries
-- the same gate. place_live_counts / take_place_busy_snapshot / place_busy_* are aggregate and
-- thresholded; check_in_stamp_place is a trigger on the writer's own row. So there is no wider read
-- to close. Section 4 re-states the policy verbatim (idempotent) so this migration owns the
-- invariant, and the postconditions FAIL the migration if presence ever grows a second read path:
-- another policy, an anon grant, or a non-friend gate.
--
-- ── Old builds ──
--
-- Additive: one extension, two nullable columns, one new function, coordinate corrections and new
-- registry rows. Installed builds read campus_places through place_live_counts and see the new
-- venues as more pins; nothing they call changes shape.

-- ─────────────────────────── 0 · preconditions ───────────────────────────
do $guard$
begin
  if to_regclass('public.campus_places') is null or to_regclass('public.presence') is null then
    raise exception '0325 needs campus_places + presence (0308)';
  end if;
  if to_regprocedure('public.is_friend_of(uuid)') is null
     or to_regprocedure('public.is_blocked_either_way(uuid)') is null
     or to_regprocedure('public.my_verified_campus()') is null then
    raise exception '0325 needs is_friend_of(uuid), is_blocked_either_way(uuid), my_verified_campus()';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · PostGIS + the boundary column ───────────────────────────
create extension if not exists postgis with schema extensions;

alter table campus_places add column if not exists geofence extensions.geography(Polygon, 4326);
-- Provenance, e.g. 'way/43250600'. Lets a later refresh re-pull the same feature.
alter table campus_places add column if not exists osm_ref text
  check (osm_ref is null or osm_ref ~ '^(node|way|relation)/[0-9]+$');

comment on column campus_places.geofence is
  '0325 — venue boundary from OpenStreetMap. Null = use the lat/lng + radius_m circle.';

-- ─────────────────────────── 2 · the seed (OpenStreetMap) ───────────────────────────
-- Existing (campus, key) rows: geo only. New rows: everything.
insert into campus_places as cp (campus, key, name, category, lat, lng, radius_m, sort_order, osm_ref, geofence)
select v.campus, v.key, v.name, v.category, v.lat, v.lng, v.radius_m, v.sort_order, v.osm_ref,
       case when v.wkt is not null then extensions.st_geogfromtext(v.wkt) end
  from (values
  ('wilfrid laurier university', 'library', 'Library', 'study', 43.4728479, -80.5299164, 32, 10, 'way/43250600', 'SRID=4326;POLYGON((-80.5300146 43.4726369, -80.5302551 43.4729872, -80.5299143 43.4731104, -80.5298058 43.4729534, -80.5296738 43.4727602, -80.5300146 43.4726369))'),
  ('wilfrid laurier university', 'lazaridis', 'Lazaridis Hall', 'study', 43.4751097, -80.5295149, 58, 20, 'way/267589632', 'SRID=4326;POLYGON((-80.5291852 43.4755398, -80.5298189 43.4752987, -80.5301982 43.4751544, -80.5298476 43.4746692, -80.5295781 43.4747718, -80.5290746 43.4749635, -80.5290736 43.4749761, -80.5290264 43.4749555, -80.5289755 43.4749449, -80.5289290 43.4749442, -80.5288782 43.4749643, -80.5288353 43.4749929, -80.5288126 43.4750266, -80.5288086 43.4750681, -80.5288372 43.4751161, -80.5289069 43.4751546, -80.5289306 43.4751874, -80.5290678 43.4753773, -80.5291852 43.4755398))'),
  ('wilfrid laurier university', 'bricker', 'Bricker Academic', 'study', 43.4727296, -80.5265775, 48, 30, 'way/113042945', 'SRID=4326;POLYGON((-80.5269706 43.4726235, -80.5269197 43.4726353, -80.5269348 43.4726706, -80.5268989 43.4726781, -80.5267125 43.4726924, -80.5267038 43.4726956, -80.5266755 43.4727058, -80.5266813 43.4727134, -80.5265493 43.4727571, -80.5265389 43.4727462, -80.5265129 43.4727554, -80.5264775 43.4727680, -80.5264833 43.4727781, -80.5261736 43.4728886, -80.5261349 43.4729024, -80.5261233 43.4728856, -80.5261060 43.4728914, -80.5260909 43.4728965, -80.5260597 43.4728510, -80.5259891 43.4727478, -80.5260117 43.4727397, -80.5263629 43.4726143, -80.5263514 43.4725983, -80.5264220 43.4725748, -80.5264324 43.4725916, -80.5266025 43.4725328, -80.5266199 43.4725563, -80.5266616 43.4725429, -80.5266546 43.4725252, -80.5268456 43.4724639, -80.5268630 43.4725000, -80.5269151 43.4724900, -80.5269706 43.4726235))'),
  ('wilfrid laurier university', 'science', 'Science Building', 'study', 43.4733369, -80.5252749, 62, 40, 'way/113042392', 'SRID=4326;POLYGON((-80.5258365 43.4732588, -80.5258583 43.4733769, -80.5258905 43.4733803, -80.5259353 43.4733803, -80.5259778 43.4734011, -80.5259812 43.4734495, -80.5259445 43.4734770, -80.5259019 43.4734802, -80.5258767 43.4734678, -80.5258721 43.4734936, -80.5250970 43.4735889, -80.5250473 43.4736178, -80.5249807 43.4736566, -80.5248744 43.4736841, -80.5247997 43.4736841, -80.5247116 43.4736628, -80.5246529 43.4736279, -80.5246075 43.4735911, -80.5245728 43.4735543, -80.5245568 43.4735001, -80.5245514 43.4734613, -80.5245701 43.4734129, -80.5245915 43.4733781, -80.5246395 43.4733374, -80.5247131 43.4732965, -80.5247278 43.4733146, -80.5247970 43.4732910, -80.5248583 43.4732701, -80.5247947 43.4731771, -80.5254433 43.4729424, -80.5254233 43.4729157, -80.5255710 43.4728646, -80.5258365 43.4732588))'),
  ('wilfrid laurier university', 'ac', 'Athletic Complex', 'gym', 43.4752166, -80.5256754, 59, 50, 'way/113040012', 'SRID=4326;POLYGON((-80.5261755 43.4748899, -80.5263422 43.4751367, -80.5263198 43.4751447, -80.5263606 43.4752052, -80.5263255 43.4752177, -80.5263848 43.4753057, -80.5260917 43.4754096, -80.5261009 43.4754233, -80.5259584 43.4754737, -80.5259815 43.4755081, -80.5259057 43.4755349, -80.5258376 43.4755197, -80.5256802 43.4755737, -80.5256551 43.4756250, -80.5255705 43.4756552, -80.5255470 43.4756205, -80.5254093 43.4756697, -80.5252521 43.4754380, -80.5252014 43.4755525, -80.5251306 43.4754464, -80.5251643 43.4754546, -80.5252019 43.4753736, -80.5250073 43.4750826, -80.5250717 43.4750599, -80.5250596 43.4750419, -80.5255246 43.4748779, -80.5255390 43.4748995, -80.5256314 43.4748668, -80.5256115 43.4748372, -80.5257672 43.4747821, -80.5257915 43.4748183, -80.5258044 43.4748137, -80.5258512 43.4748830, -80.5257983 43.4749018, -80.5258649 43.4750004, -80.5261755 43.4748899))'),
  ('wilfrid laurier university', 'fnc', 'Fred Nichols Centre', 'social', 43.4734660, -80.5288471, 38, 60, 'way/43250661', 'SRID=4326;POLYGON((-80.5289544 43.4733055, -80.5291069 43.4732529, -80.5292657 43.4734799, -80.5291015 43.4735419, -80.5289497 43.4735998, -80.5288308 43.4736456, -80.5288509 43.4736805, -80.5288489 43.4736906, -80.5288350 43.4737004, -80.5288150 43.4737019, -80.5287986 43.4736939, -80.5287803 43.4736645, -80.5286776 43.4737024, -80.5286527 43.4736645, -80.5286050 43.4735898, -80.5285168 43.4736203, -80.5284732 43.4735550, -80.5284921 43.4735472, -80.5284165 43.4734325, -80.5284489 43.4734215, -80.5284106 43.4733582, -80.5285424 43.4733091, -80.5285507 43.4733224, -80.5285709 43.4733143, -80.5285514 43.4732828, -80.5285856 43.4732701, -80.5286026 43.4732890, -80.5287842 43.4732243, -80.5288166 43.4732726, -80.5289095 43.4732404, -80.5289544 43.4733055))'),
  ('wilfrid laurier university', 'quad', 'The Quad', 'social', 43.4740139, -80.5283948, 33, 70, 'way/290274346', 'SRID=4326;POLYGON((-80.5283512 43.4737758, -80.5280217 43.4738933, -80.5281242 43.4740330, -80.5281616 43.4740591, -80.5282128 43.4740832, -80.5282723 43.4740892, -80.5283249 43.4740852, -80.5283734 43.4740702, -80.5284080 43.4740440, -80.5284385 43.4740129, -80.5284537 43.4739777, -80.5284523 43.4739436, -80.5284440 43.4739114, -80.5284246 43.4738762, -80.5283512 43.4737758))'),
  ('wilfrid laurier university', 'terrace', 'The Terrace', 'food', 43.4733394, -80.5286282, 29, 80, 'way/290274347', 'SRID=4326;POLYGON((-80.5287182 43.4735366, -80.5289355 43.4734583, -80.5288151 43.4732925, -80.5285963 43.4733668, -80.5287182 43.4735366))'),
  ('wilfrid laurier university', 'turret', 'The Turret', 'night', 43.4735430, -80.5288146, 35, 90, 'node/5037259929', null),
  ('wilfrid laurier university', 'peters', 'Peters Building', 'study', 43.4736657, -80.5306955, 51, 35, 'way/113010274', 'SRID=4326;POLYGON((-80.5310433 43.4736899, -80.5310037 43.4736801, -80.5309803 43.4737297, -80.5308604 43.4737000, -80.5308359 43.4737519, -80.5307059 43.4737197, -80.5306857 43.4737626, -80.5305706 43.4737341, -80.5305456 43.4737872, -80.5305026 43.4737766, -80.5304837 43.4738166, -80.5304136 43.4737993, -80.5303644 43.4739038, -80.5302713 43.4739096, -80.5301935 43.4739366, -80.5301617 43.4738884, -80.5301967 43.4738763, -80.5301725 43.4738397, -80.5302205 43.4738230, -80.5302209 43.4738121, -80.5303621 43.4737664, -80.5302439 43.4735858, -80.5301824 43.4736089, -80.5301480 43.4735595, -80.5301710 43.4735094, -80.5302682 43.4735329, -80.5302903 43.4734848, -80.5303013 43.4734612, -80.5303622 43.4734761, -80.5303925 43.4734836, -80.5304614 43.4735012, -80.5304946 43.4734328, -80.5306230 43.4734656, -80.5306488 43.4734124, -80.5307633 43.4734416, -80.5307868 43.4733932, -80.5309906 43.4734452, -80.5309659 43.4734961, -80.5310790 43.4735250, -80.5310466 43.4735917, -80.5310854 43.4736016, -80.5310681 43.4736373, -80.5310433 43.4736899))'),
  ('wilfrid laurier university', 'concourse', 'The Concourse', 'social', 43.4737182, -80.5291889, 25, 65, 'node/5934471517', null),
  ('university of waterloo', 'dc', 'Davis Centre', 'study', 43.4725686, -80.5421075, 116, 10, 'relation/8765264', 'SRID=4326;POLYGON((-80.5416554 43.4722138, -80.5420401 43.4720739, -80.5420433 43.4720727, -80.5420941 43.4720543, -80.5421734 43.4720254, -80.5422389 43.4721203, -80.5422671 43.4721612, -80.5422732 43.4721701, -80.5423287 43.4722504, -80.5423507 43.4722823, -80.5423709 43.4723116, -80.5423744 43.4723165, -80.5423792 43.4723236, -80.5423857 43.4723329, -80.5423948 43.4723462, -80.5423982 43.4723511, -80.5424121 43.4723711, -80.5424259 43.4723912, -80.5424273 43.4723932, -80.5426763 43.4723047, -80.5427289 43.4722859, -80.5427378 43.4722989, -80.5427457 43.4723107, -80.5427218 43.4723191, -80.5424438 43.4724170, -80.5424540 43.4724319, -80.5424681 43.4724523, -80.5424800 43.4724696, -80.5424817 43.4724721, -80.5424954 43.4724918, -80.5425093 43.4725119, -80.5425232 43.4725321, -80.5425406 43.4725573, -80.5424892 43.4725760, -80.5424679 43.4725837, -80.5424196 43.4726013, -80.5424134 43.4726035, -80.5424074 43.4726057, -80.5424291 43.4726373, -80.5424356 43.4726467, -80.5424445 43.4726596, -80.5424522 43.4726706, -80.5424963 43.4727345, -80.5425312 43.4727220, -80.5425214 43.4727097, -80.5425463 43.4727048, -80.5427280 43.4726706, -80.5427599 43.4726648, -80.5427690 43.4726778, -80.5428020 43.4727248, -80.5428048 43.4727288, -80.5428085 43.4727340, -80.5428415 43.4727806, -80.5428512 43.4727943, -80.5428235 43.4728107, -80.5426754 43.4728946, -80.5426559 43.4729052, -80.5426482 43.4728940, -80.5426148 43.4729062, -80.5426401 43.4729428, -80.5426623 43.4729348, -80.5429444 43.4728322, -80.5430561 43.4727916, -80.5431654 43.4727518, -80.5431934 43.4727417, -80.5432750 43.4727120, -80.5433543 43.4726421, -80.5433766 43.4726952, -80.5434240 43.4727639, -80.5434356 43.4727806, -80.5432635 43.4728432, -80.5432054 43.4728643, -80.5431868 43.4728711, -80.5431691 43.4728776, -80.5430850 43.4729081, -80.5431014 43.4729319, -80.5429756 43.4729777, -80.5429592 43.4729539, -80.5429151 43.4729699, -80.5427958 43.4730133, -80.5427490 43.4730303, -80.5427299 43.4730372, -80.5427103 43.4730444, -80.5426691 43.4730594, -80.5426283 43.4730742, -80.5425985 43.4730850, -80.5425695 43.4730956, -80.5425413 43.4731058, -80.5425123 43.4731164, -80.5424836 43.4731268, -80.5424564 43.4731367, -80.5424265 43.4731476, -80.5423971 43.4731583, -80.5423694 43.4731683, -80.5423247 43.4731846, -80.5423105 43.4731898, -80.5422767 43.4732021, -80.5422423 43.4732146, -80.5422303 43.4732189, -80.5422102 43.4732262, -80.5421016 43.4732657, -80.5420723 43.4732764, -80.5420523 43.4732837, -80.5420420 43.4732874, -80.5420104 43.4732989, -80.5419824 43.4732584, -80.5419794 43.4732541, -80.5419705 43.4732412, -80.5419410 43.4731985, -80.5419775 43.4731853, -80.5420048 43.4731753, -80.5420327 43.4731652, -80.5420597 43.4731554, -80.5420879 43.4731451, -80.5421149 43.4731353, -80.5421730 43.4731142, -80.5421473 43.4730769, -80.5421106 43.4730903, -80.5421193 43.4731026, -80.5420945 43.4731074, -80.5419125 43.4731423, -80.5418797 43.4731485, -80.5418703 43.4731350, -80.5418373 43.4730878, -80.5418341 43.4730832, -80.5418308 43.4730785, -80.5417985 43.4730323, -80.5417885 43.4730179, -80.5418159 43.4730021, -80.5419630 43.4729177, -80.5419831 43.4729062, -80.5419918 43.4729186, -80.5420287 43.4729052, -80.5419845 43.4728413, -80.5419784 43.4728324, -80.5419685 43.4728181, -80.5419612 43.4728074, -80.5419397 43.4727764, -80.5419300 43.4727799, -80.5419176 43.4727844, -80.5418028 43.4728262, -80.5417644 43.4727706, -80.5417485 43.4727475, -80.5417206 43.4727071, -80.5416922 43.4726659, -80.5416594 43.4726184, -80.5416407 43.4725914, -80.5416374 43.4725866, -80.5416328 43.4725799, -80.5414353 43.4722938, -80.5415157 43.4722646, -80.5415646 43.4722468, -80.5415722 43.4722440, -80.5416255 43.4722247, -80.5414836 43.4720192, -80.5414620 43.4720270, -80.5414370 43.4720361, -80.5414270 43.4720397, -80.5413755 43.4720585, -80.5413010 43.4720855, -80.5412399 43.4719971, -80.5411847 43.4719171, -80.5411720 43.4718987, -80.5411592 43.4718802, -80.5411564 43.4718761, -80.5411521 43.4718698, -80.5411427 43.4718563, -80.5410506 43.4718898, -80.5410456 43.4718826, -80.5410399 43.4718742, -80.5411319 43.4718407, -80.5411261 43.4718323, -80.5411479 43.4718244, -80.5411685 43.4718169, -80.5411885 43.4718096, -80.5412098 43.4718019, -80.5412517 43.4717867, -80.5412622 43.4717829, -80.5412855 43.4717744, -80.5412948 43.4717710, -80.5413545 43.4717493, -80.5414075 43.4717300, -80.5414967 43.4716976, -80.5415412 43.4717620, -80.5415476 43.4717712, -80.5415571 43.4717850, -80.5416716 43.4719508, -80.5416380 43.4719630, -80.5415136 43.4720083, -80.5416554 43.4722138))'),
  ('university of waterloo', 'dp', 'Dana Porter Library', 'study', 43.4697282, -80.5422723, 36, 20, 'way/43250626', 'SRID=4326;POLYGON((-80.5424005 43.4694249, -80.5425447 43.4696377, -80.5426746 43.4698282, -80.5421302 43.4700237, -80.5420198 43.4698618, -80.5418551 43.4696201, -80.5421083 43.4695292, -80.5421511 43.4695139, -80.5424005 43.4694249))'),
  ('university of waterloo', 'e7', 'E7', 'study', 43.4729472, -80.5395504, 52, 30, 'way/382735686', 'SRID=4326;POLYGON((-80.5399243 43.4732496, -80.5395818 43.4733794, -80.5393405 43.4730439, -80.5393375 43.4730398, -80.5392611 43.4730648, -80.5391025 43.4731133, -80.5389971 43.4731545, -80.5389848 43.4731374, -80.5389730 43.4731210, -80.5390797 43.4730794, -80.5392366 43.4730301, -80.5393097 43.4730007, -80.5390568 43.4726494, -80.5393824 43.4725261, -80.5394858 43.4726699, -80.5395172 43.4726578, -80.5396262 43.4726167, -80.5396529 43.4726066, -80.5400361 43.4731329, -80.5399586 43.4731622, -80.5398823 43.4731912, -80.5399243 43.4732496))'),
  ('university of waterloo', 'pac', 'PAC', 'gym', 43.4723153, -80.5461095, 70, 40, 'way/43250596', 'SRID=4326;POLYGON((-80.5458906 43.4718470, -80.5460453 43.4718805, -80.5460695 43.4718860, -80.5460904 43.4718903, -80.5460979 43.4718917, -80.5461081 43.4718669, -80.5461566 43.4718774, -80.5464988 43.4719517, -80.5465448 43.4719617, -80.5465370 43.4719834, -80.5465699 43.4719905, -80.5466056 43.4719983, -80.5466317 43.4720039, -80.5466543 43.4720088, -80.5467455 43.4720286, -80.5467125 43.4721087, -80.5466991 43.4721412, -80.5466891 43.4721690, -80.5466479 43.4721600, -80.5466408 43.4721789, -80.5466563 43.4721826, -80.5465205 43.4725028, -80.5465071 43.4725001, -80.5465009 43.4725137, -80.5465413 43.4725237, -80.5465329 43.4725448, -80.5464941 43.4726390, -80.5463481 43.4726073, -80.5463170 43.4726009, -80.5462992 43.4726490, -80.5462286 43.4726349, -80.5460998 43.4729412, -80.5457352 43.4728621, -80.5458742 43.4725243, -80.5458352 43.4725159, -80.5458435 43.4724957, -80.5458177 43.4724902, -80.5457517 43.4724759, -80.5456460 43.4724529, -80.5456545 43.4724323, -80.5456765 43.4723789, -80.5456913 43.4723428, -80.5455715 43.4723168, -80.5457215 43.4719526, -80.5457706 43.4719632, -80.5458378 43.4719778, -80.5458439 43.4719631, -80.5458459 43.4719584, -80.5458622 43.4719186, -80.5458906 43.4718470))'),
  ('university of waterloo', 'cif', 'CIF', 'gym', 43.4754250, -80.5485388, 82, 50, 'way/43250639', 'SRID=4326;POLYGON((-80.5489139 43.4753457, -80.5489221 43.4753578, -80.5489901 43.4753762, -80.5490876 43.4753415, -80.5491030 43.4753643, -80.5492095 43.4753264, -80.5493324 43.4753492, -80.5492998 43.4754120, -80.5494140 43.4755810, -80.5493764 43.4756650, -80.5487698 43.4758809, -80.5485106 43.4758152, -80.5484961 43.4757938, -80.5484613 43.4758062, -80.5483564 43.4756509, -80.5483759 43.4756440, -80.5483602 43.4756207, -80.5482933 43.4755216, -80.5482790 43.4755047, -80.5482541 43.4754943, -80.5482276 43.4754919, -80.5481990 43.4754990, -80.5481624 43.4755120, -80.5481430 43.4754833, -80.5478776 43.4755777, -80.5478680 43.4755634, -80.5478584 43.4755492, -80.5477862 43.4755749, -80.5476939 43.4756077, -80.5475271 43.4753610, -80.5476670 43.4753112, -80.5476406 43.4752720, -80.5477472 43.4752340, -80.5477718 43.4752704, -80.5479592 43.4752037, -80.5478853 43.4750944, -80.5480199 43.4750465, -80.5480145 43.4750386, -80.5480302 43.4750330, -80.5480483 43.4750266, -80.5481012 43.4750077, -80.5481366 43.4750633, -80.5484385 43.4749570, -80.5485057 43.4750574, -80.5485242 43.4750509, -80.5486067 43.4751730, -80.5485873 43.4751799, -80.5486263 43.4752373, -80.5486779 43.4752188, -80.5486879 43.4752335, -80.5486973 43.4752475, -80.5490635 43.4751172, -80.5491720 43.4750786, -80.5491841 43.4750965, -80.5492026 43.4751239, -80.5491481 43.4751433, -80.5492166 43.4752447, -80.5491417 43.4752713, -80.5491380 43.4752660, -80.5489139 43.4753457))'),
  ('university of waterloo', 'slc', 'Student Life Centre', 'social', 43.4719206, -80.5453534, 101, 60, 'way/43250627', 'SRID=4326;POLYGON((-80.5450630 43.4712244, -80.5452938 43.4712746, -80.5452845 43.4712959, -80.5453164 43.4713021, -80.5453377 43.4713077, -80.5453434 43.4712922, -80.5453980 43.4713055, -80.5454245 43.4713118, -80.5454192 43.4713248, -80.5455136 43.4713460, -80.5455197 43.4713306, -80.5455998 43.4713497, -80.5456021 43.4713439, -80.5457140 43.4713634, -80.5456996 43.4713966, -80.5456877 43.4714243, -80.5456792 43.4714439, -80.5457604 43.4714638, -80.5457259 43.4715417, -80.5457091 43.4715383, -80.5457004 43.4715589, -80.5457178 43.4715630, -80.5457016 43.4716022, -80.5456672 43.4716867, -80.5456555 43.4716845, -80.5456466 43.4717047, -80.5457220 43.4717204, -80.5456658 43.4718573, -80.5455470 43.4718300, -80.5455258 43.4718832, -80.5454934 43.4718759, -80.5454913 43.4718808, -80.5454898 43.4718845, -80.5454870 43.4718899, -80.5454828 43.4719001, -80.5454788 43.4719080, -80.5454979 43.4719130, -80.5454653 43.4720373, -80.5454060 43.4720313, -80.5453248 43.4721252, -80.5453846 43.4722085, -80.5454567 43.4722919, -80.5454962 43.4723005, -80.5455715 43.4723168, -80.5456913 43.4723428, -80.5456765 43.4723789, -80.5456545 43.4724323, -80.5456460 43.4724529, -80.5457517 43.4724759, -80.5456091 43.4727931, -80.5455546 43.4728120, -80.5454747 43.4727004, -80.5454076 43.4726020, -80.5451811 43.4723389, -80.5450282 43.4721252, -80.5443962 43.4723554, -80.5443838 43.4723373, -80.5444494 43.4723127, -80.5444417 43.4723015, -80.5444401 43.4722990, -80.5450027 43.4720910, -80.5449860 43.4720671, -80.5450049 43.4720591, -80.5448062 43.4717789, -80.5448501 43.4717620, -80.5448880 43.4717488, -80.5448481 43.4716949, -80.5448722 43.4716855, -80.5448778 43.4716694, -80.5448934 43.4716724, -80.5449343 43.4715669, -80.5449831 43.4715766, -80.5449970 43.4715432, -80.5449318 43.4715289, -80.5449526 43.4714746, -80.5449708 43.4714780, -80.5449785 43.4714585, -80.5449604 43.4714551, -80.5449815 43.4714008, -80.5449924 43.4714030, -80.5449968 43.4713924, -80.5449753 43.4713879, -80.5449834 43.4713675, -80.5449867 43.4713594, -80.5450083 43.4713641, -80.5450270 43.4713166, -80.5450630 43.4712244))'),
  ('university of waterloo', 'rev', 'REV Dining', 'food', 43.4703152, -80.5542311, 40, 70, 'way/43250590', 'SRID=4326;POLYGON((-80.5540026 43.4700716, -80.5540629 43.4701219, -80.5540973 43.4701002, -80.5541563 43.4701494, -80.5541864 43.4701303, -80.5542013 43.4701427, -80.5542445 43.4701154, -80.5543323 43.4701886, -80.5543656 43.4701676, -80.5543790 43.4701788, -80.5543578 43.4701922, -80.5544311 43.4702533, -80.5544758 43.4702250, -80.5545347 43.4702742, -80.5545531 43.4702625, -80.5546105 43.4703104, -80.5546418 43.4702906, -80.5547211 43.4703568, -80.5543756 43.4705749, -80.5542394 43.4704613, -80.5541825 43.4704972, -80.5541382 43.4704602, -80.5539984 43.4703436, -80.5538909 43.4704115, -80.5537912 43.4703283, -80.5539052 43.4702564, -80.5538595 43.4702183, -80.5538304 43.4702367, -80.5537965 43.4702360, -80.5537732 43.4702177, -80.5537781 43.4701934, -80.5538138 43.4701655, -80.5538266 43.4701651, -80.5538592 43.4701648, -80.5538905 43.4701425, -80.5539175 43.4701254, -80.5540026 43.4700716))'),
  ('university of waterloo', 'mc', 'MC', 'study', 43.4720600, -80.5438793, 54, 15, 'way/43250630', 'SRID=4326;POLYGON((-80.5439316 43.4716172, -80.5439744 43.4716791, -80.5440010 43.4717177, -80.5440227 43.4717492, -80.5440496 43.4717394, -80.5440521 43.4717385, -80.5440529 43.4717382, -80.5440945 43.4717231, -80.5441056 43.4717391, -80.5441108 43.4717372, -80.5440996 43.4717210, -80.5441591 43.4716993, -80.5441653 43.4717083, -80.5441816 43.4717320, -80.5441550 43.4717417, -80.5441571 43.4717447, -80.5441646 43.4717420, -80.5442025 43.4717969, -80.5441661 43.4718102, -80.5441631 43.4718059, -80.5441586 43.4718076, -80.5441612 43.4718114, -80.5441460 43.4718169, -80.5443874 43.4721665, -80.5443972 43.4721630, -80.5444194 43.4721952, -80.5443949 43.4722041, -80.5443973 43.4722076, -80.5444100 43.4722030, -80.5444407 43.4722476, -80.5444117 43.4722581, -80.5444301 43.4722848, -80.5444401 43.4722990, -80.5444417 43.4723015, -80.5444494 43.4723127, -80.5443838 43.4723373, -80.5438463 43.4725320, -80.5438101 43.4724796, -80.5437823 43.4724897, -80.5437700 43.4724719, -80.5437584 43.4724761, -80.5437447 43.4724811, -80.5437576 43.4724998, -80.5436942 43.4725228, -80.5436715 43.4724901, -80.5436999 43.4724798, -80.5436973 43.4724759, -80.5436812 43.4724818, -80.5436440 43.4724279, -80.5436804 43.4724147, -80.5436839 43.4724197, -80.5436887 43.4724179, -80.5436854 43.4724131, -80.5437127 43.4724032, -80.5434694 43.4720508, -80.5434622 43.4720404, -80.5434536 43.4720435, -80.5434313 43.4720112, -80.5434586 43.4720013, -80.5434557 43.4719972, -80.5434417 43.4720023, -80.5434112 43.4719582, -80.5434230 43.4719539, -80.5434645 43.4719388, -80.5434417 43.4719058, -80.5433807 43.4718175, -80.5434202 43.4718032, -80.5434087 43.4717865, -80.5436125 43.4717123, -80.5438796 43.4716152, -80.5438911 43.4716319, -80.5439316 43.4716172))'),
  ('wilfrid laurier university', 'seven_shores', 'Seven Shores', 'food', 43.4660469, -80.5211995, 25, 200, 'node/5935820274', null),
  ('university of waterloo', 'seven_shores', 'Seven Shores', 'food', 43.4660469, -80.5211995, 25, 200, 'node/5935820274', null),
  ('wilfrid laurier university', 'kinton_ramen', 'Kinton Ramen', 'food', 43.4658958, -80.5227621, 25, 210, 'node/9608101479', null),
  ('university of waterloo', 'kinton_ramen', 'Kinton Ramen', 'food', 43.4658958, -80.5227621, 25, 210, 'node/9608101479', null),
  ('wilfrid laurier university', 'lion_brewery', 'Lion Brewery Restaurant', 'food', 43.4668862, -80.5232098, 30, 220, 'node/1626379712', null),
  ('university of waterloo', 'lion_brewery', 'Lion Brewery Restaurant', 'food', 43.4668862, -80.5232098, 30, 220, 'node/1626379712', null),
  ('wilfrid laurier university', 'pur_simple', 'Pür & Simple', 'food', 43.4653115, -80.5221843, 25, 230, 'node/1583468586', null),
  ('university of waterloo', 'pur_simple', 'Pür & Simple', 'food', 43.4653115, -80.5221843, 25, 230, 'node/1583468586', null),
  ('wilfrid laurier university', 'poppys_bagel', 'Poppy''s Bagel', 'food', 43.4662909, -80.5228796, 25, 240, 'node/10955169579', null),
  ('university of waterloo', 'poppys_bagel', 'Poppy''s Bagel', 'food', 43.4662909, -80.5228796, 25, 240, 'node/10955169579', null),
  ('wilfrid laurier university', 'goodlife_weber', 'GoodLife Fitness (Weber N)', 'gym', 43.4801374, -80.5199183, 54, 300, 'way/69013076', 'SRID=4326;POLYGON((-80.5201429 43.4797124, -80.5194298 43.4799788, -80.5195975 43.4802151, -80.5194262 43.4802791, -80.5196366 43.4805756, -80.5202034 43.4803638, -80.5205210 43.4802452, -80.5201429 43.4797124))'),
  ('university of waterloo', 'goodlife_weber', 'GoodLife Fitness (Weber N)', 'gym', 43.4801374, -80.5199183, 54, 300, 'way/69013076', 'SRID=4326;POLYGON((-80.5201429 43.4797124, -80.5194298 43.4799788, -80.5195975 43.4802151, -80.5194262 43.4802791, -80.5196366 43.4805756, -80.5202034 43.4803638, -80.5205210 43.4802452, -80.5201429 43.4797124))'),
  ('wilfrid laurier university', 'anytime_weber', 'Anytime Fitness (Weber N)', 'gym', 43.4705374, -80.5136930, 19, 310, 'way/69013068', 'SRID=4326;POLYGON((-80.5137010 43.4703813, -80.5134987 43.4704763, -80.5136987 43.4707008, -80.5139010 43.4706058, -80.5137010 43.4703813))'),
  ('university of waterloo', 'anytime_weber', 'Anytime Fitness (Weber N)', 'gym', 43.4705374, -80.5136930, 19, 310, 'way/69013068', 'SRID=4326;POLYGON((-80.5137010 43.4703813, -80.5134987 43.4704763, -80.5136987 43.4707008, -80.5139010 43.4706058, -80.5137010 43.4703813))'),
  ('wilfrid laurier university', 'crunch_conestoga', 'Crunch Fitness', 'gym', 43.4958298, -80.5432066, 50, 320, 'node/4211187873', null),
  ('university of waterloo', 'crunch_conestoga', 'Crunch Fitness', 'gym', 43.4958298, -80.5432066, 50, 320, 'node/4211187873', null),
  ('wilfrid laurier university', 'fit4less_north', 'Fit4Less (North Waterloo)', 'gym', 43.4965675, -80.5511542, 40, 330, 'node/11190737921', null),
  ('university of waterloo', 'fit4less_north', 'Fit4Less (North Waterloo)', 'gym', 43.4965675, -80.5511542, 40, 330, 'node/11190737921', null),
  ('wilfrid laurier university', 'spinco_uptown', 'Spinco Uptown', 'gym', 43.4629537, -80.5230595, 25, 340, 'node/12885284071', null),
  ('university of waterloo', 'spinco_uptown', 'Spinco Uptown', 'gym', 43.4629537, -80.5230595, 25, 340, 'node/12885284071', null),
  ('wilfrid laurier university', 'phils', 'Phil''s', 'night', 43.4752301, -80.5244114, 30, 400, 'node/5037259926', null),
  ('university of waterloo', 'phils', 'Phil''s', 'night', 43.4752301, -80.5244114, 30, 400, 'node/5037259926', null),
  ('wilfrid laurier university', 'ethels', 'Ethel''s Lounge', 'night', 43.4692971, -80.5233293, 30, 410, 'way/150154110', 'SRID=4326;POLYGON((-80.5233284 43.4692624, -80.5230789 43.4692978, -80.5230377 43.4691445, -80.5231460 43.4691292, -80.5231567 43.4691690, -80.5232979 43.4691490, -80.5233284 43.4692624))'),
  ('university of waterloo', 'ethels', 'Ethel''s Lounge', 'night', 43.4692971, -80.5233293, 30, 410, 'way/150154110', 'SRID=4326;POLYGON((-80.5233284 43.4692624, -80.5230789 43.4692978, -80.5230377 43.4691445, -80.5231460 43.4691292, -80.5231567 43.4691690, -80.5232979 43.4691490, -80.5233284 43.4692624))'),
  ('wilfrid laurier university', 'revive', 'Revive', 'night', 43.4682851, -80.5229354, 20, 420, 'way/150154105', 'SRID=4326;POLYGON((-80.5230667 43.4682721, -80.5230124 43.4682800, -80.5228296 43.4683067, -80.5227233 43.4683222, -80.5227012 43.4682425, -80.5230447 43.4681924, -80.5230667 43.4682721))'),
  ('university of waterloo', 'revive', 'Revive', 'night', 43.4682851, -80.5229354, 20, 420, 'way/150154105', 'SRID=4326;POLYGON((-80.5230667 43.4682721, -80.5230124 43.4682800, -80.5228296 43.4683067, -80.5227233 43.4683222, -80.5227012 43.4682425, -80.5230447 43.4681924, -80.5230667 43.4682721))'),
  ('wilfrid laurier university', 'beckys', 'Becky''s Apartment', 'night', 43.4680945, -80.5235711, 29, 430, 'way/150154106', 'SRID=4326;POLYGON((-80.5235250 43.4679994, -80.5233894 43.4680186, -80.5233933 43.4680389, -80.5232938 43.4680524, -80.5232675 43.4679566, -80.5233775 43.4679430, -80.5233834 43.4679680, -80.5235116 43.4679488, -80.5235250 43.4679994))'),
  ('university of waterloo', 'beckys', 'Becky''s Apartment', 'night', 43.4680945, -80.5235711, 29, 430, 'way/150154106', 'SRID=4326;POLYGON((-80.5235250 43.4679994, -80.5233894 43.4680186, -80.5233933 43.4680389, -80.5232938 43.4680524, -80.5232675 43.4679566, -80.5233775 43.4679430, -80.5233834 43.4679680, -80.5235116 43.4679488, -80.5235250 43.4679994))'),
  ('wilfrid laurier university', 'pub_on_king', 'The Pub On King', 'night', 43.4677921, -80.5234088, 19, 440, 'way/150154104', 'SRID=4326;POLYGON((-80.5235287 43.4678346, -80.5232514 43.4678715, -80.5232098 43.4677069, -80.5234871 43.4676700, -80.5235287 43.4678346))'),
  ('university of waterloo', 'pub_on_king', 'The Pub On King', 'night', 43.4677921, -80.5234088, 19, 440, 'way/150154104', 'SRID=4326;POLYGON((-80.5235287 43.4678346, -80.5232514 43.4678715, -80.5232098 43.4677069, -80.5234871 43.4676700, -80.5235287 43.4678346))'),
  ('wilfrid laurier university', 'mccabes', 'McCabe''s Irish Pub', 'night', 43.4642066, -80.5217288, 20, 450, 'way/149976273', 'SRID=4326;POLYGON((-80.5219340 43.4641571, -80.5219636 43.4642640, -80.5217042 43.4643019, -80.5216900 43.4642504, -80.5215466 43.4642714, -80.5215312 43.4642160, -80.5219340 43.4641571))'),
  ('university of waterloo', 'mccabes', 'McCabe''s Irish Pub', 'night', 43.4642066, -80.5217288, 20, 450, 'way/149976273', 'SRID=4326;POLYGON((-80.5219340 43.4641571, -80.5219636 43.4642640, -80.5217042 43.4643019, -80.5216900 43.4642504, -80.5215466 43.4642714, -80.5215312 43.4642160, -80.5219340 43.4641571))'),
  ('wilfrid laurier university', 'crown_bar', 'Crown Bar & Social', 'night', 43.4670096, -80.5227000, 25, 460, 'node/5565232331', null),
  ('university of waterloo', 'crown_bar', 'Crown Bar & Social', 'night', 43.4670096, -80.5227000, 25, 460, 'node/5565232331', null),
  ('wilfrid laurier university', 'barley_works', 'Barley Works', 'night', 43.4670052, -80.5232754, 25, 470, 'node/5299980422', null),
  ('university of waterloo', 'barley_works', 'Barley Works', 'night', 43.4670052, -80.5232754, 25, 470, 'node/5299980422', null)
  ) as v(campus, key, name, category, lat, lng, radius_m, sort_order, osm_ref, wkt)
on conflict (campus, key) do update
   set lat = excluded.lat,
       lng = excluded.lng,
       radius_m = excluded.radius_m,
       osm_ref = excluded.osm_ref,
       geofence = excluded.geofence;

-- ─────────────────────────── 3 · the read ───────────────────────────
-- Every active place on a campus, with its boundary as a GeoJSON Polygon (null = use the circle).
--   p_campus given  → that campus (the registry is public to any signed-in user, as in 0308).
--   p_campus null   → the caller's campus: verified first, else profiles.university; a caller with
--                     neither gets every active place.
-- No counts, no people: this is geometry only.
create or replace function get_place_geofences(p_campus text default null)
returns table (
  id uuid, campus text, key text, name text, category text,
  lat double precision, lng double precision, radius_m integer, geofence jsonb
)
language sql
security definer
set search_path = public, extensions
stable
as $$
  with me as (
    select coalesce(
             lower(nullif(btrim(p_campus), '')),
             my_verified_campus(),
             (select lower(nullif(btrim(pf.university), '')) from profiles pf where pf.id = auth.uid())
           ) as campus
  )
  select cp.id, cp.campus, cp.key, cp.name, cp.category, cp.lat, cp.lng, cp.radius_m,
         case when cp.geofence is not null
              then extensions.st_asgeojson(cp.geofence, 7)::jsonb end
    from campus_places cp
   cross join me
   where auth.uid() is not null
     and cp.active
     and (me.campus is null or cp.campus = me.campus)
   order by cp.campus, cp.sort_order, cp.key;
$$;

revoke execute on function get_place_geofences(text) from public, anon;
grant execute on function get_place_geofences(text) to authenticated;

-- ─────────────────────────── 4 · presence: self + friends only ───────────────────────────
-- Verbatim restatement of the live 0308 policy (read from prod 2026-12-15). Non-friends never get a
-- row; they get place_live_counts' thresholded aggregate. No insert/update/delete policies: every
-- write is an RPC.
drop policy if exists presence_read on presence;
create policy presence_read on presence
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      place_id is not null
      and visibility <> 'off'
      and updated_at > now() - interval '30 minutes'
      and is_friend_of(user_id)
      and not is_blocked_either_way(user_id)
    )
  );

revoke all on presence from anon;

-- ─────────────────────────── 5 · postconditions ───────────────────────────
do $post$
declare
  v_bad text;
begin
  -- grants
  if has_function_privilege('anon', 'public.get_place_geofences(text)', 'execute') then
    raise exception '0325: anon can execute get_place_geofences';
  end if;
  if not has_function_privilege('authenticated', 'public.get_place_geofences(text)', 'execute') then
    raise exception '0325: authenticated cannot execute get_place_geofences';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'get_place_geofences') <> 1 then
    raise exception '0325: get_place_geofences has more than one overload';
  end if;

  -- every OSM way/relation row has a polygon, every node row has none
  select string_agg(cp.campus || '/' || cp.key, ', ') into v_bad
    from campus_places cp
   where cp.osm_ref is not null
     and ((cp.osm_ref like 'node/%') <> (cp.geofence is null));
  if v_bad is not null then
    raise exception '0325: polygon/osm_ref mismatch: %', v_bad;
  end if;

  -- polygons are valid, and the pin sits on its own polygon's circle (catches a lat/lng swap)
  select string_agg(cp.campus || '/' || cp.key, ', ') into v_bad
    from campus_places cp
   where cp.geofence is not null
     and (not extensions.st_isvalid(cp.geofence::extensions.geometry)
          or not extensions.st_dwithin(
                   cp.geofence,
                   extensions.st_geogfromtext(format('SRID=4326;POINT(%s %s)', cp.lng, cp.lat)),
                   cp.radius_m));
  if v_bad is not null then
    raise exception '0325: invalid polygon or pin off its polygon: %', v_bad;
  end if;

  -- every pin is in Waterloo (the Overpass bbox the seed came from)
  select string_agg(cp.campus || '/' || cp.key, ', ') into v_bad
    from campus_places cp
   where cp.osm_ref is not null
     and not (cp.lat between 43.45 and 43.50 and cp.lng between -80.57 and -80.48);
  if v_bad is not null then
    raise exception '0325: pin outside the Waterloo bbox: %', v_bad;
  end if;

  -- 0308 rows all survived; every off-campus venue exists for both schools
  if (select count(*) from campus_places cp
       where (cp.campus, cp.key) in (
         ('wilfrid laurier university', 'library'), ('wilfrid laurier university', 'lazaridis'),
         ('wilfrid laurier university', 'bricker'), ('wilfrid laurier university', 'science'),
         ('wilfrid laurier university', 'ac'), ('wilfrid laurier university', 'fnc'),
         ('wilfrid laurier university', 'quad'), ('wilfrid laurier university', 'terrace'),
         ('wilfrid laurier university', 'turret'),
         ('university of waterloo', 'dc'), ('university of waterloo', 'dp'),
         ('university of waterloo', 'e7'), ('university of waterloo', 'pac'),
         ('university of waterloo', 'cif'), ('university of waterloo', 'slc'),
         ('university of waterloo', 'rev'), ('university of waterloo', 'bomber'))) <> 17 then
    raise exception '0325: a 0308 place row is missing';
  end if;
  select string_agg(cp.key, ', ') into v_bad
    from campus_places cp
   where cp.sort_order >= 200
   group by cp.key
  having count(distinct cp.campus) <> 2;
  if v_bad is not null then
    raise exception '0325: off-campus venue not seeded for both campuses: %', v_bad;
  end if;

  -- presence: exactly one policy, read-only, friend-gated; anon has nothing
  if (select count(*) from pg_policy where polrelid = 'public.presence'::regclass) <> 1 then
    raise exception '0325: presence must have exactly one policy (presence_read)';
  end if;
  if not exists (
    select 1 from pg_policy
     where polrelid = 'public.presence'::regclass and polname = 'presence_read' and polcmd = 'r'
       and pg_get_expr(polqual, polrelid) like '%is_friend_of(user_id)%'
       and pg_get_expr(polqual, polrelid) like '%auth.uid()%') then
    raise exception '0325: presence_read is not the self + friends rule';
  end if;
  if has_table_privilege('anon', 'public.presence', 'select') then
    raise exception '0325: anon can read presence';
  end if;
  if not has_function_privilege('authenticated', 'public.is_friend_of(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.is_blocked_either_way(uuid)', 'execute') then
    raise exception '0325: presence_read needs authenticated EXECUTE on is_friend_of + is_blocked_either_way';
  end if;
end;
$post$;
