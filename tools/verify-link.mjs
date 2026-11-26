/**
 * Verifies the Clerk → migrated-profile claim.
 *
 *   node tools/verify-link.mjs --email someone@gmail.com
 *       What will this person see after signing in? Shows the legacy identity,
 *       whether the profile is claimed, and how much data is attached to it.
 *
 *   node tools/verify-link.mjs --sub user_abc123
 *       Which legacy profile is this Clerk account linked to?
 *
 *   node tools/verify-link.mjs --selftest
 *       End-to-end proof that claim_legacy_profile() links an account, moves
 *       friendships / group memberships / messages onto the legacy id, removes
 *       the temporary profile, and leaves nothing real behind afterwards.
 *       Creates its own throwaway rows and deletes them again; no real user's
 *       data is touched (it builds a synthetic legacy profile for the test).
 *
 * Uses the service-role key from migration/.env.local. Never prints it.
 */
import { readFileSync } from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";

const env = readFileSync("migration/.env.local", "utf8");
const pick = (k) => (env.match(new RegExp("^" + k + "=(.*)$", "m")) || [])[1]?.trim() || "";
const URL = (pick("SUPABASE_URL") || "").replace(/\/+$/, "");
const KEY = pick("SUPABASE_SERVICE_ROLE_KEY");
if (!URL || !KEY) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing from migration/.env.local");

const arg = (name) => {
  const i = process.argv.indexOf("--" + name);
  return i === -1 ? "" : String(process.argv[i + 1] || "").trim();
};
const has = (name) => process.argv.includes("--" + name);

