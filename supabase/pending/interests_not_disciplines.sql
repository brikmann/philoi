-- ⚠ PENDING — NOT A MIGRATION YET (QA3 onboarding fix, 2026-12-09). Lives in supabase/pending/ so no
-- `db push` picks it up. Verbatim copy of the untracked philoi-app/supabase/migrations/
-- 0296_interests_not_disciplines.sql, which was written 2026-11-06 and NEVER APPLIED: prod's ledger
-- jumps 0295 → 0298 and interest_vocab has no `category` column, so onboarding's "What you're into"
-- still shows 0285's program list (Pre-med, CompSci, Kinesiology …) plus Discipline / Early riser /
-- Exam season. The client already renders 0296's ten sections the moment get_interest_vocab returns
-- `category`.
--
-- Checked read-only against prod 2026-12-09: the live get_interest_vocab body is exactly 0296's base
-- minus the 'category' line; forests has every column §5 inserts; held interest keys today are
-- business, engineering, kinesiology, music, powerlifting, writing — all still resolve after this.
--
-- To apply (per MIGRATIONS.md): 0296 is below the ledger max (0320), so give it the NEXT FREE
-- number on the push branch rather than pushing it out of order, apply that one file, and commit +
-- push the branch in the same breath. The assertion block runs inside the transaction, so any
-- drift since 2026-11-06 (e.g. a featured tag with no official forest) rolls the whole thing back.

-- 0296 · INTERESTS, NOT DISCIPLINES — the broad taxonomy (CODE_PROMPT broaden the interest taxonomy,
-- mock 339). Extends 0285.
--
-- 0285's vocabulary was a program list plus a few disciplines: it could match two pre-meds but not
-- two people who both watch anime. People bond over hobbies. Discover, onboarding and the matching
-- engine all read interest_vocab, so widening it here widens all three; the engine itself
-- (grind_alike_rows / get_grind_alikes / get_suggested_forests) is untouched — it already scores on
-- shared interest keys, whatever they are.
--
--   1 · interest_vocab.category — one of ten groups (active, mind, finance, create, play, culture,
--       food, outdoors, people, pets) the onboarding picker renders as sections. 'program' holds
--       the 0285 academic tags not in the new 150 (Pre-med, CompSci, Kinesiology …): they stay
--       active because program_interest_tags folds a person's program into their tags through them
--       (a Kinesiology major still implies Kinesiology), but the picker doesn't browse them.
--   2 · The 150 tags. Six reuse a 0285 key (powerlifting, running, languages, math, writing, music)
--       and are updated in place — label, category, icon, sort, featured — keeping their
--       forest_tags, so every stored pick still resolves. The other 144 are new. Gym / Cardio /
--       Deep work are interest tags AND disciplines, so their interest keys carry _tag (the
--       discipline rows own the plain keys). ~1 featured per category; the rest sit behind "+ N".
--   3 · Disciplines stay five rows — the lock-in picker and relic buckets need them — relabelled
--       the way the picker says them: Studying, Gym, Running, Deep work, Other. 'discipline' (the
--       "Discipline" chip) becomes Other: same key and bucket, so held picks and the 'other' bucket
--       are unchanged; it no longer means "morning routine", so its forest_tags clear.
--   4 · Retired: early_riser, exam_season (KPI-coded; zero holders at 2026-11-06). active = false,
--       rows kept — 0285's rule for retired tags.
--   5 · Official forests for the eight featured tags that found none (0285's invariant: a featured
--       chip always finds a club somewhere). Cross-uni, open, guarded like 0285 §1.
--   6 · get_interest_vocab — restated from the live body (pg_get_functiondef, 2026-11-06) with one
--       field added, 'category'. Same signature and return type, so CREATE OR REPLACE keeps the
--       grant. Installed builds ignore the field and show the new tags under their flat "+ more".
--
-- Additive: one column, 144 rows, 8 forests, one body restated. No grant changes.

begin;

-- 1 ─────────────────────────────────────────────────────────────────────────────
alter table public.interest_vocab add column if not exists category text
  check (category is null or category in ('active', 'mind', 'finance', 'create', 'play', 'culture',
                                          'food', 'outdoors', 'people', 'pets', 'program'));

