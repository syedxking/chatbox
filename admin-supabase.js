/* Admin console on the default stack: Clerk session + Supabase profile.
 *
 * The Firebase console (admin.js) stays for tabs opened with
 * ?auth=firebase&data=firebase. admin-boot.js picks between them.
 *
 * Everything here goes through the signed-in Clerk session: /api/link resolves
 * the profile row, and PostgREST applies the row-level security policies in
 * migration/supabase. An account whose role is not owner/admin never sees the
 * panel. Only an owner may change a role or moderate another account — that is
 * what the UPDATE/DELETE policies allow, so the UI does not offer actions the
 * database would silently drop.
 */

const $ = (id) => document.getElementById(id);
/* Quotes are escaped too: several call sites interpolate vendor text (monitor
   names, e-mail addresses) inside attribute values, where `textContent` alone
   leaves a `"` free to end the attribute. */
const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

let me = null;
let supabase = null;
let allUsers = [];
let announcementRows = [];
let selectedUser = null;
let deleteTargetUser = null;
let moderationMode = null;
let moderationTargetUser = null;
let refreshTimer = null;
let unsubRole = null;

function showToast(message, type = "error") {
  let toast = $("adminToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "adminToast";
    toast.className = "admin-toast";
    document.body.appendChild(toast);
  }
  toast.className = `admin-toast ${type}`;
  toast.textContent = message;
  clearTimeout(showToast.timer);
  requestAnimationFrame(() => toast.classList.add("show"));
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 6500);
}

function setLiveBadge(ok, detail = "") {
  const el = document.querySelector(".live");
  if (!el) return;
  el.innerHTML = ok
    ? "<i></i> Supabase connected"
    : '<i class="dot-error"></i> Data error';
  if (detail) el.title = detail;
}

function fail(message) {
  $("loading")?.classList.add("hidden");
  $("adminApp")?.classList.add("hidden");
  const denied = $("denied");
  if (denied) {
    denied.classList.remove("hidden");
    const p = denied.querySelector("p");
    if (p && message) p.textContent = message;
  }
}

function dbError(error, action) {
  const msg = String((error && error.message) || error || "Unknown error");
  if (/row-level security|permission denied/i.test(msg)) {
    return `${action}: your role is not allowed to do that.`;
  }
  if (/does not exist|schema cache|42703/i.test(msg)) {
    return `${action}: the database is missing a table or column. Run the pending Supabase migrations (12 adds the admin report/suspension fields).`;
  }
  if (/JWT|token|unauthorized/i.test(msg)) {
    return `${action}: the session expired. Reload and sign in again.`;
  }
  return `${action}: ${msg}`;
}

/* ── Views ───────────────────────────────────────────────── */

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  const view = $(`${name}View`);
  if (view) view.classList.remove("hidden");
  document.querySelectorAll(".side-link").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  const title = $("pageTitle");
  if (title) title.textContent = name[0].toUpperCase() + name.slice(1);
  if (name === "operations") { runOpsChecks().catch(() => {}); renderOpsSystem(); }
  if (name === "monitor") runMonitor().catch(() => {});
  if (name === "chatter") chatterRefreshPulse();
  /* Reports and security events are written while this console sits open, so
     reopening the tab has to refetch them — boot() reads them only once. */
  if (name === "reports") loadReports().catch(() => {});
  if (name === "security") loadSecurity().catch(() => {});
}

document.querySelectorAll(".side-link").forEach((btn) => (btn.onclick = () => showView(btn.dataset.view)));
document.querySelectorAll("[data-go]").forEach((btn) => (btn.onclick = () => showView(btn.dataset.go)));
$("backBtn").onclick = $("chatBtn").onclick = () => (location.href = "chat.html");
$("logoutBtn").onclick = async () => {
  try { await window.ChatBoxAuth.signOut(); } catch (_) {}
  location.href = "index.html";
};

/* ── Users ───────────────────────────────────────────────── */

function isBanned(u) { return Boolean(u && (u.banned === true || u.blocked === true)); }

/* Head-only row count, shared by the monitor and the profile panel. */
async function monitorCount(table, build) {
  let query = supabase.from(table).select("id", { count: "exact", head: true });
  if (build) query = build(query);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}
function isOwnerMe() { return String(me && me.role).toLowerCase() === "owner"; }

function suspensionUntilMs(user) {
  const raw = user && user.suspended_until;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/* A suspension with a past deadline is over even if the boolean is still set;
   the app's restriction guard uses the same rule. */
function isSuspendedNow(user) {
  if (!user || user.suspended !== true) return false;
  const until = suspensionUntilMs(user);
  return !until || until > Date.now();
}

function displayName(u) {
  const username = String(u.username || "").replace(/^@+/, "").trim();
  const name = String(u.name || "").trim();
  if (username) return username;
  if (name) return name;
  if (u.email) return String(u.email).split("@")[0];
  return "User";
}

function isProtected(u) {
  if (!u) return true;
  if (u.id === me?.id) return true;
  return String(u.role || "").toLowerCase() === "owner";
}

function timeMs(value) {
  const n = value ? new Date(value).getTime() : 0;
  return Number.isFinite(n) ? n : 0;
}

async function refreshUsers() {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;

  const now = Date.now();
  allUsers = (data || []).map((row) => ({
    ...row,
    online: row.online === true && timeMs(row.last_seen) >= now - 90000,
  }));

  const dayAgo = now - 24 * 60 * 60 * 1000;
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
  $("totalUsers").textContent = allUsers.length;
  $("onlineUsers").textContent = allUsers.filter((u) => u.online).length;
  if ($("online24h")) {
    $("online24h").textContent = allUsers.filter((u) => u.online || timeMs(u.last_seen) >= dayAgo).length;
  }
  $("verifiedUsers").textContent = allUsers.filter((u) => u.email_verified === true).length;
  $("unverifiedUsers").textContent = allUsers.filter((u) => u.email_verified !== true).length;
  if ($("bannedUsers")) $("bannedUsers").textContent = allUsers.filter(isBanned).length;
  if ($("newUsers7d")) $("newUsers7d").textContent = allUsers.filter((u) => timeMs(u.created_at) >= weekAgo).length;
  setLiveBadge(true);
  renderUsers();
}

function renderUsers() {
  const term = String($("userSearch").value || "").toLowerCase();
  const rows = allUsers.filter((u) =>
    [u.name, u.username, u.email].some((v) => String(v || "").toLowerCase().includes(term))
  );
  $("usersTable").innerHTML = rows.map((u) => {
    const role = String(u.role || "").toLowerCase();
    const label = displayName(u);
    const uname = String(u.username || "").replace(/^@+/, "");
    const secondary = uname && label.toLowerCase() !== uname.toLowerCase() ? `<small class="table-sub">@${esc(uname)}</small>` : "";
    const roleTag = role === "owner"
      ? '<span class="role-badge owner">OWNER</span>'
      : role === "admin" ? '<span class="role-badge admin">ADMIN</span>' : "";
    const suspended = isSuspendedNow(u);
    const suspendedUntil = suspensionUntilMs(u);
    const status = isBanned(u)
      ? '<span class="status blocked">● Banned</span>'
      : suspended ? `<span class="status suspended">● Suspended${suspendedUntil ? ` · ${Math.max(1, Math.ceil((suspendedUntil - Date.now()) / 86400000))}d` : ""}</span>`
        : `<span class="status ${u.online ? "online" : "offline"}">${u.online ? "● Online" : "○ Offline"}</span>`;
    const joined = u.created_at ? new Date(u.created_at).toLocaleDateString() : "—";
    const roleSelect = isOwnerMe()
      ? `<select class="small-btn role-select" data-role-select="${esc(u.id)}" title="Change role">
          <option value="member"${role === "member" ? " selected" : ""}>Member</option>
          <option value="admin"${role === "admin" ? " selected" : ""}>Admin</option>
          <option value="owner"${role === "owner" ? " selected" : ""}>Owner</option>
        </select>`
      : "";
    const self = isProtected(u);
    const actions = self
      ? '<span class="muted">Protected</span>'
      : `<button class="small-btn warn-btn" data-warn-user="${esc(u.id)}">Warn</button>
         <button class="small-btn ${suspended ? "restore-btn" : "suspend-btn"}" data-suspend="${esc(u.id)}">${suspended ? "Unsuspend" : "Suspend"}</button>
         <button class="small-btn ${isBanned(u) ? "restore-btn" : "block-btn"}" data-ban-user="${esc(u.id)}">${isBanned(u) ? "Unban" : "Ban"}</button>
         ${isOwnerMe() ? `<button class="small-btn danger-btn" data-delete-user="${esc(u.id)}">Delete</button>` : ""}`;

    return `<tr>
      <td><div class="user-cell"><div class="user-avatar">${esc((label || "U").charAt(0).toUpperCase())}</div><div><b>${esc(label)}</b>${roleTag}${secondary}</div></div></td>
      <td>${esc(u.email || "—")}</td>
      <td><span class="verification-badge ${u.email_verified ? "verified" : "unverified"}">${u.email_verified ? "✓ Verified" : "! Unverified"}</span></td>
      <td>${status}</td><td>${esc(joined)}</td>
      <td><div class="user-actions"><button class="small-btn" data-profile="${esc(u.id)}">View</button>${roleSelect}${actions}</div></td>
    </tr>`;
  }).join("") || '<tr><td colspan="6" class="muted">No users found.</td></tr>';
}

$("userSearch").oninput = renderUsers;

function openProfile(user) {
  selectedUser = user;
  $("profileTitle").textContent = displayName(user);
  const role = String(user.role || "").toLowerCase();
  const roleCell = role === "owner"
    ? '<span class="role-badge owner">OWNER</span>'
    : role === "admin" ? '<span class="role-badge admin">ADMIN</span>' : '<span class="muted">Member</span>';
  $("profileDetails").innerHTML = `<div class="profile-row"><b>Email</b><span>${esc(user.email || "—")}</span></div>
    <div class="profile-row"><b>Role</b><span>${roleCell}</span></div>
    <div class="profile-row"><b>Email verified</b><span>${user.email_verified === true ? "✓ Verified" : "! Not verified"}</span></div>
    <div class="profile-row"><b>Account access</b><span>${isBanned(user) ? "Banned" : isSuspendedNow(user) ? `Suspended${suspensionUntilMs(user) ? ` until ${esc(new Date(suspensionUntilMs(user)).toLocaleString())}` : ""}` : "Active"}</span></div>
    <div class="profile-row"><b>Status</b><span>${isBanned(user) ? "Banned" : isSuspendedNow(user) ? "Suspended" : user.online ? "Online" : "Offline"}</span></div>
    <div class="profile-row"><b>Moderation note</b><span>${esc(user.ban_reason || user.suspension_reason || "—")}</span></div>
    <div class="profile-row"><b>Warnings</b><span id="profileWarningCount">…</span></div>
    <div class="profile-row"><b>Username</b><span>${user.username ? "@" + esc(user.username) : "—"}</span></div>
    <div class="profile-row"><b>Bio</b><span>${esc(user.bio || "—")}</span></div>
    <div class="profile-row"><b>Website</b><span>${esc(user.website || "—")}</span></div>
    <div class="profile-row"><b>UID</b><code>${esc(user.id)}</code></div>`;

  const self = isProtected(user);
  $("modalWarnBtn").disabled = self;
  $("modalSuspendBtn").disabled = self;
  $("modalBanBtn").disabled = self;
  $("modalDeleteBtn").disabled = self || !isOwnerMe();
  $("modalSuspendBtn").textContent = isSuspendedNow(user) ? "Unsuspend user" : "Suspend user";
  $("modalBanBtn").textContent = isBanned(user) ? "Unban user" : "Ban user";
  $("profileModal").classList.remove("hidden");

  const warnCount = $("profileWarningCount");
  if (warnCount) {
    monitorCount("warnings", (q) => q.eq("user_id", user.id))
      .then((count) => { warnCount.textContent = count ? `${count} sent` : "None"; })
      .catch(() => { warnCount.textContent = "—"; });
  }
}

function closeProfile() {
  $("profileModal").classList.add("hidden");
  selectedUser = null;
}

$("closeProfileBtn").onclick = closeProfile;

async function updateProfile(uid, patch, action, fallback) {
  const run = (body) => supabase.from("profiles").update(body).eq("id", uid).select("id");
  let { data, error } = await run(patch);
  /* Migration 12 adds the moderation columns. Until it is applied, keep the
     boolean actions working instead of failing the whole update on 42703. */
  if (error && fallback && /42703|does not exist|schema cache/i.test(error.message || "")) {
    ({ data, error } = await run(fallback));
    if (!error) showToast("Saved without the new moderation fields — run migration 12.", "error");
  }
  if (error) throw new Error(dbError(error, action));
  if (!data || !data.length) {
    throw new Error(`${action}: the database did not change any row. Only moderation fields can be changed on another account.`);
  }
}

async function setSuspended(uid, value, days = 7, reason = "") {
  const user = allUsers.find((x) => x.id === uid);
  if (!user || isProtected(user)) return;
  const length = Math.min(3650, Math.max(1, Math.floor(Number(days) || 7)));
  const patch = value
    ? {
        suspended: true,
        suspended_until: new Date(Date.now() + length * 86400000).toISOString(),
        suspension_reason: String(reason || "").slice(0, 140),
        suspended_at: new Date().toISOString(),
        suspended_by: me.id,
      }
    : { suspended: false, suspended_until: null, suspension_reason: "", suspended_at: null, suspended_by: null };
  await updateProfile(uid, patch, value ? "Suspend account" : "Unsuspend account", { suspended: value });
  await refreshUsers();
  if (selectedUser?.id === uid) {
    const next = allUsers.find((x) => x.id === uid);
    if (next) openProfile(next);
  }
  showToast(value ? `Account suspended for ${length} day${length === 1 ? "" : "s"}.` : "Account unsuspended.", "success");
}

async function setBanned(uid, value, reason = "") {
  const user = allUsers.find((x) => x.id === uid);
  if (!user || isProtected(user)) return;
  const patch = value
    ? { banned: true, blocked: true, ban_reason: String(reason || "").slice(0, 140), suspended: false, suspended_until: null }
    : { banned: false, blocked: false, ban_reason: "" };
  await updateProfile(uid, patch, value ? "Ban account" : "Unban account", { banned: value, blocked: value });
  await refreshUsers();
  if (selectedUser?.id === uid) {
    const next = allUsers.find((x) => x.id === uid);
    if (next) openProfile(next);
  }
  showToast(value ? "Account banned permanently." : "Account unbanned.", "success");
}

async function sendWarning(uid, message, reason) {
  const user = allUsers.find((x) => x.id === uid);
  if (!user || isProtected(user)) return;
  const { error } = await supabase.from("warnings").insert({
    user_id: uid,
    message: String(message || "").slice(0, 500),
    reason: String(reason || "").slice(0, 140),
    issued_by: me.id,
    issued_by_email: me.email || "",
    status: "unread",
  });
  if (error) throw new Error(dbError(error, "Send warning"));
}

async function setUserRole(uid, role) {
  const next = role === "owner" || role === "admin" ? role : "member";
  const user = allUsers.find((x) => x.id === uid);
  if (!user) return;
  if (next === "owner") {
    const isSelf = uid === me.id;
    const ownerCount = allUsers.filter((u) => String(u.role || "").toLowerCase() === "owner").length;
    if (!isSelf && ownerCount >= 3) {
      showToast("Owner seats full — demote one owner first.", "error");
      renderUsers();
      return;
    }
  }
  try {
    await updateProfile(uid, { role: next }, "Role change");
    showToast(next === "member" ? "Role set to Member." : next === "admin" ? "Promoted to Admin." : "Owner role assigned.", "success");
  } catch (error) {
    showToast(error.message, "error");
  }
  await refreshUsers();
}

$("usersTable").addEventListener("change", async (e) => {
  const select = e.target.closest("select[data-role-select]");
  if (select) await setUserRole(select.dataset.roleSelect, select.value);
});

$("usersTable").addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  try {
    if (btn.dataset.profile) openProfile(allUsers.find((x) => x.id === btn.dataset.profile));
    else if (btn.dataset.warnUser) openModeration("warn", btn.dataset.warnUser);
    else if (btn.dataset.suspend) {
      const user = allUsers.find((x) => x.id === btn.dataset.suspend);
      if (isSuspendedNow(user)) await setSuspended(user.id, false);
      else openModeration("suspend", user.id);
    } else if (btn.dataset.banUser) {
      const user = allUsers.find((x) => x.id === btn.dataset.banUser);
      if (isBanned(user)) await setBanned(user.id, false);
      else openModeration("ban", user.id);
    } else if (btn.dataset.deleteUser) {
      openDeleteConfirmation(btn.dataset.deleteUser);
    }
  } catch (error) {
    showToast(error.message, "error");
  }
});

