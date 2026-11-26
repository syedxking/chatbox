-- 23 · drop the typing updated_at index
-- =====================================
-- 21 created typing_updated_at_idx for the purge sweep. The sweep reads the
-- whole table anyway (one small row per person currently typing, a handful of
-- pages), so the index never saved a scan — it only added an index write to
-- every typing row, on the hottest write in the app. Dropped here for the
-- databases that already have it; 21 no longer creates it.

drop index if exists public.typing_updated_at_idx;