comment on column public.interest_vocab.category is
  '0296 -- interest tags only: the picker section. ''program'' = academic tags the program fold reads, not browsed.';

update public.interest_vocab set category = 'program', featured = false
 where kind = 'interest'
   and key in ('pre_med', 'compsci', 'kinesiology', 'finance', 'design', 'engineering', 'nursing',
               'pre_law', 'business', 'psychology', 'biology');

-- 2 ─────────────────────────────────────────────────────────────────────────────
insert into public.interest_vocab as iv (key, kind, label, category, icon, forest_tags, featured, sort) values
  ('gym_tag', 'interest', 'Gym', 'active', 'gym', array['gym'], true, 10),
  ('lifting', 'interest', 'Lifting', 'active', 'gym', array['lifting', 'weightlifting', 'strength'], false, 20),
  ('powerlifting', 'interest', 'Powerlifting', 'active', 'gym', array['powerlifting', 'strength'], false, 30),
  ('bodybuilding', 'interest', 'Bodybuilding', 'active', 'gym', array['bodybuilding'], false, 40),
  ('running', 'interest', 'Running', 'active', 'run', array['run', 'running', 'marathon'], true, 50),
  ('cardio_tag', 'interest', 'Cardio', 'active', 'run', array['cardio'], false, 60),
  ('hiit', 'interest', 'HIIT', 'active', 'bolt', array['hiit'], false, 70),
  ('crossfit', 'interest', 'CrossFit', 'active', 'gym', array['crossfit'], false, 80),
  ('yoga', 'interest', 'Yoga', 'active', 'sun', array['yoga'], false, 90),
  ('pilates', 'interest', 'Pilates', 'active', 'sun', array['pilates'], false, 100),
  ('hiking', 'interest', 'Hiking', 'active', 'compass', array['hiking', 'hike'], false, 110),
  ('climbing', 'interest', 'Climbing', 'active', 'up', array['climbing'], false, 120),
  ('bouldering', 'interest', 'Bouldering', 'active', 'up', array['bouldering', 'climbing'], false, 130),
  ('cycling', 'interest', 'Cycling', 'active', 'bolt', array['cycling', 'biking'], false, 140),
  ('swimming', 'interest', 'Swimming', 'active', 'run', array['swimming', 'swim'], false, 150),
  ('basketball', 'interest', 'Basketball', 'active', 'friends', array['basketball'], false, 160),
  ('soccer', 'interest', 'Soccer', 'active', 'friends', array['soccer', 'football'], false, 170),
  ('volleyball', 'interest', 'Volleyball', 'active', 'friends', array['volleyball'], false, 180),
  ('tennis', 'interest', 'Tennis', 'active', 'versus', array['tennis'], false, 190),
  ('badminton', 'interest', 'Badminton', 'active', 'versus', array['badminton'], false, 200),
  ('pickleball', 'interest', 'Pickleball', 'active', 'versus', array['pickleball'], false, 210),
  ('golf', 'interest', 'Golf', 'active', 'flag', array['golf'], false, 220),
  ('dance', 'interest', 'Dance', 'active', 'music', array['dance', 'dancing'], false, 230),
  ('boxing', 'interest', 'Boxing', 'active', 'versus', array['boxing'], false, 240),
  ('martial_arts', 'interest', 'Martial arts', 'active', 'versus', array['martial arts', 'mma', 'karate', 'taekwondo'], false, 250),
  ('jiu_jitsu', 'interest', 'Jiu-jitsu', 'active', 'versus', array['jiu-jitsu', 'bjj'], false, 260),
  ('skateboarding', 'interest', 'Skateboarding', 'active', 'bolt', array['skateboarding', 'skate'], false, 270),
  ('ski_snowboard', 'interest', 'Ski & snowboard', 'active', 'globe', array['ski', 'skiing', 'snowboard', 'snowboarding'], false, 280),
  ('surfing', 'interest', 'Surfing', 'active', 'globe', array['surfing', 'surf'], false, 290),
  ('rowing', 'interest', 'Rowing', 'active', 'run', array['rowing'], false, 300),
  ('hockey', 'interest', 'Hockey', 'active', 'friends', array['hockey'], false, 310),
  ('rugby', 'interest', 'Rugby', 'active', 'friends', array['rugby'], false, 320),
  ('intramurals', 'interest', 'Intramurals', 'active', 'trophy', array['intramurals', 'intramural', 'rec sports'], false, 330),
  ('studying', 'interest', 'Studying', 'mind', 'study', array['study', 'studying', 'exams'], true, 10),
  ('deep_work_tag', 'interest', 'Deep work', 'mind', 'deep-work', array['deep work', 'focus'], false, 20),
  ('coding', 'interest', 'Coding', 'mind', 'bolt', array['coding', 'programming', 'compsci'], false, 30),
  ('research', 'interest', 'Research', 'mind', 'notes', array['research'], false, 40),
  ('reading', 'interest', 'Reading', 'mind', 'read', array['reading', 'books', 'book club'], true, 50),
  ('writing', 'interest', 'Writing', 'mind', 'edit', array['writing', 'english'], false, 60),
  ('journaling', 'interest', 'Journaling', 'mind', 'notes', array['journaling', 'journal'], false, 70),
  ('languages', 'interest', 'Languages', 'mind', 'chat', array['languages', 'language'], false, 80),
  ('debate', 'interest', 'Debate', 'mind', 'megaphone', array['debate'], false, 90),
  ('chess', 'interest', 'Chess', 'mind', 'versus', array['chess'], false, 100),
  ('philosophy', 'interest', 'Philosophy', 'mind', 'temple', array['philosophy'], false, 110),
  ('history', 'interest', 'History', 'mind', 'temple', array['history'], false, 120),
  ('science', 'interest', 'Science', 'mind', 'sparkle', array['stem'], false, 130),
  ('math', 'interest', 'Math', 'mind', 'notes', array['math', 'mathematics', 'statistics'], false, 140),
  ('public_speaking', 'interest', 'Public speaking', 'mind', 'megaphone', array['public speaking', 'toastmasters'], false, 150),
  ('productivity', 'interest', 'Productivity', 'mind', 'timer', array['productivity'], false, 160),
  ('investing', 'interest', 'Investing', 'finance', 'chart', array['investing', 'finance'], true, 10),
  ('stocks', 'interest', 'Stocks', 'finance', 'chart', array['stocks', 'trading'], false, 20),
  ('crypto', 'interest', 'Crypto', 'finance', 'bolt', array['crypto'], false, 30),
  ('startups', 'interest', 'Startups', 'finance', 'hammer', array['startups', 'startup'], false, 40),
  ('entrepreneurship', 'interest', 'Entrepreneurship', 'finance', 'hammer', array['entrepreneurship'], false, 50),
  ('side_hustles', 'interest', 'Side hustles', 'finance', 'card', array['side hustle', 'side hustles'], false, 60),
  ('marketing', 'interest', 'Marketing', 'finance', 'megaphone', array['marketing'], false, 70),
  ('real_estate', 'interest', 'Real estate', 'finance', 'home', array['real estate'], false, 80),
  ('budgeting', 'interest', 'Budgeting', 'finance', 'card', array['budgeting', 'personal finance'], false, 90),
  ('music', 'interest', 'Music', 'create', 'music', array['music'], true, 10),
  ('singing', 'interest', 'Singing', 'create', 'music', array['singing', 'choir', 'a cappella'], false, 20),
  ('producing', 'interest', 'Producing', 'create', 'music', array['producing', 'music production'], false, 30),
  ('djing', 'interest', 'DJing', 'create', 'music', array['djing'], false, 40),
  ('guitar', 'interest', 'Guitar', 'create', 'music', array['guitar'], false, 50),
  ('piano', 'interest', 'Piano', 'create', 'music', array['piano'], false, 60),
  ('drawing', 'interest', 'Drawing', 'create', 'edit', array['drawing', 'sketching'], false, 70),
  ('painting', 'interest', 'Painting', 'create', 'palette', array['painting'], false, 80),
  ('digital_art', 'interest', 'Digital art', 'create', 'palette', array['digital art'], false, 90),
  ('photography', 'interest', 'Photography', 'create', 'camera', array['photography'], false, 100),
  ('videography', 'interest', 'Videography', 'create', 'video', array['videography'], false, 110),
  ('film', 'interest', 'Film', 'create', 'video', array['film', 'filmmaking'], false, 120),
  ('editing', 'interest', 'Editing', 'create', 'video', array['editing', 'video editing'], false, 130),
  ('graphic_design', 'interest', 'Graphic design', 'create', 'palette', array['graphic design'], false, 140),
  ('ui_ux', 'interest', 'UI/UX', 'create', 'palette', array['ux', 'ui/ux', 'product design'], false, 150),
  ('fashion_design', 'interest', 'Fashion design', 'create', 'palette', array['fashion design'], false, 160),
  ('sewing', 'interest', 'Sewing', 'create', 'hand', array['sewing'], false, 170),
  ('crafts', 'interest', 'Crafts', 'create', 'hand', array['crafts', 'crafting'], false, 180),
  ('pottery', 'interest', 'Pottery', 'create', 'hand', array['pottery', 'ceramics'], false, 190),
  ('poetry', 'interest', 'Poetry', 'create', 'edit', array['poetry'], false, 200),
  ('animation', 'interest', 'Animation', 'create', 'play', array['animation'], false, 210),
  ('three_d_blender', 'interest', '3D / Blender', 'create', 'sparkle', array['3d', 'blender'], false, 220),
  ('gaming', 'interest', 'Gaming', 'play', 'play', array['gaming', 'video games'], true, 10),
  ('pc_gaming', 'interest', 'PC gaming', 'play', 'play', array['pc gaming'], false, 20),
  ('console_gaming', 'interest', 'Console', 'play', 'play', array['console'], false, 30),
  ('mobile_games', 'interest', 'Mobile games', 'play', 'phone', array['mobile games'], false, 40),
  ('esports', 'interest', 'Esports', 'play', 'versus', array['esports'], false, 50),
  ('board_games', 'interest', 'Board games', 'play', 'box', array['board games'], false, 60),
  ('dnd_ttrpg', 'interest', 'D&D / TTRPG', 'play', 'challenge', array['dnd', 'ttrpg'], false, 70),
  ('card_games', 'interest', 'Card games', 'play', 'card', array['card games'], false, 80),
  ('magic_tg', 'interest', 'Magic: TG', 'play', 'card', array['mtg', 'magic the gathering'], false, 90),
  ('trivia', 'interest', 'Trivia', 'play', 'star', array['trivia'], false, 100),
  ('puzzles', 'interest', 'Puzzles', 'play', 'box', array['puzzles'], false, 110),
  ('cosplay', 'interest', 'Cosplay', 'play', 'star', array['cosplay'], false, 120),
  ('streaming', 'interest', 'Streaming', 'play', 'video', array['streaming', 'twitch'], false, 130),
  ('anime', 'interest', 'Anime', 'culture', 'star', array['anime'], true, 10),
  ('manga', 'interest', 'Manga', 'culture', 'read', array['manga'], false, 20),
  ('kpop', 'interest', 'K-pop', 'culture', 'music', array['kpop', 'k-pop'], false, 30),
  ('movies', 'interest', 'Movies', 'culture', 'video', array['movies', 'cinema'], false, 40),
  ('tv_streaming', 'interest', 'TV & streaming', 'culture', 'video', array['tv'], false, 50),
  ('podcasts', 'interest', 'Podcasts', 'culture', 'chat', array['podcasts'], false, 60),
  ('comedy', 'interest', 'Comedy', 'culture', 'sparkle', array['comedy', 'improv'], false, 70),
  ('memes', 'interest', 'Memes', 'culture', 'photo', array['memes'], false, 80),
  ('vinyl', 'interest', 'Vinyl', 'culture', 'music', array['vinyl'], false, 90),
  ('concerts', 'interest', 'Concerts', 'culture', 'music', array['concerts'], false, 100),
  ('festivals', 'interest', 'Festivals', 'culture', 'sun', array['festivals'], false, 110),
  ('cooking', 'interest', 'Cooking', 'food', 'flame', array['cooking'], true, 10),
  ('baking', 'interest', 'Baking', 'food', 'flame', array['baking'], false, 20),
  ('coffee', 'interest', 'Coffee', 'food', 'sun', array['coffee'], false, 30),
  ('tea', 'interest', 'Tea', 'food', 'sprout', array['tea'], false, 40),
  ('foodie', 'interest', 'Foodie', 'food', 'heart', array['foodie', 'food'], false, 50),
  ('plant_based', 'interest', 'Plant-based', 'food', 'sprout', array['plant-based', 'vegan', 'vegetarian'], false, 60),
  ('mixology', 'interest', 'Mixology', 'food', 'sparkle', array['mixology', 'cocktails'], false, 70),
  ('nightlife', 'interest', 'Nightlife', 'food', 'moon', array['nightlife'], false, 80),
  ('karaoke', 'interest', 'Karaoke', 'food', 'music', array['karaoke'], false, 90),
  ('brunch', 'interest', 'Brunch', 'food', 'sun', array['brunch'], false, 100),
  ('thrifting', 'interest', 'Thrifting', 'food', 'bag', array['thrifting', 'thrift'], false, 110),
  ('shopping', 'interest', 'Shopping', 'food', 'bag', array['shopping'], false, 120),
  ('camping', 'interest', 'Camping', 'outdoors', 'forest', array['camping'], false, 10),
  ('backpacking', 'interest', 'Backpacking', 'outdoors', 'compass', array['backpacking'], false, 20),
  ('travel', 'interest', 'Travel', 'outdoors', 'plane', array['travel'], true, 30),
  ('road_trips', 'interest', 'Road trips', 'outdoors', 'compass', array['road trips'], false, 40),
  ('nature', 'interest', 'Nature', 'outdoors', 'forest', array['nature', 'outdoors'], false, 50),
  ('gardening', 'interest', 'Gardening', 'outdoors', 'sprout', array['gardening'], false, 60),
  ('fishing', 'interest', 'Fishing', 'outdoors', 'sun', array['fishing'], false, 70),
  ('stargazing', 'interest', 'Stargazing', 'outdoors', 'moon', array['stargazing', 'astronomy'], false, 80),
  ('beach', 'interest', 'Beach', 'outdoors', 'sun', array['beach'], false, 90),
  ('kayaking', 'interest', 'Kayaking', 'outdoors', 'compass', array['kayaking', 'paddling'], false, 100),
  ('volunteering', 'interest', 'Volunteering', 'people', 'hand', array['volunteering', 'volunteer'], true, 10),
  ('faith', 'interest', 'Faith', 'people', 'star', array['faith'], false, 20),
  ('spirituality', 'interest', 'Spirituality', 'people', 'sparkle', array['spirituality'], false, 30),
  ('student_clubs', 'interest', 'Student clubs', 'people', 'campus', array['clubs', 'student clubs'], false, 40),
  ('greek_life', 'interest', 'Greek life', 'people', 'temple', array['greek life'], false, 50),
  ('activism', 'interest', 'Activism', 'people', 'megaphone', array['activism'], false, 60),
  ('sustainability', 'interest', 'Sustainability', 'people', 'sprout', array['sustainability', 'environment'], false, 70),
  ('mentoring', 'interest', 'Mentoring', 'people', 'friends', array['mentoring', 'mentorship'], false, 80),
  ('leadership', 'interest', 'Leadership', 'people', 'flag', array['leadership'], false, 90),
  ('politics', 'interest', 'Politics', 'people', 'globe', array['politics'], false, 100),
  ('public_health', 'interest', 'Public health', 'people', 'heart', array['public health'], false, 110),
  ('dogs', 'interest', 'Dogs', 'pets', 'heart', array['dogs'], true, 10),
  ('cats', 'interest', 'Cats', 'pets', 'heart', array['cats'], false, 20),
  ('pets', 'interest', 'Pets', 'pets', 'heart', array['pets'], false, 30),
  ('wellness', 'interest', 'Wellness', 'pets', 'heart', array['wellness'], false, 40),
  ('mindfulness', 'interest', 'Mindfulness', 'pets', 'deep-work', array['mindfulness'], false, 50),
  ('meditation', 'interest', 'Meditation', 'pets', 'deep-work', array['meditation'], false, 60),
  ('mental_health', 'interest', 'Mental health', 'pets', 'heart', array['mental health'], false, 70),
  ('cars', 'interest', 'Cars', 'pets', 'bolt', array['cars'], false, 80),
  ('motorsport', 'interest', 'Motorsport', 'pets', 'bolt', array['motorsport', 'f1'], false, 90),
  ('diy', 'interest', 'DIY', 'pets', 'hammer', array['diy'], false, 100),
  ('astrology', 'interest', 'Astrology', 'pets', 'moon', array['astrology'], false, 110),
  ('plants', 'interest', 'Plants', 'pets', 'sprout', array['plants', 'houseplants'], false, 120),
  ('style', 'interest', 'Style', 'pets', 'bag', array['style', 'fashion'], false, 130)