/* ── Moderation dialogs ──────────────────────────────────── */

function openModeration(mode, uid) {
  const user = allUsers.find((x) => x.id === uid);
  if (!user || isProtected(user)) return;
  moderationMode = mode;
  moderationTargetUser = user;
  const isWarn = mode === "warn";
  const isSuspend = mode === "suspend";
  $("moderationTitle").textContent = isWarn ? "Send a warning" : isSuspend ? "Suspend account" : "Ban account permanently";
  $("moderationEyebrow").textContent = isWarn ? "WARNING" : isSuspend ? "TEMPORARY ACTION" : "PERMANENT ACTION";
  $("moderationDesc").textContent = isWarn
    ? "They see this message the next time the app checks their profile."
    : isSuspend
      ? "Access is locked for the number of days below, then restored automatically. An admin can lift it sooner."
      : "Access is removed until you unban them. Their profile and messages are kept.";
  $("moderationTarget").innerHTML = `<div class="delete-target-avatar">${esc((displayName(user) || "U").charAt(0).toUpperCase())}</div><div><strong>${esc(displayName(user))}</strong><span>${esc(user.email || "")}</span></div>`;
  $("moderationDaysRow").classList.toggle("hidden", !isSuspend);
  if (isSuspend && $("moderationDays")) $("moderationDays").value = "7";
  $("moderationMessageRow").classList.toggle("hidden", !isWarn);
  $("moderationReason").value = "";
  $("moderationMessage").value = "";
  $("moderationConfirm").textContent = isWarn ? "Send warning" : isSuspend ? "Suspend user" : "Ban user";
  $("moderationConfirm").className = mode === "ban" ? "danger-btn" : "primary";
  $("moderationModal").classList.remove("hidden");
  setTimeout(() => (isWarn ? $("moderationMessage") : $("moderationReason")).focus(), 60);
}

function closeModeration() {
  $("moderationModal")?.classList.add("hidden");
  moderationMode = null;
  moderationTargetUser = null;
}

async function submitModeration() {
  const user = moderationTargetUser;
  const mode = moderationMode;
  if (!user) return;
  const reason = $("moderationReason").value.trim().slice(0, 140);
  const btn = $("moderationConfirm");
  btn.disabled = true;
  try {
    if (mode === "warn") {
      const message = $("moderationMessage").value.trim();
      if (message.length < 3) {
        showToast("Write the warning message first.", "error");
        $("moderationMessage").focus();
        return;
      }
      await sendWarning(user.id, message, reason);
      closeModeration();
      showToast("Warning sent.", "success");
    } else if (mode === "suspend") {
      const days = Math.floor(Number($("moderationDays").value));
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        showToast("Enter a duration between 1 and 3650 days.", "error");
        return;
      }
      await setSuspended(user.id, true, days, reason);
      closeModeration();
    } else if (mode === "ban") {
      await setBanned(user.id, true, reason);
      closeModeration();
    }
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    btn.disabled = false;
  }
}

$("moderationCancel")?.addEventListener("click", closeModeration);
$("closeModerationBtn")?.addEventListener("click", closeModeration);
$("moderationConfirm")?.addEventListener("click", () => submitModeration().catch(() => {}));
$("moderationModal")?.addEventListener("click", (e) => { if (e.target.id === "moderationModal") closeModeration(); });
$("modalWarnBtn").onclick = () => selectedUser && openModeration("warn", selectedUser.id);
$("modalSuspendBtn").onclick = async () => {
  if (!selectedUser) return;
  try { await setSuspended(selectedUser.id, !isSuspendedNow(selectedUser)); } catch (e) { showToast(e.message, "error"); }
};
$("modalBanBtn").onclick = async () => {
  if (!selectedUser) return;
  try {
    if (isBanned(selectedUser)) await setBanned(selectedUser.id, false);
    else openModeration("ban", selectedUser.id);
  } catch (e) { showToast(e.message, "error"); }
};

/* ── Delete ──────────────────────────────────────────────── */

function openDeleteConfirmation(uid) {
  const user = allUsers.find((x) => x.id === uid);
  if (!user || isProtected(user) || !isOwnerMe()) return;
  deleteTargetUser = user;
  $("deleteTarget").innerHTML = `<div class="delete-target-avatar">${esc((displayName(user) || "U").charAt(0).toUpperCase())}</div><div><strong>${esc(displayName(user))}</strong><span>${esc(user.email || "")}</span></div>`;
  $("deleteModal")?.classList.remove("hidden");
}

function closeDeleteConfirmation() {
  $("deleteModal")?.classList.add("hidden");
  deleteTargetUser = null;
}

async function confirmDeleteUser() {
  const user = deleteTargetUser;
  if (!user) return;
  const btn = $("confirmDeleteBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Deleting…"; }
  try {
    const { error } = await supabase.from("profiles").delete().eq("id", user.id);
    if (error) throw new Error(dbError(error, "Delete account"));
    closeDeleteConfirmation();
    closeProfile();
    showToast("ChatBox profile removed.", "success");
    await refreshUsers();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Delete permanently"; }
  }
}

$("modalDeleteBtn").onclick = () => openDeleteConfirmation(selectedUser?.id);
$("closeDeleteBtn")?.addEventListener("click", closeDeleteConfirmation);
$("cancelDeleteBtn")?.addEventListener("click", closeDeleteConfirmation);
$("confirmDeleteBtn")?.addEventListener("click", () => confirmDeleteUser().catch(() => {}));
$("deleteModal")?.addEventListener("click", (e) => { if (e.target.id === "deleteModal") closeDeleteConfirmation(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeModeration();
  closeDeleteConfirmation();
  if (!$("profileModal")?.classList.contains("hidden")) closeProfile();
});

/* ── Announcements ───────────────────────────────────────── */

const TARGET_LABELS = { all: "Everyone", new7: "New members (7d)", verified: "Verified users", inactive14: "Inactive 14d+" };

function renderAnnouncements() {
  const term = String($("announcementSearch")?.value || "").trim().toLowerCase();
  const items = announcementRows.filter((x) => {
    if (!term) return true;
    return [x.title, x.body, x.created_by_name, x.created_by_email].some((v) => String(v || "").toLowerCase().includes(term));
  });
  if ($("announcementCount")) $("announcementCount").textContent = items.length + " shown";
  $("announcementList").innerHTML = items.map((x) => {
    const when = x.created_at ? new Date(x.created_at).toLocaleString() : "Just now";
    const by = x.created_by_name || (x.created_by_email ? String(x.created_by_email).split("@")[0] : "") || "Admin";
    return `<article class="announcement-admin"><button class="delete-btn" data-delete="${esc(x.id)}">Delete</button><strong>${esc(x.title || "Announcement")}</strong> <span class="report-status">${esc(TARGET_LABELS[x.target] || x.target || "Everyone")}</span><p>${esc(x.body || "")}</p><small>${esc(when)} · by ${esc(by)}</small></article>`;
  }).join("") || '<div class="muted">No announcements found.</div>';

  document.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm("Delete this announcement?")) return;
      const { error } = await supabase.from("announcements").delete().eq("id", btn.dataset.delete);
      if (error) showToast(dbError(error, "Delete announcement"), "error");
      else { showToast("Announcement deleted.", "success"); loadAnnouncements().catch(() => {}); }
    };
  });
}

async function loadAnnouncements() {
  if ($("announcementList")) $("announcementList").innerHTML = '<div class="muted">Loading…</div>';
  const { data, error } = await supabase.from("announcements").select("*").order("created_at", { ascending: false });
  if (error) {
    if ($("announcementList")) $("announcementList").innerHTML = `<div class="muted">${esc(dbError(error, "Load announcements"))}</div>`;
    return;
  }
  announcementRows = data || [];
  if ($("totalAnnouncements")) $("totalAnnouncements").textContent = announcementRows.length;
  renderAnnouncements();
}

