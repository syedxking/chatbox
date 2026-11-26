/**
 * POST /api/link
 *
 * Attaches a Clerk sign-in to its migrated Firebase profile row.
 *
 * The client sends its Clerk session token. We verify it against Clerk's JWKS
 * (so the `sub` is genuine), read the *verified* primary email from Clerk's
 * Backend API (so the email is genuine), and only then look the email up in
 * `legacy_identities` to find the Firebase uid whose rows were imported.
 *
 * Everything runs server-side because both the email→uid map and the write
 * require the service role. Never trust an email sent by the browser: that
 * would let anyone claim someone else's migrated account.
 *
 * Response: { linked: boolean, profile: object|null, reason: string }
 */
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const CLERK_SECRET = process.env.CLERK_SECRET_KEY || "";
const { verifyToken, bearerToken } = require("./_clerk");

async function clerkEmail(sub) {
  if (!CLERK_SECRET) throw new Error("CLERK_SECRET_KEY not configured");
  const res = await fetch("https://api.clerk.com/v1/users/" + encodeURIComponent(sub), {
    headers: { Authorization: "Bearer " + CLERK_SECRET },
  });
  if (!res.ok) throw new Error("clerk user lookup failed (" + res.status + ")");
  const u = await res.json();
  const primary = (u.email_addresses || []).find((e) => e.id === u.primary_email_address_id) || (u.email_addresses || [])[0];
  const email = primary && primary.email_address ? String(primary.email_address).trim().toLowerCase() : "";
  const verified = primary ? primary.verification && primary.verification.status === "verified" : false;
  // A username chosen at sign-up is the handle the person expects to see in
  // ChatBox, so the provisioner prefers it over an email-derived suggestion.
  const username = u.username ? String(u.username).toLowerCase() : "";
  return { email, verified, username };
}

function sb(path, init) {
  return fetch(SUPABASE_URL + "/rest/v1" + path, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: "Bearer " + SERVICE_KEY,
      "Content-Type": "application/json",
      ...(init && init.headers),
    },
  });
}

/* Only profile columns that exist on the live table cross the wire: the
   service role would happily return the private `email`, and the browser has
   no use for it. This list was checked against the deployed `profiles` table
   (2026-11-19): id, username, name, bio, status, birthday, photo_url,
   website, role, email, email_verified, username_changed_at, last_seen,
   created_at, legacy_uid, blocked, suspended, banned, online, deleted_at,
   clerk_uid. Do not add a column here before it exists in a migration.
   `legacy_uid` is deliberately absent: it is an internal migration key the
   browser never needs. */
const PROFILE_COLUMNS =
  "id,username,name,bio,status,birthday,photo_url,website,role,last_seen,created_at,email_verified,blocked,suspended,banned,online";

async function profileByClerk(sub) {
  const res = await sb(
    "/profiles?clerk_uid=eq." +
      encodeURIComponent(sub) +
      "&deleted_at=is.null&select=" +
      PROFILE_COLUMNS +
      "&limit=1"
  );
  if (!res.ok) throw new Error("profile lookup failed (" + res.status + ")");
  const rows = await res.json();
  return rows[0] || null;
}

/* PostgREST error bodies are useful to an operator but must not leak SQL to
   the login card. Map the codes that mean "the schema was never applied" —
   the exact failure this endpoint had never been exercised against. */
function readableDbError(body, status) {
  const code = String((body && body.code) || "");
  const detail = String((body && (body.message || body.details)) || "");
  if (code === "42703" || /column .* does not exist/i.test(detail)) {
    return "the database is missing a column — migrations 01–04 have not been run";
  }
  if (code === "42P01" || /relation .* does not exist/i.test(detail)) {
    return "the database is missing a table — migrations have not been run";
  }
  if (code === "42501" || /permission denied/i.test(detail)) {
    return "the server key may not write profiles";
  }
  return detail || "database error " + status;
}

async function legacyUidForEmail(email) {
  const res = await sb("/legacy_identities?email=eq." + encodeURIComponent(email) + "&select=legacy_uid&limit=1");
  if (!res.ok) throw new Error("identity lookup failed (" + res.status + ")");
  const rows = await res.json();
  return rows[0] ? rows[0].legacy_uid : "";
}