on conflict (key) do update
   set label = excluded.label, category = excluded.category, icon = excluded.icon,
       featured = excluded.featured, sort = excluded.sort, active = true
 where iv.kind = 'interest';   -- never repurpose a discipline / goal row (the asserts catch a miss)

-- 3 ─────────────────────────────────────────────────────────────────────────────
update public.interest_vocab set label = 'Studying'  where key = 'study'     and kind = 'discipline';
update public.interest_vocab set label = 'Running'   where key = 'cardio'    and kind = 'discipline';
update public.interest_vocab set label = 'Deep work' where key = 'deep_work' and kind = 'discipline';
update public.interest_vocab set label = 'Other', icon = 'sparkle', forest_tags = '{}', sort = 90
 where key = 'discipline' and kind = 'discipline';

-- 4 ─────────────────────────────────────────────────────────────────────────────
update public.interest_vocab set active = false, featured = false
 where key in ('early_riser', 'exam_season') and kind = 'interest';

-- 5 ─────────────────────────────────────────────────────────────────────────────
insert into public.forests (name, purpose, emoji, visibility, university, tags, is_official)
select v.name, v.purpose, v.emoji, 'open', null, v.tags, true
  from (values
    ('Book club',  'What you''re reading, what to read next.',   '📚', array['reading', 'books', 'book club']),
    ('Music room', 'What''s on repeat. Shows, swaps, new finds.', '🎧', array['music']),
    ('Game night', 'Squads, co-op, whatever you''re playing.',    '🎮', array['gaming', 'video games']),
    ('Anime club', 'This season, the classics, the hot takes.',  '🍥', array['anime']),
    ('Kitchen',    'Recipes, meal prep, small-kitchen wins.',    '🍳', array['cooking']),
    ('Travel',     'Trips planned, trips taken, cheap flights.', '✈️', array['travel']),
    ('Volunteers', 'Where to help, and who''s going.',            '🤝', array['volunteering', 'volunteer']),
    ('Dog people', 'Photos required.',                           '🐶', array['dogs'])
  ) as v(name, purpose, emoji, tags)
 where not exists (
   select 1 from forests f
    where f.removed_at is null and lower(btrim(f.name)) = lower(v.name) and f.university is null);