$("announcementSearch")?.addEventListener("input", renderAnnouncements);
$("announcementTemplate")?.addEventListener("change", (e) => {
  const templates = {
    welcome: { title: "Welcome to ChatBox", body: "Welcome to ChatBox! Set up your profile, add friends, and start chatting. Check Updates for new features and community news." },
    feature: { title: "New feature update", body: "We just shipped a new update in ChatBox. Open the app to try it out, and let us know what you think." },
    maintenance: { title: "Maintenance notice", body: "ChatBox may be briefly unavailable for maintenance. We'll keep this update posted with the latest status." },
    safety: { title: "Community & safety reminder", body: "Please keep ChatBox respectful. Do not share passwords or sensitive info, and use Report if you see harmful behavior." },
  };
  const value = templates[e.target.value];
  if (!value) return;
  if ($("announcementTitle") && !$("announcementTitle").value.trim()) $("announcementTitle").value = value.title;
  if ($("announcementBody") && !$("announcementBody").value.trim()) $("announcementBody").value = value.body;
  e.target.value = "";
});

$("announcementForm").onsubmit = async (e) => {
  e.preventDefault();
  const title = $("announcementTitle").value.trim();
  const body = $("announcementBody").value.trim();
  if (!title || !body) return;
  const btn = $("publishBtn");
  const msg = $("formMessage");
  btn.disabled = true;
  msg.textContent = "";
  try {
    const { error } = await supabase.from("announcements").insert({
      title,
      body,
      target: $("announcementTarget")?.value || "all",
      status: "published",
      created_by: me.id,
      created_by_email: me.email || "",
      created_by_name: me.name || me.username || "Admin",
    });
    if (error) throw new Error(dbError(error, "Publish announcement"));
    $("announcementForm").reset();
    msg.textContent = "Published successfully.";
    showToast(msg.textContent, "success");
    await loadAnnouncements();
  } catch (error) {
    msg.textContent = error.message;
    showToast(error.message, "error");
  } finally {
    btn.disabled = false;
  }
};

/* ── Reports ─────────────────────────────────────────────── */

async function loadReports() {
  const table = $("reportsTable");
  if (table) table.innerHTML = '<tr><td colspan="5" class="muted table-empty">Loading reports…</td></tr>';
  const { data, error } = await supabase.from("reports").select("*").order("created_at", { ascending: false });
  if (error) {
    if (table) table.innerHTML = `<tr><td colspan="5" class="muted">${esc(dbError(error, "Load reports"))}</td></tr>`;
    return;
  }
  const rows = data || [];
  const openCount = rows.filter((r) => String(r.status || "open") !== "closed").length;
  if ($("openReports")) $("openReports").textContent = openCount;
  if (!rows.length) {
    table.innerHTML = `<tr><td colspan="5"><div class="reports-empty"><div class="reports-empty-icon">⚑</div><strong>No reports yet</strong><p>When users report others, they will appear here for review.</p></div></td></tr>`;
    return;
  }
  const byId = new Map(allUsers.map((u) => [u.id, u]));
  table.innerHTML = rows.map((r) => {
    const target = byId.get(r.target_id);
    const label = target ? displayName(target) : String(r.target_id || "Unknown user").slice(0, 12) + "…";
    const isClosed = String(r.status || "open") === "closed";
    return `<tr>
      <td><div class="report-user-cell"><div class="report-user-avatar">${esc(label.charAt(0).toUpperCase())}</div><div><span class="report-user-name">${esc(label)}</span><span class="report-user-email">${esc(target?.email || "")}</span></div></div></td>
      <td><span class="report-pill ${isClosed ? "closed" : "open"}">${isClosed ? "Closed" : "Open"}</span></td>
      <td><span class="report-reason" title="${esc(r.reason || "")}">${esc(r.reason || "—")}</span></td>
      <td><span class="report-date">${esc(r.created_at ? new Date(r.created_at).toLocaleString() : "Just now")}</span></td>
      <td>${isClosed
        ? '<span class="muted muted-xs">Resolved</span>'
        : `<button class="report-close-btn" data-close-report="${esc(r.id)}">Close report</button>`}</td>
    </tr>`;
  }).join("");
}

$("reportsTable")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-close-report]");
  if (!btn) return;
  btn.disabled = true;
  btn.textContent = "Closing…";
  const { data, error } = await supabase
    .from("reports")
    .update({ status: "closed", closed_at: new Date().toISOString(), closed_by: me.id })
    .eq("id", btn.dataset.closeReport)
    .select("id");
  if (error) {
    showToast(dbError(error, "Close report"), "error");
    btn.disabled = false;
    btn.textContent = "Close report";
    return;
  }
  if (!data || !data.length) {
    // RLS silently filtered the row: the UPDATE policy from migration 12 is
    // not applied yet.
    showToast("Report was not updated — run migration 12 to add the admin report policy.", "error");
    btn.disabled = false;
    btn.textContent = "Close report";
    return;
  }
  showToast("Report closed.", "success");
  void loadReports();
});

/* ── Security log ────────────────────────────────────────── */

async function loadSecurity() {
  const table = $("securityTable");
  if (!table) return;
  table.innerHTML = '<tr><td colspan="6" class="muted table-empty">Loading security events…</td></tr>';
  const { data, error } = await supabase.from("security_logs").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) {
    table.innerHTML = `<tr><td colspan="6" class="muted">${esc(dbError(error, "Load security log"))}</td></tr>`;
    return;
  }
  if (!data || !data.length) {
    table.innerHTML = `<tr><td colspan="6"><div class="reports-empty"><div class="reports-empty-icon">🛡</div><strong>No security events</strong><p>Blocked right-click / devtools attempts will appear here.</p></div></td></tr>`;
    return;
  }
  table.innerHTML = data.map((x) => {
    const status = String(x.status || "open");
    const user = allUsers.find((u) => u.id === x.uid);
    const who = user ? displayName(user) : `uid ${String(x.uid || "?").slice(0, 10)}…`;
    const label = String(x.type || "event").replace(/_/g, " ");
    return `<tr>
      <td><span class="report-pill ${status === "open" ? "open" : "closed"}">${esc(label)}</span></td>
      <td><span class="report-user-name">${esc(who)}</span></td>
      <td><span class="report-reason" title="${esc(x.detail || "")}">${esc(x.detail || "—")}</span></td>
      <td><span class="report-date">${esc(x.page || "—")}</span></td>
      <td><span class="report-date">${esc(x.created_at ? new Date(x.created_at).toLocaleString() : "Just now")}</span></td>
      <td>${status === "open" ? `<button class="outline-btn" data-sec-resolve="${esc(x.id)}">✓ Handled</button>` : '<span class="report-pill closed">Resolved</span>'}</td>
    </tr>`;
  }).join("");

  table.querySelectorAll("[data-sec-resolve]").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      const { error: updateError } = await supabase
        .from("security_logs")
        .update({ status: "handled", handled_at: new Date().toISOString(), handled_by: me.id })
        .eq("id", btn.dataset.secResolve);
      if (updateError) {
        btn.disabled = false;
        showToast(dbError(updateError, "Update event"), "error");
      } else {
        showToast("Marked as handled.", "success");
        loadSecurity().catch(() => {});
      }
    };
  });
}

$("securityRefreshBtn")?.addEventListener("click", () => loadSecurity().catch(() => {}));

/* ── Operations panel ───────────────────────────────────────
   The six services are read and controlled through /api/ops, which holds the
   vendor keys server-side and verifies this session is an admin. The browser
   never sees a key, and a vendor that has no key yet reports exactly which
   environment variable it needs instead of looking healthy. */

const OPS_PILL = { ok: "live", warn: "attention", err: "error", unconfigured: "not connected" };
let opsRunning = false;
let opsTimer = null;

async function opsRequest(method, body) {
  const token = await window.ChatBoxAuth.token(true);
  if (!token) throw new Error("No session token — sign in again.");
  /* The URL carries a cache buster: an edge or browser cache was serving an
     older report (4 profiles while the database already had 5). */
  const url = "/api/ops" + (method === "GET" ? `?t=${Date.now()}` : "");
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.detail || json.error || `HTTP ${res.status}`);
  return json;
}

function opsCard(svc) {
  const pill = `<span class="ops-pill ${svc.state}">${OPS_PILL[svc.state] || svc.state}</span>`;
  const rows = (svc.items || []).map((item) => `
    <div class="ops-live-row">
      <span>${esc(item.label)}</span>
      <b>${esc(item.value)}</b>
      ${item.action ? `<button class="ops-mini" type="button" data-ops-action="${esc(item.action.id)}" data-ops-svc="${esc(svc.key)}" data-ops-id="${esc(item.action.target || "")}">${esc(item.action.label)}</button>` : ""}
    </div>`).join("");
  const needs = (svc.needs || []).length
    ? `<p class="ops-needs">Add ${svc.needs.map((n) => `<code>${esc(n)}</code>`).join(", ")} in Vercel → Settings → Environment Variables, then redeploy.</p>`
    : "";
  const actions = (svc.actions || []).map((a) => `
    <button class="small-btn${a.confirm ? " danger-btn" : ""}" type="button" data-ops-action="${esc(a.id)}" data-ops-svc="${esc(svc.key)}"${a.confirm ? ' data-ops-confirm="1"' : ""}>${esc(a.label)}</button>`).join("");
  return `<article class="panel ops-card" data-svc="${esc(svc.key)}">
    <div class="panel-head"><div><span class="eyebrow">${esc(svc.role)}</span><h3>${esc(svc.name)}</h3></div>${pill}</div>
    <p class="ops-detail">${esc(svc.summary || "No data returned")}</p>
    ${rows ? `<div class="ops-live">${rows}</div>` : ""}
    ${needs}
    <div class="ops-foot"><a class="ops-link" href="${esc(svc.link)}" target="_blank" rel="noopener noreferrer">Open dashboard ↗</a>
      <span class="ops-actions">${actions}</span></div>
  </article>`;
}

async function runOpsChecks() {
  const grid = $("opsGrid");
  const bar = $("opsVerdictBar");
  if (!grid || opsRunning) return;
  opsRunning = true;
  grid.innerHTML = '<div class="muted">Reading the six services…</div>';
  if (bar) bar.innerHTML = '<span class="ops-pill muted">Connecting…</span>';
  try {
    const data = await opsRequest("GET");
    const services = data.services || [];
    grid.innerHTML = services.map(opsCard).join("");
    const counts = { ok: 0, warn: 0, err: 0, unconfigured: 0 };
    for (const svc of services) counts[svc.state] = (counts[svc.state] || 0) + 1;
    if (bar) {
      /* A service with no key yet is a to-do for the owner, not a fault, so the
         verdict only counts the services that are actually wired up. Counting
         all six read as "five problems" when only one service had a real
         state. */
      const connected = Math.max(0, services.length - counts.unconfigured);
      const tone = counts.err ? "err" : counts.warn ? "warn" : counts.ok ? "ok" : "muted";
      const healthy = connected
        ? `${counts.ok} of ${connected} connected service${connected === 1 ? "" : "s"} healthy`
        : "No service connected yet";
      bar.innerHTML = `<span class="ops-pill ${tone}">${healthy}</span>` +
        (counts.warn ? `<span class="ops-pill warn">${counts.warn} need attention</span>` : "") +
        (counts.err ? `<span class="ops-pill err">${counts.err} failing</span>` : "") +
        (counts.unconfigured ? `<span class="ops-pill muted">${counts.unconfigured} not connected</span>` : "") +
        `<span class="ops-time">checked ${new Date(data.checkedAt || Date.now()).toLocaleTimeString()}</span>`;
    }
  } catch (error) {
    grid.innerHTML = `<article class="panel ops-card"><div class="panel-head"><div><span class="eyebrow">OPERATIONS</span><h3>Service data unavailable</h3></div><span class="ops-pill err">error</span></div><p class="ops-detail">${esc(error.message)}</p></article>`;
    if (bar) bar.innerHTML = '<span class="ops-pill err">Could not read the services</span>';
  } finally {
    opsRunning = false;
    /* Live panel: while the Operations view is on screen, re-read the six
       services every 30 s so the numbers move without a manual refresh. */
    clearTimeout(opsTimer);
    opsTimer = setTimeout(() => {
      if (document.visibilityState !== "hidden" && $("opsGrid")?.offsetParent) {
        runOpsChecks().catch(() => {});
      }
    }, 30000);
  }
}

