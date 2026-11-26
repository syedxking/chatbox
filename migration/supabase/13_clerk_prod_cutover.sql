-- 13_clerk_prod_cutover — release Clerk subs that belong to the retired
-- development instance so the production instance can claim the same profile.
--
-- Why: `profiles.clerk_uid` holds the Clerk user id (`user_…`) of the instance
-- that signed the person in. Development and production instances issue
-- different ids for the same person, and `claim_legacy_profile` refuses to
-- re-point a profile that is already linked to a different sub ("already
-- linked to another account"), which would lock a linked owner out after the
-- switch. Clearing the column makes every profile claimable again; the next
-- sign-in on the production instance re-links it by verified email through
-- api/link.js → claim_legacy_profile(), keeping the profile id, username,
-- messages, friendships and notifications unchanged.
--
-- Run this in the same maintenance window as the deploy that switches
-- js/stack-config.js to the pk_live_/clerk.chatbox.dpdns.org keys: while it is
-- applied, sessions minted by the old instance no longer resolve to a profile
-- (they re-claim on their next sign-in).
--
-- Safe to re-run: it only nulls ids, never deletes rows.

update public.profiles
set clerk_uid = null
where clerk_uid is not null;

-- Verify: every owner profile should be claimable again and no data moved.
--   select id, username, role, clerk_uid, legacy_uid
--   from public.profiles
--   where deleted_at is null
--   order by created_at;