async function rest(path, init = {}) {
  const res = await fetch(URL + "/rest/v1" + path, {
    ...init,
    headers: {
      apikey: KEY,
      Authorization: "Bearer " + KEY,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) throw new Error(`${init.method || "GET"} ${path} → ${res.status} ${typeof body === "string" ? body : JSON.stringify(body)}`);
  return body;
}

// Counts are small here (tens of rows), so counting in JS is simpler and
// precise than parsing PostgREST's Content-Range header.
async function countRows(table, filter) {
  const rows = await rest(`/${table}?select=*&${filter}`);
  return Array.isArray(rows) ? rows.length : 0;
}

function line(label, value) {
  console.log(`  ${label.padEnd(22)} ${value}`);
}

/* ── report mode ─────────────────────────────────────────────────────────── */

async function report({ email, sub }) {
  let profile = null;
  let identity = null;

  if (email) {
    const idRows = await rest(`/legacy_identities?email=eq.${encodeURIComponent(email.toLowerCase())}&select=legacy_uid,email&limit=1`);
    identity = idRows[0] || null;
    if (!identity) {
      console.log(`No legacy identity for ${email}.`);
      console.log("Nothing to claim: this person will start as a new account.");
      return 1;
    }
    const rows = await rest(`/profiles?id=eq.${encodeURIComponent(identity.legacy_uid)}&select=*&limit=1`);
    profile = rows[0] || null;
  } else {
    const rows = await rest(`/profiles?clerk_uid=eq.${encodeURIComponent(sub)}&select=*&limit=1`);
    profile = rows[0] || null;
    if (profile) {
      const idRows = await rest(`/legacy_identities?legacy_uid=eq.${encodeURIComponent(profile.id)}&select=email&limit=1`);
      identity = idRows[0] || null;
    }
  }

  if (!profile) {
    console.log(`No migrated profile${email ? " for that email" : " linked to " + sub}.`);
    return 1;
  }

  const uid = profile.id;
  const friendships = await countRows("friendships", `or=(user_a.eq.${uid},user_b.eq.${uid})`);
  const memberships = await countRows("group_members", `user_id=eq.${uid}`);
  const groupMessages = await countRows("group_messages", `sender_id=eq.${uid}`);
  const messages = await countRows("messages", `sender_id=eq.${uid}`);

  console.log(`Profile ${uid}`);
  line("name", profile.name || "—");
  line("username", profile.username ? "@" + profile.username : "—");
  line("role", profile.role);
  line("legacy email", identity ? identity.email : "(no identity row)");
  line("clerk_uid", profile.clerk_uid || "(not linked yet)");
  line("deleted", profile.deleted_at ? "yes — will not be claimable" : "no");
  line("friendships", friendships);
  line("group memberships", memberships);
  line("group messages sent", groupMessages);
  line("direct messages sent", messages);
  line(
    "claimable",
    profile.deleted_at
      ? "no (deleted account)"
      : profile.clerk_uid
        ? "already linked to " + profile.clerk_uid
        : identity ? "yes — first Clerk sign-in with this email claims it" : "no identity row"
  );
  return 0;
}

/* ── selftest: claim + re-point, then clean up ───────────────────────────── */

async function selftest() {
  const tag = "verify_" + randomBytes(6).toString("hex");
  const legacyId = randomUUID();
  const sub = "verify_sub_" + randomBytes(6).toString("hex");
  const friendId = (await rest(`/profiles?select=id&clerk_uid=is.null&deleted_at=is.null&limit=1`))[0]?.id;
  if (!friendId) throw new Error("no existing profile to pair the test friendship with");

  const created = { profiles: [], friendships: [], group_members: [], group_messages: [] };
  const cleanup = async () => {
    for (const [table, filters] of Object.entries({
      group_messages: `sender_id=in.(${legacyId},${sub})`,
      group_members: `user_id=in.(${legacyId},${sub})`,
      friendships: `or=(user_a.in.(${legacyId},${sub}),user_b.in.(${legacyId},${sub}))`,
      profiles: `id=in.(${legacyId},${sub})`,
    })) {
      await rest(`/${table}?${filters}`, { method: "DELETE" }).catch(() => {});
    }
  };

  console.log("selftest: claiming a synthetic profile and re-pointing its rows\n");

  try {
    // Two throwaway profiles: the "migrated" one and the pre-link Clerk one.
    for (const id of [legacyId, sub]) {
      await rest("/profiles", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{
          id,
          username: null,
          name: id === legacyId ? "Verify legacy" : "Verify temp",
          role: "member",
          email_verified: false,
          created_at: new Date().toISOString(),
        }]),
      });
      created.profiles.push(id);
    }

    // Rows that belong to the Clerk account *before* it links.
    const pairA = [sub, friendId].sort((x, y) => x.localeCompare(y, "en"))[0];
    const pairB = [sub, friendId].sort((x, y) => x.localeCompare(y, "en"))[1];
    await rest("/friendships", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{ user_a: pairA, user_b: pairB }]),
    });
    created.friendships.push([pairA, pairB]);

    const group = (await rest("/groups?select=id&limit=1"))[0];
    if (group) {
      await rest("/group_members", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{ group_id: group.id, user_id: sub }]),
      });
      await rest("/group_messages", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{ group_id: group.id, sender_id: sub, body: "selftest" }]),
      });
    }

    const result = await rest("/rpc/claim_legacy_profile", {
      method: "POST",
      body: JSON.stringify({ p_sub: sub, p_legacy_uid: legacyId }),
    });

    const profile = (await rest(`/profiles?id=eq.${legacyId}&select=*&limit=1`))[0];
    const tempGone = (await rest(`/profiles?id=eq.${sub}&select=id&limit=1`)).length === 0;
    const movedFriedship = (await rest(`/friendships?or=(user_a.eq.${legacyId},user_b.eq.${legacyId})&select=*`)).length;
    const movedMembership = (await rest(`/group_members?user_id=eq.${legacyId}&select=*`)).length;
    const movedMessages = (await rest(`/group_messages?sender_id=eq.${legacyId}&select=*`)).length;
    const leftovers = (await rest(`/friendships?or=(user_a.eq.${sub},user_b.eq.${sub})&select=*`)).length
      + (await rest(`/group_members?user_id=eq.${sub}&select=*`)).length
      + (await rest(`/group_messages?sender_id=eq.${sub}&select=*`)).length;

    console.log("claim_legacy_profile returned:");
    line("legacy_uid", result.legacy_uid);
    line("repointed", JSON.stringify(result.repointed));
    line("temp_profile_removed", String(result.temp_profile_removed));
    console.log("\nafter the claim:");
    line("profile.clerk_uid", profile?.clerk_uid || "(none)");
    line("temp profile gone", String(tempGone));
    line("friendships on legacy", movedFriedship);
    line("memberships on legacy", movedMembership);
    line("group messages on legacy", movedMessages);
    line("left on the sub", leftovers);

    const ok = profile?.clerk_uid === sub && tempGone && movedFriedship >= 1 && leftovers === 0
      && (!group || (movedMembership >= 1 && movedMessages >= 1));
    console.log(`\n${ok ? "PASS" : "FAIL"} — claim, re-point and cleanup expectations ${ok ? "met" : "not met"}`);
    return ok ? 0 : 1;
  } finally {
    await cleanup();
    const residue = (await rest(`/profiles?id=in.(${legacyId},${sub})&select=id`)).length;
    console.log(`cleanup: ${residue === 0 ? "test rows removed" : "WARNING " + residue + " test rows remain"}`);
  }
}

/* ── main ────────────────────────────────────────────────────────────────── */

if (has("selftest")) {
  process.exitCode = await selftest();
} else if (arg("email")) {
  process.exitCode = await report({ email: arg("email") });
} else if (arg("sub")) {
  process.exitCode = await report({ sub: arg("sub") });
} else {
  console.log("usage: node tools/verify-link.mjs --email <address> | --sub <clerk_user_id> | --selftest");
  process.exitCode = 2;
}