$("opsRefreshBtn")?.addEventListener("click", () => runOpsChecks().catch(() => {}));
$("opsSystemRun")?.addEventListener("click", () => runMonitor().catch(() => {}));
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-ops-action]");
  if (!btn || btn.disabled) return;
  const label = btn.textContent;
  if (btn.dataset.opsConfirm && !window.confirm(`${label}? This changes the live service.`)) return;
  btn.disabled = true;
  btn.textContent = "Working…";
  try {
    const result = await opsRequest("POST", {
      service: btn.dataset.opsSvc,
      action: btn.dataset.opsAction,
      id: btn.dataset.opsId || undefined,
    });
    showToast(result.message || "Done.", "success");
  } catch (error) {
    showToast(`Action failed: ${error.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = label;
    runOpsChecks().catch(() => {});
  }
});

/* ── Boot ────────────────────────────────────────────────── */

async function boot() {
  if (!window.ChatBoxAuth) throw new Error("Sign-in library did not load.");

  const clerk = await window.ChatBoxAuth.init();
  if (!clerk || !window.ChatBoxAuth.user()) {
    location.href = "index.html";
    return;
  }

  const email = window.ChatBoxAuth.user()?.primaryEmailAddress?.emailAddress || "";
  await window.ChatBoxAuth.link(false);
  const profile = window.ChatBoxAuth.profile();
  const role = String((profile && profile.role) || "").toLowerCase();

  if (!profile) {
    const reason = window.ChatBoxAuth.lastReason();
    fail(
      "This sign-in has no usable ChatBox profile yet." +
        (reason ? " " + reason.charAt(0).toUpperCase() + reason.slice(1) + "." : "") +
        " Open the app once, finish sign-in, then come back."
    );
    return;
  }
  if (role !== "owner" && role !== "admin") {
    fail("This account is signed in, but its role is not owner or admin.");
    return;
  }

  me = { ...profile, email };

  supabase = await window.ChatBoxAuth.supabase();
  $("loading").classList.add("hidden");
  $("adminApp").classList.remove("hidden");
  $("adminName").textContent = profile.name || profile.username || "Admin";
  $("adminEmail").textContent = email;
  if ($("adminBannerEmail")) $("adminBannerEmail").textContent = email;
  $("adminAvatar").textContent = String(profile.name || profile.username || "A").charAt(0).toUpperCase();

  // Scheduled announcements have no column on this schema: publish now.
  $("announcementPublishAt")?.closest("label")?.classList.add("hidden");

  // Live demotion: lose the role → leave the panel.
  try {
    unsubRole = supabase
      .channel("admin-role")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${me.id}` }, (payload) => {
        const next = String((payload.new && payload.new.role) || "").toLowerCase();
        if (next !== "owner" && next !== "admin") {
          showToast("Your admin access was revoked — returning to chat.", "error");
          setTimeout(() => location.replace("chat.html"), 1200);
        }
      })
      .subscribe();
  } catch (_) {}

  try {
    await refreshUsers();
  } catch (error) {
    const msg = dbError(error, "Load users");
    showToast(msg + " — open DevTools (F12) for details.", "error");
    $("usersTable").innerHTML = `<tr><td colspan="6" class="muted">${esc(msg)}</td></tr>`;
    setLiveBadge(false, msg);
  }

  loadAnnouncements().catch(() => {});
  loadReports().catch(() => {});
  loadSecurity().catch(() => {});

  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.visibilityState === "hidden") return;
    refreshUsers().catch((error) => console.warn("User refresh failed:", error.message));
  }, 60000);
}

window.addEventListener("beforeunload", () => {
  clearInterval(refreshTimer);
  try { unsubRole?.unsubscribe(); } catch (_) {}
});

boot().catch((error) => {
  console.error("Admin boot failed:", error);
  fail((error && error.message) || "The admin console could not start.");
});

/* ── Sentinel monitor (Clerk + Supabase) ──────────────────────
   The console markup has always shipped in admin.html, but the runner read
   Firebase collections, so boot() removed the nav item and the section was
   unreachable. This port reads the current stack — Clerk session, Supabase
   REST and this origin — and keeps the original behaviour: it reports, it
   offers a one-click Fix for what it can repair safely, and it never acts
   on its own. Owner and admin. */

const MONITOR_LOG_LIMIT = 60;
/* The only event types src/core/security.js writes today: the deterrence
   guard's own reports (right-click outside a field, a blocked devtools
   shortcut, the devtools size heuristic). They are ordinary traffic that
   nobody can action, so they must never fail a check. */
const GUARD_NOISE_TYPES = ["right_click", "devtools_shortcut", "devtools_open"];
const MONITOR_HELP = "status · fix · find <user> · warn <user> <message> · suspend <user> <days> [reason] · unsuspend <user> · ban <user> [reason] · unban <user> · reports · users · clear";
const monitorLog = [];
let lastMonitorRun = null;
let monitorFixBusy = false;
let monitorRunning = false;

/* Moderation totals, defined once: a run reports them and a console command
   refreshes them. */
function moderationCounts() {
  return {
    total: allUsers.length,
    banned: allUsers.filter(isBanned).length,
    suspended: allUsers.filter(isSuspendedNow).length,
  };
}

/* Suspensions whose deadline has passed but whose flag is still set. The app's
   restriction guard already treats these as over, so the row should too. */
function expiredSuspensions() {
  return allUsers.filter((u) => u.suspended === true && suspensionUntilMs(u) && suspensionUntilMs(u) <= Date.now());
}

function monitorSay(kind, text) {
  monitorLog.push({ kind, text: String(text ?? ""), at: Date.now() });
  if (monitorLog.length > MONITOR_LOG_LIMIT) monitorLog.shift();
  renderMonitorConsole();
}

function renderMonitorConsole() {
  const box = $("monitorConsole");
  if (!box) return;
  box.innerHTML = monitorLog.length
    ? monitorLog.map((l) =>
        `<div class="monitor-line ${esc(l.kind)}"><span class="monitor-time">${new Date(l.at).toLocaleTimeString()}</span><span>${esc(l.text)}</span></div>`
      ).join("")
    : `<div class="muted">Type <code>help</code> for commands.</div>`;
  box.scrollTop = box.scrollHeight;
}