/* A first-time Clerk user has no migrated row to claim — that is a signup,
   not a migration. Create the profile here, server-side, with **no** invented
   identity: no username and no display name. The account is only usable once
   the person fills them in on the onboarding card, which is the whole point of
   that card. Usernames are chosen by people, not derived from their email. */
async function provision(sub, email) {
  const res = await sb("/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      /* The schema's contract is that profiles.id IS the Clerk subject. A
         random id broke the self-service policies: an upsert of the member's
         own row is checked against profiles_insert_self, which compares the
         row id with `auth.jwt() ->> 'sub'`. */
      id: sub,
      clerk_uid: sub,
      email,
      email_verified: true,
    }),
  });
  if (res.ok) {
    // Re-read through the whitelist instead of trusting the insert echo:
    // `return=representation` would send the private email column.
    return await profileByClerk(sub);
  }

  const body = await res.json().catch(function () { return {}; });
  const code = String((body && body.code) || "");
  const detail = String((body && (body.details || body.message)) || "");

  /* A concurrent request created this Clerk user's row first (clerk_uid is
     unique): use that row instead of failing the sign-in. */
  if (code === "23505" && /clerk_uid|profiles_pkey/i.test(detail)) {
    const existing = await profileByClerk(sub);
    if (existing) return existing;
  }

  throw new Error(readableDbError(body, res.status));
}

/* One atomic server-side call: links the profile and re-points any rows the
   Clerk account already created onto the migrated Firebase id. Doing this in
   Postgres keeps the claim all-or-nothing. */
async function claim(legacyUid, sub) {
  const res = await sb("/rpc/claim_legacy_profile", {
    method: "POST",
    body: JSON.stringify({ p_sub: sub, p_legacy_uid: legacyUid }),
  });
  const body = await res.json().catch(function () { return {}; });
  if (!res.ok) {
    const detail = (body && (body.message || body.hint)) || "claim failed (" + res.status + ")";
    const err = new Error(detail);
    err.conflict = /already linked/i.test(detail);
    throw err;
  }
  return body;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ error: "method not allowed" });
    return;
  }
  if (!SUPABASE_URL || !SERVICE_KEY) {
    res.status(500).json({ error: "server not configured" });
    return;
  }

  let claims;
  try {
    claims = await verifyToken(bearerToken(req));
  } catch (err) {
    // The reason (expired token, bad signature, unknown key) is for operators:
    // it tells a caller how to probe the verifier, so it is logged, not echoed.
    console.warn("[link] rejected session:", String((err && err.message) || err));
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  const sub = String(claims.sub);
  try {
    const existing = await profileByClerk(sub);
    if (existing) {
      res.status(200).json({ linked: true, profile: existing, reason: "already linked" });
      return;
    }

    const { email, verified } = await clerkEmail(sub);
    if (!email) {
      res.status(200).json({ linked: false, profile: null, reason: "no email on account" });
      return;
    }
    if (!verified) {
      res.status(200).json({ linked: false, profile: null, reason: "email not verified" });
      return;
    }

    const legacyUid = await legacyUidForEmail(email);
    if (!legacyUid) {
      let created = null;
      try {
        created = await provision(sub, email);
      } catch (err) {
        console.error("[link] profile provisioning failed:", err.message || err);
        res.status(200).json({
          linked: false,
          profile: null,
          reason: "could not create a profile — try again in a moment",
        });
        return;
      }
      res.status(200).json({
        linked: !!created,
        profile: created,
        reason: created ? "created" : "could not create a profile — try again",
      });
      return;
    }

    let result;
    try {
      result = await claim(legacyUid, sub);
    } catch (err) {
      if (err.conflict) {
        res.status(409).json({ linked: false, profile: null, reason: "migrated profile claimed by another account" });
        return;
      }
      throw err;
    }

    const profile = await profileByClerk(sub);
    res.status(200).json({
      linked: !!profile,
      profile: profile,
      repointed: (result && result.repointed) || {},
      reason: profile ? "linked" : "claim did not produce a profile",
    });
  } catch (err) {
    const detail = String((err && err.message) || err);
    // PostgREST/SQL text stays in the server log. The browser gets a stable
    // message it can show on the card without learning the schema.
    console.error("[link] failed:", detail);
    res.status(500).json({
      error: "link failed",
      reason: /does not exist|schema cache|not found/i.test(detail)
        ? "your profile could not be opened — reload and try again"
        : "temporary server error — try again in a moment",
    });
  }
};