-- 6 ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_interest_vocab()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', iv.key, 'kind', iv.kind, 'label', iv.label, 'sub', iv.sub, 'icon', iv.icon,
           'featured', iv.featured,
           -- 0296: the picker section (interest tags only; null for disciplines and goals)
           'category', iv.category,
           -- how many forests this tag would find for you (the "+ more" search shows it)
           'forest_count', (select count(*)::int from forests f
                             where f.removed_at is null and f.tags && iv.forest_tags
                               and (f.university is null or f.university = me.university))
         ) order by iv.kind, iv.sort, iv.key), '[]'::jsonb)
    from interest_vocab iv
    cross join (select p.university from profiles p where p.id = auth.uid()) me
   where iv.active;
$$;

-- ──────────────────── assertions ────────────────────
do $assert$
declare
  v_bad text;
  v_n   integer;
begin
  -- The 150, by category (the table in the prompt / mock 339).
  select string_agg(format('%s=%s', e.cat, coalesce(c.n, 0)), ', ') into v_bad
    from (values ('active', 33), ('mind', 16), ('finance', 9), ('create', 22), ('play', 13),
                 ('culture', 11), ('food', 12), ('outdoors', 10), ('people', 11), ('pets', 13)) e(cat, want)
    left join (select category, count(*)::int n from interest_vocab
                where kind = 'interest' and active group by category) c on c.category = e.cat
   where coalesce(c.n, 0) <> e.want;
  if v_bad is not null then raise exception '0296: category counts off: %', v_bad; end if;

  select count(*) into v_n from interest_vocab
   where kind = 'interest' and active and category is not null and category <> 'program';
  if v_n <> 150 then raise exception '0296: % browsable interest tags, want 150', v_n; end if;

  -- Every active interest has a section — a null would render nowhere in the picker.
  select string_agg(key, ', ') into v_bad from interest_vocab where kind = 'interest' and active and category is null;
  if v_bad is not null then raise exception '0296: active interest tags with no category: %', v_bad; end if;

  -- Each section has something up front.
  select string_agg(c, ', ') into v_bad
    from unnest(array['active', 'mind', 'finance', 'create', 'play', 'culture', 'food', 'outdoors', 'people', 'pets']) c
   where not exists (select 1 from interest_vocab iv
                      where iv.kind = 'interest' and iv.active and iv.featured and iv.category = c);
  if v_bad is not null then raise exception '0296: categories with nothing featured: %', v_bad; end if;

  -- 0285's invariant, re-checked against the new featured set: each finds a live official forest.
  select string_agg(iv.key, ', ') into v_bad
    from interest_vocab iv
   where iv.kind = 'interest' and iv.featured and iv.active
     and not exists (select 1 from forests f
                      where f.removed_at is null and f.is_official and f.tags && iv.forest_tags);
  if v_bad is not null then raise exception '0296: featured tags with no forest: %', v_bad; end if;

  -- The grind-coded chips are gone from anything offered.
  select string_agg(label, ', ') into v_bad from interest_vocab
   where active and lower(label) in ('discipline', 'early riser', 'exam season');
  if v_bad is not null then raise exception '0296: grind-coded chips still offered: %', v_bad; end if;

  -- Disciplines: still exactly the five buckets, labelled as the picker says them, kind untouched
  -- by the upsert (a reused key landing on a discipline row would show up here).
  select string_agg(format('%s:%s/%s', key, label, bucket), ', ' order by sort) into v_bad
    from interest_vocab where kind = 'discipline' and active;
  if v_bad is distinct from
     'study:Studying/study, gym:Gym/gym, cardio:Running/run, deep_work:Deep work/deep_work, discipline:Other/other' then
    raise exception '0296: disciplines changed shape: %', v_bad;
  end if;

  -- Every key anyone holds still resolves to a vocab row of its kind (an invariant, not a count).
  select string_agg(distinct format('%s(%s)', k.key, k.kind), ', ') into v_bad
    from (select unnest(disciplines) as key, 'discipline' as kind from user_interests
          union all select unnest(interest_tags), 'interest' from user_interests
          union all select unnest(goals), 'goal' from user_interests) k
   where not exists (select 1 from interest_vocab iv where iv.key = k.key and iv.kind = k.kind);
  if v_bad is not null then raise exception '0296: held keys that no longer resolve: %', v_bad; end if;

  -- The program fold, both ways — still through the program-category rows: a Kinesiology program
  -- implies the tag, and nothing without the word does.
  if exists (select 1 from programs pr
              where lower(pr.name) ~ '\mkinesiology\M'
                and not ('kinesiology' = any (program_interest_tags(pr.id)))) then
    raise exception '0296: a Kinesiology program no longer implies the kinesiology tag';
  end if;
  if exists (select 1 from programs pr
              where lower(concat_ws(' ', pr.name, pr.abbrev)) !~ '\mkin(esiology)?\M'
                and 'kinesiology' = any (program_interest_tags(pr.id))) then
    raise exception '0296: a non-Kinesiology program implies the kinesiology tag';
  end if;

  -- The read carries the new field.
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'get_interest_vocab'
                    and p.prosrc like '%''category'', iv.category%') then
    raise exception '0296: get_interest_vocab does not return category';
  end if;

  -- Grants: the table stays RPC-only, the read stays authenticated-only.
  if exists (select 1 from information_schema.role_table_grants
              where table_schema = 'public' and table_name = 'interest_vocab'
                and grantee in ('anon', 'authenticated')) then
    raise exception '0296: interest_vocab must stay RPC-only';
  end if;
  if not has_function_privilege('authenticated', 'public.get_interest_vocab()', 'execute')
     or has_function_privilege('anon', 'public.get_interest_vocab()', 'execute') then
    raise exception '0296: get_interest_vocab grant drifted';
  end if;
end;
$assert$;

commit;