function renderMonitorCounts(counts) {
  const box = $("monitorCounts");
  if (!box) return;
  box.innerHTML = [
    ["Users", counts.total], ["Banned", counts.banned], ["Suspended", counts.suspended],
    ["Open reports", counts.reports], ["Security events", counts.events],
  ].map(([k, v]) => `<div class="monitor-count"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("");
}

/* The same checks, mirrored into Operations as plain output. Operations
   reports; it never repairs, so no Fix button is passed through. */
function renderOpsSystem() {
  const box = $("opsSystemChecks"), summary = $("opsSystemSummary");
  if (!box) return;
  const run = lastMonitorRun;
  if (!run) {
    box.innerHTML = "";
    if (summary) summary.textContent = "Not run yet — press Run checks to see each result here.";
    return;
  }
  box.innerHTML = run.checks.map((c, i) => monitorRow(c, i, false)).join("");
  if (summary) {
    const verdict = run.ok
      ? "All systems normal"
      : `${run.failures.length} issue${run.failures.length === 1 ? "" : "s"}: ${run.failures.join(", ")}`;
    summary.textContent = `${verdict} · checked ${new Date(run.at).toLocaleTimeString()} · ${run.by || "admin"}`;
  }
}

/* A console command changes the numbers the last run reported, so refresh them
   instead of leaving "Banned 0" on screen right after a ban. */
function monitorRefreshCounts() {
  if (!lastMonitorRun) return;
  lastMonitorRun.counts = { ...lastMonitorRun.counts, ...moderationCounts() };
  renderMonitorCounts(lastMonitorRun.counts);
}

/* The Fix button carries the check's index, not a registry id: the check
   object already holds its own repair. */
function monitorRow(c, index, showFix = true) {
  return `<div class="monitor-check ${c.ok ? "ok" : "bad"}">
    <span class="monitor-dot">${c.ok ? "✓" : "✕"}</span>
    <div class="monitor-check-text"><b>${esc(c.name)}</b><small>${esc(c.detail || "")}</small></div>
    <span class="monitor-ms">${c.ms} ms</span>
    ${showFix && c.fix ? `<button class="monitor-fix-btn" type="button" data-fix="${index}">${c.ok ? "Clean up" : "Fix"}</button>` : ""}
  </div>`;
}

function renderMonitor(run) {
  lastMonitorRun = run;
  const box = $("monitorChecks"), verdict = $("monitorVerdict"), icon = $("monitorIcon"),
        updated = $("monitorUpdated"), fixAll = $("monitorFixAll");
  if (box) box.innerHTML = run.checks.map(monitorRow).join("");
  if (verdict) verdict.textContent = run.ok ? "All systems normal" : `${run.failures.length} issue${run.failures.length === 1 ? "" : "s"} found`;
  if (icon) { icon.textContent = run.ok ? "✓" : "!"; icon.className = "panel-icon " + (run.ok ? "monitor-ok" : "monitor-bad"); }
  if (updated) updated.textContent = `Last run ${new Date(run.at).toLocaleString()} · ${run.by || "admin"}`;
  renderMonitorCounts(run.counts);
  renderOpsSystem();
  const fixable = repairableChecks();
  if (fixAll) {
    fixAll.classList.toggle("hidden", !fixable.length);
    fixAll.textContent = `Fix ${fixable.length} issue${fixable.length === 1 ? "" : "s"}`;
    fixAll.disabled = monitorFixBusy || !fixable.length;
  }
}

/* ── Safe, admin-triggered repairs ─────────────────────────── */

/* One constant per repair; the check that can fail carries it directly. */
const FIX_EXPIRED_SUSPENSIONS = {
  label: "Clear expired suspensions",
  run: async () => {
    const expired = expiredSuspensions();
    if (!expired.length) return "No expired suspensions to clear.";
    for (const u of expired) {
      await updateProfile(u.id, { suspended: false, suspended_until: null, suspension_reason: "" }, "Clear expired suspension");
    }
    await refreshUsers();
    return `Cleared ${expired.length} expired suspension(s).`;
  },
};

/* ── The run ───────────────────────────────────────────────── */

async function runMonitor() {
  if (monitorRunning || !supabase) return;
  monitorRunning = true;
  const btn = $("monitorRunBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Running…"; }
  try {
    const counts = { ...moderationCounts(), reports: 0, events: 0 };
    const checks = [];
    let pageHeaders = null;
    const check = async (name, fn, fix) => {
      const t = performance.now();
      try {
        const detail = await fn();
        checks.push({ name, ok: true, detail: detail || "OK", ms: Math.round(performance.now() - t), fix: null });
      } catch (e) {
        checks.push({ name, ok: false, detail: String(e && e.message ? e.message : e), ms: Math.round(performance.now() - t), fix: fix || null });
      }
    };

    await check("Admin session & role", async () => {
      const user = window.Clerk && window.Clerk.user;
      if (!user) throw new Error("Not signed in to Clerk");
      if (!me) throw new Error("No ChatBox profile for this session");
      const role = String(me.role || "").toLowerCase();
      if (role !== "owner" && role !== "admin") throw new Error(`Role is ${role || "missing"}`);
      return `${me.email || me.username || me.id.slice(0, 8)} · ${role}`;
    });

    await check("Clerk session token", async () => {
      const token = await window.ChatBoxAuth.token(true);
      if (!token) throw new Error("No session token returned");
      return "Token issued";
    });

    await check("Supabase read", async () => {
      const { error } = await supabase.from("profiles").select("id").limit(1);
      if (error) throw error;
      return "profiles reachable";
    });

    /* A real write, not a read wearing a write label. This updates the
       checker's own profile row and demands the row back, so a token that
       authenticates reads but not writes fails here instead of passing. */
    await check("Profile write", async () => {
      const stamp = new Date().toISOString();
      const { data, error } = await supabase
        .from("profiles")
        .update({ last_seen: stamp })
        .eq("id", me.id)
        .select("last_seen");
      if (error) throw error;
      if (!data || !data.length) throw new Error("the update changed no row — writes are blocked");
      return `own row written · ${stamp.slice(11, 19)} UTC`;
    });

    /* One subscribe attempt, bounded on its own: whatever the socket does,
       this resolves within 6 s so a hung channel cannot stall the run. */
    const probeRealtime = (name) => new Promise((resolve) => {
      const channel = supabase.channel(name);
      let done = false;
      let timer = null;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { supabase.removeChannel(channel); } catch (_) {}
        resolve(ok);
      };
      timer = setTimeout(() => finish(false), 6000);
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") finish(true);
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") finish(false);
      });
    });

    /* A socket that is briefly slow to join — a laptop waking up, a flaky
       mobile link, a cold edge — used to redden the whole Sentinel run and
       bury the checks that matter. One retry on a fresh channel separates a
       blip from an outage. The retry is bounded too, so the worst case is
       ~13 s and then an honest failure. */
    await check("Realtime channel", async () => {
      if (await probeRealtime("sentinel-probe")) return "Subscribed";
      await new Promise((resolve) => setTimeout(resolve, 800));
      if (await probeRealtime("sentinel-probe-retry")) return "Subscribed on retry · first attempt timed out";
      throw new Error("Could not join a realtime channel (2 attempts)");
    });

    /* The same bounded retry as the Realtime check, for plain HTTP probes: one
       flaky fetch (a cold edge, a link that just woke up) used to redden the
       whole run. Two attempts 800 ms apart, and the failure still says so. */
    const withRetry = async (fn) => {
      try {
        return await fn(false);
      } catch (first) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        try {
          return await fn(true);
        } catch (second) {
          throw new Error(`${String((second && second.message) || second)} (2 attempts)`);
        }
      }
    };

    await check("Hosting /chat.html", () => withRetry(async (retry) => {
      const t0 = performance.now();
      const r = await fetch(`chat.html?health=${Date.now()}${retry ? "-r" : ""}`, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text();
      if (!/ChatBox/i.test(html)) throw new Error("Unexpected page content");
      pageHeaders = r.headers;
      return `HTTP ${r.status} · ${Math.round(performance.now() - t0)} ms${retry ? " · second attempt" : ""}`;
    }));

    await check("Security headers", async () => {
      if (!pageHeaders) throw new Error("Hosting check did not run");
      const required = ["x-content-type-options", "referrer-policy", "x-frame-options", "permissions-policy"];
      const missing = required.filter((k) => !pageHeaders.get(k));
      if (missing.length) throw new Error(`Missing: ${missing.join(", ")}`);
      const csp = pageHeaders.get("content-security-policy") || "";
      if (/unsafe-inline/.test(csp)) throw new Error("CSP still allows 'unsafe-inline'");
      return required.map((k) => pageHeaders.get(k)).join(" · ");
    });

    await check("App bundle", () => withRetry(async (retry) => {
      const r = await fetch(`dist/core.min.js?health=${Date.now()}${retry ? "-r" : ""}`, { method: "HEAD", cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return `HTTP ${r.status} · bundle reachable${retry ? " · second attempt" : ""}`;
    }));

    /* A passed deadline already ends the restriction (isSuspendedNow agrees
       with the app's guard), so a leftover flag restricts nobody: it is
       housekeeping, and failing the whole run over it made this panel look
       broken while every account was free to chat. */
    await check("Expired suspensions", async () => {
      const expired = expiredSuspensions();
      if (!expired.length) return "None";
      return `${expired.length} expired flag${expired.length === 1 ? "" : "s"} · restriction already lifted`;
    }, FIX_EXPIRED_SUSPENSIONS);

    await check("Reports queue", async () => {
      counts.reports = await monitorCount("reports", (q) => q.eq("status", "open"));
      return `${counts.reports} open`;
    });

    await check("Security events", async () => {
      counts.events = await monitorCount("security_logs", (q) => q.eq("status", "open"));
      if (!counts.events) return "Nothing open";
      /* A recent event is ordinary traffic — the guard logs the moment
         somebody presses F12 or right-clicks a photo. The old rule still
         counted those after 24 h, but a deterrence event is not a moderation
         task: it can never be "handled", so leaving it open for a day made
         the whole run red for normal use. Only a type outside the guard's own
         list, unhandled for a day, is a real incident. */
      const cutoff = new Date(Date.now() - 86400000).toISOString();
      const stale = await monitorCount("security_logs", (q) => q.eq("status", "open").lt("created_at", cutoff));
      const staleGuard = await monitorCount("security_logs", (q) =>
        q.eq("status", "open").lt("created_at", cutoff).in("type", GUARD_NOISE_TYPES)
      );
      const incidents = Math.max(0, stale - staleGuard);
      if (incidents > 0) throw new Error(`${incidents} incident(s) unhandled for over a day — see the Security tab`);
      return `${counts.events} open · guard events from ordinary use, nothing to action`;
    });

    const failures = checks.filter((c) => !c.ok).map((c) => c.name);
    const run = { at: Date.now(), ok: !failures.length, checks, failures, counts, by: me ? (me.username || me.email || "admin") : "admin" };
    renderMonitor(run);
    monitorSay(run.ok ? "ok" : "err", run.ok ? `All ${checks.length} checks passed.` : `${failures.length} issue(s): ${failures.join(", ")}`);
  } finally {
    monitorRunning = false;
    if (btn) { btn.disabled = false; btn.textContent = "Run checks"; }
  }
}

async function runMonitorFix(fix, rerun = true) {
  if (!fix || monitorFixBusy) return;
  monitorFixBusy = true;
  monitorSay("cmd", `Fix: ${fix.label}`);
  try {
    const msg = await fix.run();
    monitorSay("ok", msg || `${fix.label} done.`);
  } catch (e) {
    monitorSay("err", String(e && e.message ? e.message : e));
  } finally {
    monitorFixBusy = false;
    if (rerun) runMonitor().catch(() => {});
  }
}

function repairableChecks() {
  return ((lastMonitorRun && lastMonitorRun.checks) || []).filter((c) => !c.ok && c.fix);
}

async function fixAllMonitorIssues() {
  const fixes = [...new Set(repairableChecks().map((c) => c.fix))];
  if (!fixes.length) { monitorSay("info", "Nothing to fix — the last run found no repairable issues."); return; }
  for (const fix of fixes) await runMonitorFix(fix, false);
  await runMonitor();
}

/* ── Command console ───────────────────────────────────────── */

/* One matcher for both `find` and every moderation command: exact id/handle
   first, then prefix, then anywhere in the handle/name/email. */
function findAccounts(term) {
  const q = String(term || "").replace(/^@+/, "").toLowerCase().trim();
  if (!q) return [];
  const ranked = [];
  for (const u of allUsers) {
    const handle = String(u.username || "").toLowerCase();
    const name = String(u.name || "").toLowerCase();
    const email = String(u.email || "").toLowerCase();
    if (String(u.id).toLowerCase() === q || handle === q || name === q || email === q) ranked.push([0, u]);
    else if (handle.startsWith(q) || email.startsWith(q)) ranked.push([1, u]);
    else if (handle.includes(q) || name.includes(q) || email.includes(q)) ranked.push([2, u]);
  }
  return ranked.sort((a, b) => a[0] - b[0]).map(([, u]) => u);
}

function monitorUserLookup(token) {
  return findAccounts(token)[0] || null;
}

function monitorUserLabel(u) {
  if (!u) return "unknown user";
  return `${u.username ? "@" + u.username : displayName(u)} (${u.email || u.id.slice(0, 6)})`;
}

function monitorRequireUser(token) {
  const u = monitorUserLookup(token);
  if (!u) throw new Error(`No account matches “${token}”.`);
  if (isProtected(u)) throw new Error(`${monitorUserLabel(u)} is a protected account.`);
  return u;
}

async function runMonitorCommand(raw) {
  const text = String(raw || "").trim().replace(/\s+/g, " ");
  if (!text) return;
  monitorSay("cmd", `> ${text}`);
  const cmd = text.split(" ")[0].toLowerCase();
  const args = text.slice(cmd.length).trim();
  try {
    switch (cmd) {
      case "help":
        monitorSay("info", MONITOR_HELP);
        break;
      case "clear":
        monitorLog.length = 0;
        renderMonitorConsole();
        break;
      case "status":
        // runMonitor() already logs the verdict; repeating it here printed it twice.
        await runMonitor();
        break;
      case "fix":
        await fixAllMonitorIssues();
        break;
      case "users":
        monitorSay("info", `${allUsers.length} users · ${allUsers.filter(isBanned).length} banned · ${allUsers.filter(isSuspendedNow).length} suspended.`);
        break;
      case "find": {
        if (!args) throw new Error("Usage: find <username, name or email>");
        const hits = findAccounts(args).slice(0, 8);
        if (!hits.length) monitorSay("info", "No matching account.");
        hits.forEach((u) => monitorSay("info", `${monitorUserLabel(u)} · ${isBanned(u) ? "banned" : isSuspendedNow(u) ? "suspended" : "active"} · ${String(u.role || "member")}`));
        break;
      }
      case "warn": {
        const m = args.match(/^(\S+)\s+([\s\S]+)$/);
        if (!m) throw new Error("Usage: warn <user> <message>");
        const u = monitorRequireUser(m[1]);
        await sendWarning(u.id, m[2], "Issued from Sentinel console");
        monitorRefreshCounts();
        monitorSay("ok", `Warning sent to ${monitorUserLabel(u)}.`);
        break;
      }
      case "suspend": {
        const m = args.match(/^(\S+)\s+(\d{1,4})(?:\s+([\s\S]+))?$/);
        if (!m) throw new Error("Usage: suspend <user> <days> [reason]");
        const u = monitorRequireUser(m[1]);
        const days = Math.max(1, Math.min(3650, parseInt(m[2], 10)));
        await setSuspended(u.id, true, days, m[3] || "Suspended from Sentinel console");
        monitorRefreshCounts();
        monitorSay("ok", `${monitorUserLabel(u)} suspended for ${days} day${days === 1 ? "" : "s"}.`);
        break;
      }
      case "unsuspend": {
        if (!args) throw new Error("Usage: unsuspend <user>");
        const u = monitorRequireUser(args.split(" ")[0]);
        await setSuspended(u.id, false);
        monitorRefreshCounts();
        monitorSay("ok", `${monitorUserLabel(u)} unsuspended.`);
        break;
      }
      case "ban": {
        const m = args.match(/^(\S+)(?:\s+([\s\S]+))?$/);
        if (!m) throw new Error("Usage: ban <user> [reason]");
        const u = monitorRequireUser(m[1]);
        await setBanned(u.id, true, m[2] || "Banned from Sentinel console");
        monitorRefreshCounts();
        monitorSay("ok", `${monitorUserLabel(u)} banned permanently.`);
        break;
      }
      case "unban": {
        if (!args) throw new Error("Usage: unban <user>");
        const u = monitorRequireUser(args.split(" ")[0]);
        await setBanned(u.id, false);
        monitorRefreshCounts();
        monitorSay("ok", `${monitorUserLabel(u)} unbanned.`);
        break;
      }
      case "reports": {
        const { data, error } = await supabase
          .from("reports")
          .select("id,reason,status,target_id,created_at")
          .eq("status", "open")
          .order("created_at", { ascending: false })
          .limit(10);
        if (error) throw error;
        if (!data.length) monitorSay("ok", "No open reports.");
        data.forEach((r) => monitorSay("info", `${String(r.reason || "(no text)").slice(0, 120)} · target ${String(r.target_id).slice(0, 8)} · ${new Date(r.created_at).toLocaleString()}`));
        break;
      }
      default:
        monitorSay("err", `Unknown command “${cmd}”. Type help.`);
    }
  } catch (e) {
    monitorSay("err", String(e && e.message ? e.message : e));
  }
}

$("monitorRunBtn")?.addEventListener("click", () => { runMonitor().catch(() => {}); });
$("monitorFixAll")?.addEventListener("click", () => { fixAllMonitorIssues().catch(() => {}); });
$("monitorChecks")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-fix]");
  if (!btn) return;
  const check = lastMonitorRun && lastMonitorRun.checks[Number(btn.dataset.fix)];
  runMonitorFix(check && check.fix).catch(() => {});
});
$("monitorCommandRun")?.addEventListener("click", () => {
  const input = $("monitorCommandInput");
  const value = input ? input.value : "";
  if (input) input.value = "";
  runMonitorCommand(value).catch(() => {});
});
$("monitorCommandInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("monitorCommandRun")?.click(); }
});

/* The Sentinel AI card used to live here: a second Groq call, a second key
   slot and a second transcript. It is gone — Chatter is the one assistant, and
   it owns the one key (see chatterAdoptLegacyKey for the one-time move). */

/* ══════════════════════════════════════════════════════════════
   CHATTER — the console assistant
   --------------------------------------------------------------
   Sentinel asks the model to explain a failed check. Chatter is the
   other half: a resident assistant the admin can talk to, holding a
   real conversation and running the same audited actions the rest of
   this panel exposes.

   Two modes, one list of abilities:
     · local   — no key. Everything is decided here from live console
                 data, so it always answers and it never invents a
                 number.
     · model   — a Groq key kept in this browser, or the server-side
                 key when one is configured. The model picks a tool; the
                 tool still runs here, against the real session.

   Nothing that changes an account or publishes anything happens on
   the model's word alone: the write tools queue a confirmation card
   and wait for the admin to press it.
   ══════════════════════════════════════════════════════════════ */

const CHATTER_KEY_STORAGE = "chatbox_chatter_groq_key";
const CHATTER_MODEL_STORAGE = "chatbox_chatter_groq_model";
const CHATTER_DEFAULT_MODEL = "openai/gpt-oss-120b";
const CHATTER_MAX_STEPS = 4;
const CHATTER_LOG_MAX = 120;

/* The retired Sentinel AI card kept its key under these names. Adopt it on
   boot so nobody has to paste the same key twice, then delete the old entries
   so this browser holds exactly one copy. */
const CHATTER_LEGACY_KEY = "chatbox_sentinel_groq_key";
const CHATTER_LEGACY_MODEL = "chatbox_sentinel_groq_model";

function chatterAdoptLegacyKey() {
  let key = "";
  let model = "";
  try {
    key = localStorage.getItem(CHATTER_LEGACY_KEY) || "";
    model = localStorage.getItem(CHATTER_LEGACY_MODEL) || "";
  } catch (_) { return; }
  if (!key && !model) return;
  try {
    if (key && !localStorage.getItem(CHATTER_KEY_STORAGE)) localStorage.setItem(CHATTER_KEY_STORAGE, key);
    if (model && !localStorage.getItem(CHATTER_MODEL_STORAGE)) localStorage.setItem(CHATTER_MODEL_STORAGE, model);
    localStorage.removeItem(CHATTER_LEGACY_KEY);
    localStorage.removeItem(CHATTER_LEGACY_MODEL);
    console.info("[chatbox] Chatter adopted the key saved by the retired Sentinel AI card.");
  } catch (_) {}
}

const chatterLog = [];
const chatterPending = new Map();
let chatterBusy = false;
let chatterVoice = false;
let chatterSeq = 0;
let chatterListening = null;

const CHATTER_CHIPS = [
  ["Run the checks", "status"],
  ["How is the site?", "how are we doing right now?"],
  ["Open reports", "reports"],
  ["Service status", "services"],
  ["Fix what is safe", "fix"],
];

function chatterStored(key) {
  try { return localStorage.getItem(key) || ""; } catch (_) { return ""; }
}
function chatterStore(key, value) {
  try { localStorage.setItem(key, value); } catch (_) { return false; }
  return true;
}
/* The one slot Chatter reads. A key saved on the retired card is moved into
   it by chatterAdoptLegacyKey(), so this never reads a retired name. */
function chatterKey() { return chatterStored(CHATTER_KEY_STORAGE); }
function chatterModel() { return chatterStored(CHATTER_MODEL_STORAGE) || CHATTER_DEFAULT_MODEL; }

/* ── One key, kept on the server ───────────────────────────
   With GROQ_API_KEY set for the deployment, /api/chatter holds the key and
   any admin on any device gets conversation mode without pasting anything.
   A browser key is the fallback for deployments without one — never a second
   required step. */
let chatterServer = null; // null = not asked yet, true = server key in use

async function chatterServerAvailable() {
  if (chatterServer !== null) return chatterServer;
  try {
    const token = await window.ChatBoxAuth.token();
    if (!token) { chatterServer = false; return false; }
    const res = await fetch("/api/chatter", {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
    });
    const json = await res.json().catch(() => ({}));
    chatterServer = Boolean(res.ok && json.configured);
  } catch (_) {
    chatterServer = false;
  }
  chatterRefreshKeyStatus();
  return chatterServer;
}

async function chatterReady() {
  return (await chatterServerAvailable()) || Boolean(chatterKey());
}

/* One request, two transports, one response shape: the route returns Groq's
   JSON unchanged, so the caller never branches on which key paid for it. */
async function chatterComplete(payload) {
  if (await chatterServerAvailable()) {
    const token = await window.ChatBoxAuth.token();
    const res = await fetch("/api/chatter", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = json.detail || json.error || `HTTP ${res.status}`;
      throw new Error(String(detail));
    }
    return json;
  }

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + chatterKey() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const hint = res.status === 401 ? " — the key was rejected, save a valid one" : res.status === 404 ? " — the model name does not exist on this key" : "";
    throw new Error(`Groq HTTP ${res.status}${hint}${detail ? " · " + detail.slice(0, 160) : ""}`);
  }
  return res.json();
}

/* ── Transcript ──────────────────────────────────────────── */

function chatterPush(role, text, extra) {
  chatterLog.push({ id: ++chatterSeq, role, text: String(text ?? ""), at: Date.now(), ...extra });
  if (chatterLog.length > CHATTER_LOG_MAX) chatterLog.splice(0, chatterLog.length - CHATTER_LOG_MAX);
  chatterRender();
}

function chatterWelcome() {
  return `<div class="chatter-line bot"><span class="chatter-who">chatter</span><div class="chatter-text">Online. I can see this console the moment you ask — profiles, reports, security events, the Sentinel checks and the six services behind ChatBox.<br>Tell me what you want done, or just ask. <b>Ctrl</b>+<b>K</b> anywhere in this panel brings you back to me.</div></div>`;
}

function chatterPendingMarkup(id) {
  const p = chatterPending.get(id);
  if (!p) return "";
  return `<div class="chatter-line ask"><span class="chatter-who">chatter · needs you</span>
    <div class="chatter-text"><b>${esc(p.title)}</b><p>${esc(p.detail || "")}</p>
      <div class="chatter-confirm-row">
        <button class="primary" type="button" data-chatter-yes="${id}">Yes, do it</button>
        <button class="outline-btn" type="button" data-chatter-no="${id}">Cancel</button>
      </div>
    </div></div>`;
}

function chatterRender() {
  const box = $("chatterLog");
  if (!box) return;
  box.innerHTML = chatterLog.length
    ? chatterLog.map((m) => {
        if (m.role === "pending") return chatterPendingMarkup(m.pendingId);
        const cls = m.role === "user" ? "you" : m.role === "tool" ? "tool" : m.role === "error" ? "err" : "bot";
        const who = m.role === "user" ? "you" : m.role === "tool" ? "chatter · action" : m.role === "error" ? "chatter · error" : "chatter";
        return `<div class="chatter-line ${cls}"><span class="chatter-who">${esc(who)}</span><div class="chatter-text">${esc(m.text).replace(/\n/g, "<br>")}</div></div>`;
      }).join("")
    : chatterWelcome();
  box.scrollTop = box.scrollHeight;
}

/* Any tool result, rendered as plain lines the admin can read. */
function chatterText(result) {
  if (result == null) return "Done.";
  if (typeof result === "string") return result;
  if (typeof result === "number" || typeof result === "boolean") return String(result);
  if (Array.isArray(result)) return result.map(chatterText).filter(Boolean).join("\n");
  return Object.entries(result).map(([k, v]) => {
    if (Array.isArray(v)) return `${k}:${v.length ? "\n  · " + v.map(String).join("\n  · ") : " none"}`;
    if (v && typeof v === "object") return `${k}: ${JSON.stringify(v)}`;
    return `${k}: ${v}`;
  }).join("\n");
}

function chatterSetBusy(busy) {
  const input = $("chatterInput");
  const send = $("chatterSend");
  if (input) input.disabled = busy;
  if (send) { send.disabled = busy; send.textContent = busy ? "…" : "Send"; }
}

/* ── Voice (optional, off by default) ────────────────────── */

function chatterSpeak(text) {
  if (!chatterVoice || !("speechSynthesis" in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const spoken = new SpeechSynthesisUtterance(String(text).replace(/[·›✕✓]/g, " ").slice(0, 600));
    spoken.rate = 1.03;
    spoken.pitch = 0.95;
    window.speechSynthesis.speak(spoken);
  } catch (_) {}
}

/* ── Account helpers ─────────────────────────────────────── */

function chatterWho(token) {
  const u = findAccounts(token)[0];
  return u ? monitorUserLabel(u) : String(token || "this account");
}

function chatterRequireUser(token) {
  const u = typeof token === "object" && token && token.id ? token : findAccounts(token)[0];
  if (!u) throw new Error(`No account matches “${String(token || "")}”.`);
  if (isProtected(u)) throw new Error(`${monitorUserLabel(u)} is a protected account.`);
  return u;
}

/* ── Abilities ───────────────────────────────────────────────
   One entry per thing Chatter can actually do. `write: true` means the
   action changes live data, so it goes through a confirmation card.
   `args` is the argument order the model is given and the local parser
   fills. */

const CHATTER_TOOLS = {
  status: {
    blurb: "Run the Sentinel checks and report the verdict",
    run: async () => {
      await runMonitor();
      const run = lastMonitorRun;
      if (!run) throw new Error("the checks returned nothing — try again");
      const bad = run.checks.filter((c) => !c.ok);
      return {
        verdict: run.ok ? "all systems normal" : `${bad.length} issue${bad.length === 1 ? "" : "s"} found`,
        passed: `${run.checks.length - bad.length} of ${run.checks.length} checks passed`,
        failed: bad.map((c) => `${c.name} — ${c.detail}`),
      };
    },
  },
  fix: {
    blurb: "Repair the safe, repairable issues from the last run",
    run: async () => {
      if (!repairableChecks().length) return "Nothing repairable in the last run — run the checks first.";
      await fixAllMonitorIssues();
      const run = lastMonitorRun;
      return run && run.ok ? "Repaired. The checks are clean now." : "Repairs ran. Some checks still fail — ask me for status to see which.";
    },
  },
  stats: {
    blurb: "Report the live numbers for the community",
    run: async () => {
      const openReports = await monitorCount("reports", (q) => q.eq("status", "open")).catch(() => "unavailable");
      const openEvents = await monitorCount("security_logs", (q) => q.eq("status", "open")).catch(() => "unavailable");
      return {
        profiles: allUsers.length,
        online: allUsers.filter((u) => u.online).length,
        banned: allUsers.filter(isBanned).length,
        suspended: allUsers.filter(isSuspendedNow).length,
        expiredSuspensions: expiredSuspensions().length,
        openReports,
        openSecurityEvents: openEvents,
        announcements: announcementRows.length,
      };
    },
  },
  find: {
    args: { term: "string" },
    blurb: "Look up accounts by handle, name or email",
    run: async ({ term }) => {
      const hits = findAccounts(term).slice(0, 8);
      if (!hits.length) return `No account matches “${String(term || "")}”.`;
      return hits.map((u) => `${monitorUserLabel(u)} · ${String(u.role || "member")} · ${isBanned(u) ? "banned" : isSuspendedNow(u) ? "suspended" : "active"} · joined ${u.created_at ? new Date(u.created_at).toLocaleDateString() : "unknown"}`);
    },
  },
  warn: {
    args: { user: "string", message: "string" },
    blurb: "Send an official warning to a user",
    write: true,
    confirm: ({ user, message }) => ({
      title: `Warn ${chatterWho(user)}?`,
      detail: `They will see: “${String(message || "").slice(0, 180)}” the next time the app reads their profile.`,
    }),
    run: async ({ user, message }) => {
      const u = chatterRequireUser(user);
      const text = String(message || "").trim();
      if (text.length < 3) throw new Error("a warning needs a message of at least 3 characters");
      await sendWarning(u.id, text, "Issued by Chatter");
      return `Warning delivered to ${monitorUserLabel(u)}.`;
    },
  },
  suspend: {
    args: { user: "string", days: "number", reason: "string" },
    blurb: "Suspend a user's access for a number of days",
    write: true,
    confirm: ({ user, days, reason }) => {
      const n = Math.min(3650, Math.max(1, Math.floor(Number(days) || 7)));
      return {
        title: `Suspend ${chatterWho(user)}?`,
        detail: `Access locked for ${n} day${n === 1 ? "" : "s"}, then restored automatically.${reason ? ` Reason: ${String(reason).slice(0, 120)}.` : ""}`,
      };
    },
    run: async ({ user, days, reason }) => {
      const u = chatterRequireUser(user);
      const n = Math.min(3650, Math.max(1, Math.floor(Number(days) || 7)));
      await setSuspended(u.id, true, n, String(reason || "Suspended by Chatter").slice(0, 140));
      return `${monitorUserLabel(u)} suspended for ${n} day${n === 1 ? "" : "s"}.`;
    },
  },
  unsuspend: {
    args: { user: "string" },
    blurb: "Lift a suspension early",
    write: true,
    confirm: ({ user }) => ({ title: `Unsuspend ${chatterWho(user)}?`, detail: "They regain access immediately." }),
    run: async ({ user }) => {
      const u = chatterRequireUser(user);
      await setSuspended(u.id, false);
      return `${monitorUserLabel(u)} unsuspended.`;
    },
  },
  ban: {
    args: { user: "string", reason: "string" },
    blurb: "Ban a user permanently",
    write: true,
    confirm: ({ user, reason }) => ({
      title: `Ban ${chatterWho(user)}?`,
      detail: `Permanent until an admin unbans them. Their profile and messages are kept.${reason ? ` Reason: ${String(reason).slice(0, 120)}.` : ""}`,
    }),
    run: async ({ user, reason }) => {
      const u = chatterRequireUser(user);
      await setBanned(u.id, true, String(reason || "Banned by Chatter").slice(0, 140));
      return `${monitorUserLabel(u)} banned permanently.`;
    },
  },
  unban: {
    args: { user: "string" },
    blurb: "Lift a permanent ban",
    write: true,
    confirm: ({ user }) => ({ title: `Unban ${chatterWho(user)}?`, detail: "Their account becomes active again." }),
    run: async ({ user }) => {
      const u = chatterRequireUser(user);
      await setBanned(u.id, false);
      return `${monitorUserLabel(u)} unbanned.`;
    },
  },
  reports: {
    blurb: "List the open user reports",
    run: async () => {
      const { data, error } = await supabase
        .from("reports")
        .select("id,reason,status,target_id,created_at")
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw new Error(dbError(error, "Load reports"));
      if (!data || !data.length) return "No open reports.";
      const byId = new Map(allUsers.map((u) => [u.id, u]));
      return data.map((r) => {
        const target = byId.get(r.target_id);
        const who = target ? displayName(target) : `target ${String(r.target_id || "?").slice(0, 8)}…`;
        return `${who} · ${String(r.reason || "(no text)").slice(0, 120)} · ${r.created_at ? new Date(r.created_at).toLocaleString() : "just now"}`;
      });
    },
  },
  close_reports: {
    blurb: "Close every open report",
    write: true,
    confirm: () => ({ title: "Close every open report?", detail: "They are marked resolved and leave the open queue. The rows are kept." }),
    run: async () => {
      const { data, error } = await supabase
        .from("reports")
        .update({ status: "closed", closed_at: new Date().toISOString(), closed_by: me.id })
        .eq("status", "open")
        .select("id");
      if (error) throw new Error(dbError(error, "Close reports"));
      if (!data || !data.length) return "No open reports to close.";
      loadReports().catch(() => {});
      return `Closed ${data.length} report${data.length === 1 ? "" : "s"}.`;
    },
  },
  security: {
    blurb: "Summarise security events and real incidents",
    run: async () => {
      const open = await monitorCount("security_logs", (q) => q.eq("status", "open"));
      if (!open) return "No open security events.";
      const cutoff = new Date(Date.now() - 86400000).toISOString();
      const stale = await monitorCount("security_logs", (q) => q.eq("status", "open").lt("created_at", cutoff));
      const noise = await monitorCount("security_logs", (q) =>
        q.eq("status", "open").lt("created_at", cutoff).in("type", GUARD_NOISE_TYPES)
      );
      return {
        open,
        incidentsOlderThanADay: Math.max(0, stale - noise),
        guardEventsFromOrdinaryUse: noise,
      };
    },
  },
  services: {
    blurb: "Read the Operations cards for all six services",
    run: async () => {
      const data = await opsRequest("GET");
      const services = data.services || [];
      const tally = { ok: 0, warn: 0, err: 0, unconfigured: 0 };
      for (const svc of services) tally[svc.state] = (tally[svc.state] || 0) + 1;
      return {
        summary: `${tally.ok} healthy · ${tally.warn} need attention · ${tally.err} failing · ${tally.unconfigured} not connected`,
        services: services.map((svc) => `${svc.name}: ${OPS_PILL[svc.state] || svc.state} — ${svc.summary || "no data"}`),
      };
    },
  },
  version: {
    blurb: "Report the deployed build numbers",
    run: async () => {
      const live = document.documentElement.dataset.build || "unknown";
      let feed = "unavailable";
      try {
        const res = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" });
        if (res.ok) { const json = await res.json(); feed = String(json.webBuild ?? "?"); }
      } catch (_) {}
      return { panelBuild: live, releaseFeed: feed };
    },
  },
  view: {
    args: { name: "string" },
    blurb: "Open a section of the admin panel",
    run: async ({ name }) => {
      const views = ["overview", "chatter", "users", "announcements", "reports", "security", "monitor", "operations"];
      const want = String(name || "").toLowerCase().replace(/[^a-z]/g, "");
      const hit = views.find((v) => v === want) || views.find((v) => v.startsWith(want));
      if (!hit) throw new Error(`there is no “${String(name || "")}” section — try users, reports, security, monitor, operations or announcements`);
      showView(hit);
      return `Opened ${hit}.`;
    },
  },
  announce: {
    args: { title: "string", body: "string", target: "string" },
    blurb: "Publish an announcement to users",
    write: true,
    confirm: ({ title, body, target }) => ({
      title: `Publish “${String(title || "").slice(0, 70)}”?`,
      detail: `${String(body || "").slice(0, 200)} — audience: ${TARGET_LABELS[target] || "Everyone"}.`,
    }),
    run: async ({ title, body, target }) => {
      const heading = String(title || "").trim();
      const message = String(body || "").trim();
      if (!heading || !message) throw new Error("an announcement needs a title and a body");
      const audience = Object.keys(TARGET_LABELS).includes(String(target || "")) ? String(target) : "all";
      const { error } = await supabase.from("announcements").insert({
        title: heading.slice(0, 80),
        body: message.slice(0, 1000),
        target: audience,
        status: "published",
        created_by: me.id,
        created_by_email: me.email || "",
        created_by_name: me.name || me.username || "Admin",
      });
      if (error) throw new Error(dbError(error, "Publish announcement"));
      loadAnnouncements().catch(() => {});
      return `Published “${heading.slice(0, 80)}” to ${TARGET_LABELS[audience] || audience}.`;
    },
  },
};

/* Run one ability. A write waits for the admin: the card is pushed into
   the transcript and the tool is NOT run here. */
async function chatterCall(name, args) {
  const tool = CHATTER_TOOLS[name];
  if (!tool) throw new Error(`I don't have a “${String(name)}” action.`);
  const clean = tool.args ? (args || {}) : {};
  if (tool.write) {
    const id = ++chatterSeq;
    const preview = tool.confirm ? tool.confirm(clean) : { title: tool.blurb, detail: "" };
    chatterPending.set(id, { id, name, args: clean });
    chatterPush("pending", "", { pendingId: id });
    return { __pending: { id, ...preview } };
  }
  return tool.run(clean);
}

/* ── Local routing: no key, still useful ─────────────────── */

function chatterRoute(raw) {
  const text = String(raw || "").trim();
  const low = text.toLowerCase();
  if (!text) return null;
  if (/^(help|commands?|what can you do)\b/.test(low)) return { name: "help" };
  if (/^(close|clear|dismiss) (all |the )?(open )?reports?/.test(low)) return { name: "close_reports" };
  if (/^(status|checks?|health|run checks?|is everything (ok|okay|fine|healthy)|any (issues?|problems?)|how are we doing)/.test(low)) return { name: "status" };
  if (/^(fix|repair|clean ?up)\b/.test(low)) return { name: "fix" };

  let m;
  if ((m = text.match(/^(?:find|look ?up|look for|who is|search(?: for)?)\s+(.+)$/i))) return { name: "find", args: { term: m[1] } };
  if ((m = text.match(/^warn\s+(\S+)\s+([\s\S]+)$/i))) return { name: "warn", args: { user: m[1], message: m[2] } };
  if ((m = text.match(/^unsuspend\s+(\S+)/i))) return { name: "unsuspend", args: { user: m[1] } };
  if ((m = text.match(/^unban\s+(\S+)/i))) return { name: "unban", args: { user: m[1] } };
  if ((m = text.match(/^suspend\s+(\S+)(?:\s+(?:for\s+)?(\d+)\s*(?:d|day|days)?)?(?:[ ,]+([\s\S]+))?$/i))) {
    return { name: "suspend", args: { user: m[1], days: Number(m[2] || 7), reason: m[3] || "" } };
  }
  if ((m = text.match(/^ban\s+(\S+)(?:\s+(?:for\s+|reason:?\s+)?([\s\S]+))?$/i))) return { name: "ban", args: { user: m[1], reason: m[2] || "" } };
  if ((m = text.match(/^announce\s+(.+?)\s*\|\s*([\s\S]+)$/i))) return { name: "announce", args: { title: m[1], body: m[2] } };
  if ((m = text.match(/^(?:open|show|go to|switch to|view)\s+(?:me\s+)?(?:the\s+)?([a-z]+)/i))) return { name: "view", args: { name: m[1] } };
  if (/^(reports?|open reports?)\b/.test(low)) return { name: "reports" };
  if (/\b(version|build|deployed)\b/.test(low)) return { name: "version" };
  if (/\b(security|incidents?)\b/.test(low)) return { name: "security" };
  if (/\b(services?|integrations?|posthog|sentry|cloudflare|uptimerobot|operations)\b/.test(low)) return { name: "services" };
  if (/\b(how many|stats|numbers|counts?|overview)\b/.test(low)) return { name: "stats" };
  return null;
}

function chatterHelp() {
  return [
    "I run the console and I answer from live data. Commands I understand without any key:",
    "status — run the Sentinel checks",
    "fix — repair the safe issues",
    "reports / close reports",
    "security — real incidents vs guard noise",
    "services — the six Operations cards",
    "version — panel build vs release feed",
    "find <user> / who is <user>",
    "warn <user> <message>",
    "suspend <user> <days> <reason>",
    "unsuspend <user> / ban <user> <reason> / unban <user>",
    "open <section> — users, reports, security, monitor, operations, announcements",
    "announce <title> | <body>",
    "Add a Groq key on the right to ask me anything else in your own words.",
  ].join("\n");
}

/* ── Model mode ──────────────────────────────────────────── */

const CHATTER_FN_SPEC = [
  ["status", "Run the Sentinel health checks for the whole site and report the verdict."],
  ["fix", "Repair the safe, repairable issues found by the last check run."],
  ["stats", "Report live counts: profiles, online, banned, suspended, open reports, open security events, announcements."],
  ["find", "Look up accounts by handle, display name or email.", { term: "string" }],
  ["warn", "Send an official warning message to a user.", { user: "string", message: "string" }],
  ["suspend", "Temporarily suspend a user's access for a number of days.", { user: "string", days: "number", reason: "string" }],
  ["unsuspend", "Lift a suspension early.", { user: "string" }],
  ["ban", "Ban a user permanently.", { user: "string", reason: "string" }],
  ["unban", "Lift a permanent ban.", { user: "string" }],
  ["reports", "List the open user reports."],
  ["close_reports", "Close every open user report."],
  ["security", "Summarise open security events and separate real incidents from ordinary guard noise."],
  ["services", "Read the Operations cards: Clerk, Supabase, PostHog, Sentry, Cloudflare, UptimeRobot."],
  ["version", "Report the deployed panel build and the release feed build."],
  ["view", "Open a section of the admin panel.", { name: "string" }],
  ["announce", "Publish an announcement to ChatBox users.", { title: "string", body: "string", target: "string" }],
];

function chatterSchemas() {
  return CHATTER_FN_SPEC.map(([name, description, args]) => ({
    type: "function",
    function: {
      name,
      description,
      parameters: args
        ? {
            type: "object",
            properties: Object.fromEntries(Object.entries(args).map(([key, type]) => [key, { type, description: key }])),
            required: Object.keys(args).filter((key) => !["reason", "days", "body", "target"].includes(key)),
          }
        : { type: "object", properties: {} },
    },
  }));
}

function chatterSystemPrompt() {
  const counts = moderationCounts();
  const run = lastMonitorRun;
  return [
    "You are CHATTER, the resident assistant inside the ChatBox admin console. You are calm, quick and precise — a capable chief of staff, not a chatbot. You never pad an answer.",
    "ChatBox is a chat app. Clerk handles sign-in, Supabase (Postgres with row-level security) holds profiles, messages, reports, warnings, announcements and security logs. The panel has Overview, Chatter, Users, Announcements, Reports, Security, Monitor (the Sentinel checks) and Operations (six services: Clerk, Supabase, PostHog, Sentry, Cloudflare, UptimeRobot).",
    me ? `The operator is ${me.username ? "@" + me.username : (me.name || me.email || "an admin")} with role ${me.role || "admin"}.` : "The operator is an admin.",
    `Live now: ${counts.total} profiles, ${counts.banned} banned, ${counts.suspended} suspended.`,
    run ? `Last Sentinel run ${run.ok ? "passed" : "failed"}${run.ok ? ": no issues" : ": " + run.failures.join(", ")}.` : "The Sentinel checks have not run in this tab yet — call status if the operator asks about site health.",
    "You have tools. Use them for every fact about this site: never invent counts, accounts or service states. Read tools run immediately; write tools (warn, suspend, unsuspend, ban, unban, close_reports, announce) are queued for the operator's confirmation, so say what you are about to do in one short sentence and let the confirm card appear.",
    "Never say an action succeeded unless a tool result says so. If a tool fails, report the error plainly and suggest the next step.",
    "Answer in plain text, short lines, no markdown headings, under 120 words unless asked to go deeper.",
  ].join("\n");
}

async function chatterModelReply(text) {
  const messages = [{ role: "system", content: chatterSystemPrompt() }];
  for (const entry of chatterLog.slice(-14)) {
    if (entry.role === "user") messages.push({ role: "user", content: entry.text });
    else if (entry.role === "bot" && entry.text) messages.push({ role: "assistant", content: entry.text });
  }
  messages.push({ role: "user", content: text });

  for (let step = 0; step < CHATTER_MAX_STEPS; step += 1) {
    const json = await chatterComplete({
      model: chatterModel(),
      temperature: 0.2,
      max_tokens: 900,
      messages,
      tools: chatterSchemas(),
      tool_choice: "auto",
    });
    const message = json && json.choices && json.choices[0] && json.choices[0].message;
    if (!message) throw new Error("Groq returned an empty reply");

    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (!calls.length) return String(message.content || "").trim() || "I don't have an answer for that yet.";

    messages.push({ role: "assistant", content: message.content || "", tool_calls: calls });
    for (const call of calls) {
      const name = call.function && call.function.name;
      let args = {};
      try { args = JSON.parse((call.function && call.function.arguments) || "{}"); } catch (_) { args = {}; }
      let outcome;
      try {
        outcome = await chatterCall(name, args);
      } catch (error) {
        outcome = `Failed: ${String((error && error.message) || error)}`;
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: chatterText(outcome) });
      if (outcome && outcome.__pending) {
        chatterPush("bot", `${outcome.__pending.title} — confirm below and I'll run it.`);
        return "";
      }
    }
  }
  return "I stopped after a few steps — give me a narrower instruction and I'll finish it.";
}

/* ── The public entry point ──────────────────────────────── */

async function chatterAsk(raw) {
  const text = String(raw || "").trim();
  if (!text) return;
  if (chatterBusy) { chatterPush("error", "One moment — I'm still working on the last request."); return; }
  chatterBusy = true;
  chatterPush("user", text);
  chatterSetBusy(true);
  try {
    if (await chatterReady()) {
      const answer = await chatterModelReply(text);
      if (answer) { chatterPush("bot", answer); chatterSpeak(answer); }
      return;
    }

    const route = chatterRoute(text);
    if (!route) {
      const stats = await CHATTER_TOOLS.stats.run();
      chatterPush("bot", "Local mode — no model key connected, so I answer from live console data only.\n" +
        chatterText(stats) +
        "\n\nI also run: status, fix, find <user>, warn <user> <message>, suspend <user> <days> <reason>, unsuspend, ban, unban, reports, close reports, security, services, version, open <section>, announce <title> | <body>.\nSet GROQ_API_KEY on the deployment (or save a key on the right) and I can hold a real conversation.");
      return;
    }
    if (route.name === "help") { chatterPush("bot", chatterHelp()); return; }

    const outcome = await chatterCall(route.name, route.args);
    if (outcome && outcome.__pending) {
      chatterPush("bot", `${outcome.__pending.title} — confirm below and I'll run it.`);
      return;
    }
    const answer = chatterText(outcome);
    chatterPush("tool", answer);
    chatterSpeak(answer);
  } catch (error) {
    chatterPush("error", String((error && error.message) || error));
  } finally {
    chatterBusy = false;
    chatterSetBusy(false);
  }
}

/* ── Panel furniture: pulse, abilities, key status ───────── */

function chatterRenderAbilities() {
  const box = $("chatterAbilities");
  if (!box) return;
  box.innerHTML = Object.values(CHATTER_TOOLS).map((t) => `<li>${esc(t.blurb)}</li>`).join("");
}

function chatterRefreshKeyStatus() {
  const status = $("chatterStatus");
  const badge = $("chatterBadge");
  const note = $("chatterKeyStatus");
  const server = chatterServer === true;
  const key = !server && Boolean(chatterKey());
  const mode = server ? "server" : key ? "key" : "local";
  if (status) {
    status.textContent = server
      ? "Conversation mode · server key"
      : key ? `Conversation mode · ${chatterModel()}` : "Local mode — answers from live console data";
  }
  if (badge) {
    badge.textContent = mode === "local" ? "local" : "online";
    badge.className = `ops-pill ${mode === "local" ? "muted" : "ok"}`;
  }
  if (note) {
    note.textContent = server
      ? "Using the server's Groq key — nothing to paste."
      : key ? `Key connected (${chatterModel()}). Stored in this browser only.` : "No key connected — local mode.";
    note.className = "muted chatter-key-status" + (mode === "local" ? "" : " ok");
  }
}

async function chatterRefreshPulse() {
  const box = $("chatterPulse");
  if (!box) return;
  if (!supabase) { box.innerHTML = '<div class="muted">Waiting for the session…</div>'; return; }
  const counts = moderationCounts();
  let openReports = "—";
  let openEvents = "—";
  try { openReports = await monitorCount("reports", (q) => q.eq("status", "open")); } catch (_) {}
  try { openEvents = await monitorCount("security_logs", (q) => q.eq("status", "open")); } catch (_) {}
  const run = lastMonitorRun;
  const verdict = run ? (run.ok ? "All normal" : `${run.failures.length} issue${run.failures.length === 1 ? "" : "s"}`) : "Not run yet";
  box.innerHTML = [
    ["Profiles", counts.total],
    ["Online", allUsers.filter((u) => u.online).length],
    ["Banned", counts.banned],
    ["Suspended", counts.suspended],
    ["Open reports", openReports],
    ["Security events", openEvents],
    ["Sentinel", verdict],
  ].map(([k, v]) => `<div class="monitor-count"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("");
}

function chatterSetVoice(on) {
  chatterVoice = on;
  const btn = $("chatterVoiceBtn");
  if (btn) { btn.textContent = on ? "◉ Voice on" : "◍ Voice off"; btn.classList.toggle("primary", on); }
  if (!on) { try { window.speechSynthesis?.cancel(); } catch (_) {} }
}

function chatterListen() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) {
    chatterPush("error", "This browser has no speech recognition. Chrome or Edge can listen; type instead.");
    return;
  }
  if (chatterListening) { try { chatterListening.stop(); } catch (_) {} chatterListening = null; return; }
  const rec = new Speech();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  chatterListening = rec;
  $("chatterMicBtn")?.classList.add("listening");
  rec.onresult = (event) => {
    const said = event.results && event.results[0] && event.results[0][0] ? event.results[0][0].transcript : "";
    if (said) chatterAsk(said).catch(() => {});
  };
  rec.onerror = () => chatterPush("error", "I could not hear that. Check the microphone permission and try again.");
  rec.onend = () => {
    chatterListening = null;
    $("chatterMicBtn")?.classList.remove("listening");
  };
  try { rec.start(); } catch (_) { chatterListening = null; $("chatterMicBtn")?.classList.remove("listening"); }
}

/* ── Wiring ──────────────────────────────────────────────── */

function chatterSendInput() {
  const input = $("chatterInput");
  const value = input ? input.value : "";
  if (input) input.value = "";
  chatterAsk(value).catch(() => {});
}

$("chatterSend")?.addEventListener("click", chatterSendInput);
$("chatterInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); chatterSendInput(); }
});
$("chatterMicBtn")?.addEventListener("click", chatterListen);
$("chatterVoiceBtn")?.addEventListener("click", () => chatterSetVoice(!chatterVoice));
$("chatterPulseRefresh")?.addEventListener("click", () => { chatterRefreshPulse().catch(() => {}); });
$("chatterResetBtn")?.addEventListener("click", () => {
  chatterLog.length = 0;
  chatterPending.clear();
  chatterRender();
  chatterRefreshPulse().catch(() => {});
});

$("chatterSaveKey")?.addEventListener("click", () => {
  const key = String(($("chatterKey") || {}).value || "").trim();
  const model = String(($("chatterModel") || {}).value || "").trim();
  if (!key) { chatterPush("error", "Paste a Groq API key first."); return; }
  if (!chatterStore(CHATTER_KEY_STORAGE, key)) { chatterPush("error", "This browser refused to store the key."); return; }
  if (model) chatterStore(CHATTER_MODEL_STORAGE, model);
  if ($("chatterKey")) $("chatterKey").value = "";
  if ($("chatterModel")) $("chatterModel").value = "";
  chatterRefreshKeyStatus();
  chatterPush("bot", `Key saved in this browser. Conversation mode is on (${chatterModel()}).`);
});

$("chatterClearKey")?.addEventListener("click", () => {
  try {
    localStorage.removeItem(CHATTER_KEY_STORAGE);
    localStorage.removeItem(CHATTER_MODEL_STORAGE);
  } catch (_) {}
  chatterRefreshKeyStatus();
  chatterPush("bot", "Key removed. Back to local mode.");
});

/* Confirmation cards and suggestion chips are delegated: a card is rebuilt
   on every render, so per-button listeners would go stale. */
$("chatterLog")?.addEventListener("click", async (e) => {
  const yes = e.target.closest("[data-chatter-yes]");
  const no = e.target.closest("[data-chatter-no]");
  if (!yes && !no) return;
  const id = Number(yes ? yes.dataset.chatterYes : no.dataset.chatterNo);
  const pending = chatterPending.get(id);
  if (!pending) return;
  chatterPending.delete(id);
  chatterRender();
  if (no) { chatterPush("bot", "Cancelled — nothing was changed."); return; }
  chatterSetBusy(true);
  try {
    const result = await CHATTER_TOOLS[pending.name].run(pending.args);
    chatterPush("tool", chatterText(result));
    chatterSpeak(chatterText(result));
    chatterRefreshPulse().catch(() => {});
  } catch (error) {
    chatterPush("error", String((error && error.message) || error));
  } finally {
    chatterSetBusy(false);
    chatterBusy = false;
  }
});

$("chatterSuggest")?.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-chatter-prompt]");
  if (chip) chatterAsk(chip.dataset.chatterPrompt).catch(() => {});
});

/* Ctrl/Cmd+K from anywhere in the console opens Chatter and puts the
   cursor in the box — the fastest way to ask for something. */
document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || String(e.key).toLowerCase() !== "k") return;
  if (!$("adminApp") || $("adminApp").classList.contains("hidden")) return;
  e.preventDefault();
  showView("chatter");
  setTimeout(() => $("chatterInput")?.focus(), 60);
});

/* The module runs after the markup exists, so one call is enough. */
(function chatterBoot() {
  chatterAdoptLegacyKey();
  chatterRender();
  chatterRenderAbilities();
  chatterRefreshKeyStatus();
  /* Ask the deployment whether it holds the key; the badge corrects itself
     when the answer arrives. */
  chatterServerAvailable().catch(() => {});
  const chips = $("chatterSuggest");
  if (chips) {
    chips.innerHTML = CHATTER_CHIPS.map(([label, prompt]) =>
      `<button type="button" data-chatter-prompt="${esc(prompt)}">${esc(label)}</button>`
    ).join("");
  }
  if (supabase) chatterRefreshPulse().catch(() => {});
})();
