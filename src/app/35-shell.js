/* =========================================================
   COPY MESSAGE + ONLINE COUNTER
   ========================================================= */

function copyMessageText(text, button) {
  const done = () => {
    if (!button) return;
    const old = button.textContent;
    button.textContent = "✓";
    setTimeout(() => { button.textContent = old; }, 1200);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => {});
  } else {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (_) {}
    ta.remove();
  }
}

function updateOnlineCounter() {
  const el = document.getElementById("onlineCount");
  if (!el) return;
  const online = usersCache.filter(
    (user) => friendIds.has(user.uid) && presenceCache.get(user.uid) === true
  ).length;
  const numberEl = el.querySelector("b");
  if (numberEl) numberEl.textContent = String(online);
  el.classList.toggle("hidden", usersCache.length === 0);
}

document.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-copy-message]");
  if (!btn) return;
  const bubble = btn.closest("[data-message-text]");
  if (bubble) copyMessageText(bubble.dataset.messageText || "", btn);
});

/** Prefer username, then real name, then email prefix. Never stick on blank/"User" if better data exists. */

function updateMessagesNavBadge() {
  const total = usersCache.reduce((sum, u) => sum + (Number(u.unreadCount) || 0), 0);
  const badge = document.querySelector(".nav-chat-badge");
  if (badge) {
    if (total > 0) {
      badge.textContent = total > 99 ? "99+" : String(total);
      badge.classList.remove("hidden");
    } else {
      badge.textContent = "0";
      badge.classList.add("hidden");
    }
  }
  // Live tab title: unread count follows the user into the browser tab.
  document.title = total > 0 ? `(${total > 99 ? "99+" : total}) ChatBox` : "ChatBox";
}

function resolveUserDisplayName(data = {}) {
  const username = String(data.username || "").replace(/^@+/, "").trim();
  const name = String(data.name || data.displayName || "").trim();
  const emailPrefix = data.email ? String(data.email).split("@")[0].trim() : "";

  if (username && username.toLowerCase() !== "user") return username;
  if (name && name.toLowerCase() !== "user") return name;
  if (emailPrefix && emailPrefix.toLowerCase() !== "user") return emailPrefix;
  if (username) return username;
  if (name) return name;
  if (emailPrefix) return emailPrefix;
  return "User";
}





// Trusted-verification check: Google accounts are verified by Google itself.
// Falls back to the Firestore mirror because a cached ID token can be stale
// right after the user clicks the verification link.
function isTrustedVerified(user) {
  if (!user) return false;
  if (user.emailVerified === true) return true;
  const providers = user.providerData || [];
  if (providers.some((p) => String(p?.providerId || "").includes("google"))) return true;
  if (myProfile?.emailVerified === true) return true;
  return false;
}

function updateVerificationBadge() {
  const user = currentUser || ChatBoxAuth.user();
  let badge = document.getElementById("accountVerifyBadge");
  if (!badge) {
    const host = document.querySelector(".sidebar-header .profile") || document.querySelector(".sidebar-header");
    if (!host) return;
    badge = document.createElement("div");
    badge.id = "accountVerifyBadge";
    badge.className = "account-verify-badge";
    host.appendChild(badge);
  }
  if (!user) {
    badge.classList.add("hidden");
    return;
  }
  badge.classList.remove("hidden");
  if (isTrustedVerified(user)) {
    badge.innerHTML = '<span class="verify-pill verified" title="Email verified">✓ Verified</span>';
  } else {
    badge.classList.add("hidden");
  }
  // Lock / unlock composer
  const form = document.getElementById("messageForm");
  const input = document.getElementById("messageInput");
  if (form) {
    form.classList.toggle("verify-locked", !isTrustedVerified(user));
  }
  if (input && !isTrustedVerified(user)) {
    input.placeholder = "Verify email to message friends…";
    input.setAttribute("readonly", "readonly");
  } else if (input) {
    input.placeholder = "Type a message...";
    input.removeAttribute("readonly");
  }
}

window.showAppToast = showAppToast;
function showAppToast(message, type = "info") {
  let toast = document.getElementById("appToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "appToast";
    toast.className = "app-toast";
    document.body.appendChild(toast);
  }
  toast.className = `app-toast ${type}`;
  toast.textContent = message;
  clearTimeout(showAppToast._timer);
  requestAnimationFrame(() => toast.classList.add("show"));
  showAppToast._timer = setTimeout(() => toast.classList.remove("show"), 4200);
}

let accountRestrictionActive = false;

/** Accept Firestore Timestamps, ISO strings (Supabase), Date objects and ms. */
function restrictionTime(value) {
  if (value == null) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Map the admin fields on users/{uid} (or a Supabase profiles row) to a live
 *  restriction, or null. Both snake_case columns and camelCase Firestore fields
 *  are accepted so one helper serves the Firebase path and the facade. */
function getAccountRestriction(data) {
  if (!data) return null;
  if (data.banned === true || data.blocked === true) {
    return { type: "banned", reason: String(data.banReason ?? data.ban_reason ?? "").trim() };
  }
  if (data.suspended === true) {
    const until = restrictionTime(data.suspendedUntil ?? data.suspended_until);
    // No timer (legacy/indefinite suspension) or a future timer: still locked.
    if (!until || until > Date.now()) {
      return {
        type: "suspended",
        until,
        daysLeft: until ? Math.max(1, Math.ceil((until - Date.now()) / 86400000)) : null,
        reason: String(data.suspensionReason ?? data.suspension_reason ?? "").trim()
      };
    }
  }
  return null;
}

function showAccountRestriction(restriction) {
  accountRestrictionActive = true;
  document.getElementById("accountRestriction")?.remove();
  const screen = document.createElement("div");
  screen.id = "accountRestriction";
  screen.className = "restriction-screen";
  screen.setAttribute("role", "alertdialog");
  screen.setAttribute("aria-modal", "true");

  const card = document.createElement("div");
  card.className = "restriction-card";
  const icon = document.createElement("div");
  icon.className = "restriction-icon";
  icon.textContent = restriction.type === "banned" ? "⛔" : "⏳";
  const heading = document.createElement("h1");
  heading.textContent = restriction.type === "banned" ? "Your account is banned" : "Your account is suspended";
  const body = document.createElement("p");
  if (restriction.type === "banned") {
    body.textContent = "An administrator has permanently banned this account from ChatBox.";
  } else if (restriction.until) {
    const date = new Date(restriction.until).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    body.textContent = `Your account is suspended for ${restriction.daysLeft} more day${restriction.daysLeft === 1 ? "" : "s"}. It will be restored automatically on ${date}.`;
  } else {
    body.textContent = "Your account is suspended. An administrator will restore it when the review is complete.";
  }
  card.append(icon, heading, body);

  if (restriction.reason) {
    const reason = document.createElement("p");
    reason.className = "restriction-reason";
    reason.textContent = `Reason: ${restriction.reason}`;
    card.appendChild(reason);
  }
  const help = document.createElement("p");
  help.className = "restriction-help";
  help.textContent = "If you believe this is a mistake, contact the owner or an administrator.";
  const signOutBtn = document.createElement("button");
  signOutBtn.type = "button";
  signOutBtn.className = "restriction-signout";
  signOutBtn.textContent = "Sign out";
  signOutBtn.addEventListener("click", async () => {
    signOutBtn.disabled = true;
    // The new stack has no Firebase session; use the Clerk one.
    if (isSupabaseData() && window.ChatBoxAuth) {
      try { await window.ChatBoxAuth.signOut(); } catch (_) {}
      location.replace("index.html");
      return;
    }
    await signOut(auth);
  });
  card.append(help, signOutBtn);
  screen.appendChild(card);
  document.body.appendChild(screen);
}

let lastRestrictionKey = "";

function clearAccountRestriction() {
  accountRestrictionActive = false;
  lastRestrictionKey = "";
  document.getElementById("accountRestriction")?.remove();
}

/* Repaint only when the restriction actually changed, so the 15s guard does
   not tear down the lock screen (and its Sign out focus) every tick. */
function applyAccountRestriction(restriction) {
  if (!restriction) return false;
  const key = JSON.stringify(restriction);
  if (!accountRestrictionActive || key !== lastRestrictionKey) {
    lastRestrictionKey = key;
    showAccountRestriction(restriction);
  }
  return true;
}

/* Admin warnings: newest unread warning opens as a blocking popup. */
let unsubscribeWarnings = null;
let warningPopupOpen = false;

function startWarningsListener(user) {
  unsubscribeWarnings?.();
  if (!user) return;
  unsubscribeWarnings = onSnapshot(
    query(collection(db, "users", user.uid, "warnings"), orderBy("issuedAt", "desc"), limit(5)),
    (snap) => {
      if (warningPopupOpen) return;
      const next = snap.docs.find((d) => d.data()?.status === "unread");
      if (next) showWarningPopup(next.id, next.data() || {}, user.uid);
    },
    (error) => console.warn("Warnings listener:", error?.message || error)
  );
}

function showWarningPopup(warningId, data, uid) {
  if (warningPopupOpen) return;
  warningPopupOpen = true;
  document.getElementById("warningPopup")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "warningPopup";
  overlay.className = "warning-overlay";
  const card = document.createElement("div");
  card.className = "warning-card";
  const heading = document.createElement("h2");
  heading.textContent = "⚠️ Warning from the admin";
  const message = document.createElement("p");
  message.className = "warning-message";
  message.textContent = String(data.message || "Please review the community rules.");
  const meta = document.createElement("p");
  meta.className = "warning-meta";
  meta.textContent = data.issuedAt?.toDate
    ? `Issued ${data.issuedAt.toDate().toLocaleString()}`
    : "Issued by an administrator";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "warning-ack";
  button.textContent = "I understand";
  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = "Closing…";
    try {
      await updateDoc(doc(db, "users", uid, "warnings", warningId), {
        status: "read",
        readAt: serverTimestamp()
      });
    } catch (error) {
      console.warn("Could not mark warning read:", error?.message || error);
    }
    overlay.remove();
    warningPopupOpen = false;
    // Re-subscribe so a second unread warning opens immediately instead of
    // waiting for the next page load.
    startWarningsListener(currentUser || ChatBoxAuth.user());
  });
  card.append(heading, message, meta, button);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

let supabaseProfileGuardTimer = null;
let supabaseGuardCheck = null;
let supabaseGuardWatching = false;

/* The facade polls Firestore-shaped documents every 2.5s, but the admin flags
   are the one thing that must be fast after a moderator acts. This reads the
   live profiles row directly (RLS allows the owner of the row) and locks the
   UI the moment banned/blocked/suspended changes. */
function startSupabaseProfileGuard(uid) {
  const id = uid || (currentUser && currentUser.uid);
  if (!id || !window.ChatBoxAuth) return;

  clearInterval(supabaseProfileGuardTimer);

  const check = async () => {
    try {
      const sb = await window.ChatBoxAuth.supabase();
      const { data, error } = await sb
        .from("profiles")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error || !data) return;
      const restriction = getAccountRestriction(data);
      if (applyAccountRestriction(restriction)) return;
      if (accountRestrictionActive) {
        // Lifted while the lock screen was open: reboot so listeners and the
        // composer start from a clean state.
        location.reload();
      }
    } catch (error) {
      console.warn("Profile restriction check failed:", error?.message || error);
    }
  };

  supabaseGuardCheck = check;
  void check();
  supabaseProfileGuardTimer = setInterval(check, 15000);

  if (!supabaseGuardWatching) {
    supabaseGuardWatching = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void supabaseGuardCheck?.();
    });
  }
}

function startOwnProfileGuard() {
  unsubscribeOwnProfile?.();
  unsubscribeOwnProfile = null;
  // On the new stack the profile lives in Supabase; a Firestore snapshot would
  // be the retired backend.
  if (isSupabaseData()) {
    startSupabaseProfileGuard(currentUser?.uid);
    return;
  }
  if (!currentUser) return;
  unsubscribeOwnProfile = onSnapshot(doc(db, "users", currentUser.uid), async (snap) => {
    const data = snap.data() || {};
    const restriction = getAccountRestriction(data);
    if (restriction) {
      showAccountRestriction(restriction);
      return;
    }
    if (accountRestrictionActive) {
      // Admin lifted the restriction while the lock screen was open: reboot
      // the app so listeners/composer start from a clean state.
      location.reload();
      return;
    }
    // Keep the verified state hot (badge + composer gate react instantly,
    // without waiting for the next auth-token refresh).
    if (typeof data.emailVerified !== "undefined") myProfile.emailVerified = data.emailVerified;
    if (data.emailVerified === true) updateVerificationBadge();
  }, (error) => console.error("Own profile guard error:", error));
}



function isAnnouncementForUser(d, user){
  if(!d || (d.target||"all")==="all") return true;
  if(d.target==="new7"){
    const created = myProfile?.createdAt?.toDate ? myProfile.createdAt.toDate().getTime() : (typeof myProfile?.createdAtMs==="number"?myProfile.createdAtMs:0);
    if(!created) return true; // fail open
    return (Date.now() - created) <= 7*24*60*60*1000;
  }
  return true;
}
async function checkUnseenAnnouncementPopup(user) {
  if (!user || !isChatPage) return;
  // "Normal user login" — show the once-per-update popup to non-admin/non-owner users.
  const role = typeof normalizeRole === "function" ? normalizeRole(roleCache.get(user.uid)) : "";
  if (isAdmin || role === "owner") return;
  try {
    const snap = await getDocs(query(collection(db, "announcements"), orderBy("createdAt", "desc"), limit(5)));
    const now = Date.now();
    const latest = snap.docs.map(d => ({ id: d.id, ...(d.data() || {}) })).find(d => {
      if (d.status === "scheduled" && d.publishAt?.toDate) { if (d.publishAt.toDate().getTime() > now) return false; }
      else if (d.status === "scheduled") return false;
      return isAnnouncementForUser(d, user);
    });
    if (!latest) return;
    const seenKey = "chatbox:lastSeenAnnouncement:" + user.uid;
    if (localStorage.getItem(seenKey) === latest.id) return;
    showUpdatePopup(latest, seenKey);
  } catch (e) {
    console.warn("Update popup check skipped:", e?.message || e);
  }
}


function maybeShowWelcomePopup(user) {
  try {
    if (!user?.uid) return false;
    const setupCard = document.getElementById("usernameSetupModal");
    if (setupCard && !setupCard.classList.contains("hidden")) return false;
    const key = "chatbox:welcomeSeen:" + user.uid;
    if (localStorage.getItem(key)) return false;
    const created = Date.parse(user.metadata?.creationTime || "") || 0;
    const isNew = created ? (Date.now() - created) < 14 * 24 * 60 * 60 * 1000 : false;
    if (!isNew) { localStorage.setItem(key, "1"); return false; }
    const overlay = document.createElement("div");
    overlay.className = "update-popup-overlay show";
    overlay.innerHTML = `
      <div class="update-popup-card" role="dialog" aria-modal="true" aria-label="Welcome to ChatBox">
        <div class="update-popup-badge">Welcome</div>
        <h3>Welcome to ChatBox! 🎉</h3>
        <p class="update-popup-body">We’re glad you’re here. Set up your profile, add friends by username, and start chatting in a clean, private space. Check <b>Updates</b> anytime for new features and announcements.</p>
        <div class="update-popup-meta">You’re all set — have a great time connecting.</div>
        <div class="update-popup-actions">
          <button type="button" class="update-popup-btn primary" id="welcomePopupClose">Let’s go</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => { try { localStorage.setItem(key, "1"); } catch {} overlay.remove(); };
    overlay.querySelector("#welcomePopupClose")?.addEventListener("click", close);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    return true;
  } catch { return false; }
}

function showUpdatePopup(item, seenKey) {
  let overlay = document.getElementById("updatePopupOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "updatePopupOverlay";
    overlay.className = "update-popup-overlay";
    document.body.appendChild(overlay);
  }
  const title = escapeHTML(item.title || "New update");
  const body = escapeHTML(item.body || "");
  const by = escapeHTML(item.createdByName || (item.createdByEmail ? String(item.createdByEmail).split("@")[0] : "") || "Admin");
  overlay.innerHTML = `
    <div class="update-popup-card" role="dialog" aria-label="New update">
      <div class="update-popup-badge">✦ New update</div>
      <h3>${title}</h3>
      <p class="update-popup-body">${body}</p>
      <small class="update-popup-meta">by ${by}</small>
      <div class="update-popup-actions">
        <button type="button" class="update-popup-btn ghost" id="updatePopupClose">Got it</button>
        <button type="button" class="update-popup-btn primary" id="updatePopupView">View updates</button>
      </div>
    </div>`;
  overlay.classList.add("show");
  const markSeen = () => { try { localStorage.setItem(seenKey, item.id); } catch(_){} };
  document.getElementById("updatePopupClose")?.addEventListener("click", () => { markSeen(); overlay.classList.remove("show"); overlay.remove(); });
  document.getElementById("updatePopupView")?.addEventListener("click", () => {
    markSeen(); overlay.classList.remove("show"); overlay.remove();
    loadAdminUpdates?.();
    updatesPanel?.classList.remove("hidden");
    updatesNavBtn?.classList.add("active");
    chatNavBtn?.classList.remove("active");
  });
  overlay.addEventListener("click", (e) => { if (e.target === overlay) { markSeen(); overlay.classList.remove("show"); overlay.remove(); } });
}

async function loadAdminUpdates() {
  if (!updatesPanel) return;
  const empty = updatesPanel.querySelector(".updates-empty");
  if (!empty) return;
  try {
    const snap = await getDocs(query(collection(db, "announcements"), orderBy("createdAt", "desc"), limit(20)));
    if (snap.empty) {
      empty.innerHTML = '<div class="updates-symbol">✦</div><strong>No announcements yet</strong><p>Admin updates will appear here.</p>';
      return;
    }
    empty.classList.add("announcement-list");
    const now = Date.now();
    const visible = snap.docs.filter((item) => {
      const d = item.data() || {};
      if (d.status === "scheduled" && d.publishAt?.toDate) {
        if (d.publishAt.toDate().getTime() > now) return false;
      } else if (d.status === "scheduled") return false;
      return isAnnouncementForUser(d, currentUser);
    });
    if (!visible.length) {
      empty.innerHTML = '<div class="updates-symbol">✦</div><strong>No announcements yet</strong><p>Admin updates will appear here.</p>';
      return;
    }
    empty.innerHTML = visible.map(item => {
      const d = item.data() || {};
      const when = d.createdAt?.toDate ? d.createdAt.toDate().toLocaleString() : "Just now";
      const by = d.createdByName || (d.createdByEmail ? String(d.createdByEmail).split("@")[0] : "") || "Admin";
      return `<article class="announcement-card">
        <div class="announcement-icon">✦</div>
        <div><strong>${escapeHTML(d.title || "Announcement")}</strong>
        <p>${escapeHTML(d.body || "")}</p><small>${escapeHTML(when)} · by ${escapeHTML(by)}</small></div>
      </article>`;
    }).join("");
  } catch (error) {
    console.error("Announcements error:", error);
    empty.innerHTML = `<div class="updates-symbol">!</div><strong>Updates unavailable</strong><p>${escapeHTML(error.message)}</p>`;
  }
}

adminNavBtn?.addEventListener("click", () => {
  if (isAdmin) window.location.href = "admin.html";
});

updatesNavBtn?.addEventListener("click", () => {
  loadAdminUpdates();
  
  const isOpen = updatesPanel && !updatesPanel.classList.contains("hidden");
  updatesPanel?.classList.toggle("hidden", isOpen);
  updatesNavBtn.classList.toggle("active", !isOpen);
  chatNavBtn?.classList.toggle("active", isOpen);
  notificationsPanel?.classList.add("hidden");
  notificationsBtn?.classList.remove("active");
  addFriendPanel?.classList.add("hidden");
  addFriendBtn?.classList.remove("active");
});

closeUpdatesBtn?.addEventListener("click", () => {
  updatesPanel?.classList.add("hidden");
  updatesNavBtn?.classList.remove("active");
  chatNavBtn?.classList.add("active");
});

function toggleNotifications(isOpen) {
  if (!notificationsPanel) return;

  if (isOpen) {
    updatesPanel?.classList.add("hidden");
    updatesNavBtn?.classList.remove("active");
    chatNavBtn?.classList.remove("active");
    addFriendPanel?.classList.add("hidden");
    addFriendBtn?.classList.remove("active");
  } else {
    chatNavBtn?.classList.add("active");
  }

  notificationsPanel.classList.toggle("hidden", !isOpen);
  notificationsBtn?.classList.toggle("active", isOpen);
}

function toggleAddFriend(isOpen) {
  if (!addFriendPanel) return;
  if (isOpen) {
    updatesPanel?.classList.add("hidden");
    updatesNavBtn?.classList.remove("active");
    notificationsPanel?.classList.add("hidden");
    notificationsBtn?.classList.remove("active");
    chatNavBtn?.classList.remove("active");
  } else {
    chatNavBtn?.classList.add("active");
  }
  addFriendPanel.classList.toggle("hidden", !isOpen);
  addFriendBtn?.classList.toggle("active", isOpen);
  if (isOpen) {
    renderAddFriendResults();
    addFriendSearch?.focus();
  }
}

function friendshipId(uid1, uid2) {
  return [uid1, uid2].sort().join("_");
}

function friendRequestId(uid1, uid2) {
  return `${friendshipId(uid1, uid2)}_request`;
}

function renderFriendNotifications() {
  if (!notificationsList) return;
  if (!incomingRequests.length) {
    notificationsList.innerHTML = "<strong>No new notifications</strong><p>New friend activity and messages will appear here.</p>";
    return;
  }
  notificationsList.innerHTML = incomingRequests.map((request) => `
    <article class="friend-request" data-request-id="${escapeHTML(request.id)}">
      <strong>${escapeHTML(request.senderName || "Someone")}</strong>
      <p>sent you a friend request.</p>
      <div class="friend-request-actions">
        <button type="button" data-request-action="accept">Accept</button>
        <button type="button" data-request-action="reject">Reject</button>
      </div>
    </article>
  `).join("");
}

function startFriendRequestListener() {
  unsubscribeFriendRequests?.();
  if (!currentUser) return;
  const requestsQuery = query(collection(db, "notifications", currentUser.uid, "items"));
  unsubscribeFriendRequests = onSnapshot(requestsQuery, (snapshot) => {
    incomingRequests = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((request) => request.type === "friend_request" && request.status === "pending");
    renderFriendNotifications();
  }, (error) => console.error("Friend requests error:", error));
  void reconcileIncomingRequests();
}

async function reconcileIncomingRequests() {
  if (!currentUser || !usersCache.length) return;

  const legacyRequests = await Promise.all(usersCache.map(async (user) => {
    try {
      const request = await getFriendRequestBetween(user.uid, currentUser.uid);
      if (!request || request.status !== "pending" || request.receiverId !== currentUser.uid) return null;

      // Only create the notification if it doesn't already exist.
      // Avoids triggering the update rule which blocks non-receivers.
      const notifRef = doc(db, "notifications", currentUser.uid, "items", request.id);
      const notifSnap = await getDoc(notifRef);
      if (!notifSnap.exists()) {
        await setDoc(notifRef, {
          type: "friend_request",
          requestId: request.id,
          senderId: request.senderId,
          senderName: request.senderName || user.name || "Someone",
          receiverId: currentUser.uid,
          status: "pending",
          createdAt: request.createdAt || serverTimestamp()
        });
      }

      return {
        id: request.id,
        type: "friend_request",
        requestId: request.id,
        senderId: request.senderId,
        senderName: request.senderName || user.name || "Someone",
        receiverId: currentUser.uid,
        status: "pending",
        createdAt: request.createdAt
      };
    } catch (error) {
      console.warn("Could not reconcile friend request:", error.message);
      return null;
    }
  }));

  const merged = new Map(incomingRequests.map((request) => [request.id, request]));
  legacyRequests.filter(Boolean).forEach((request) => merged.set(request.id, request));
  incomingRequests = [...merged.values()];
  renderFriendNotifications();
}

async function getFriendRequestBetween(uid1, uid2) {
  const request = await getDoc(doc(db, "friendRequests", friendRequestId(uid1, uid2)));
  return request.exists() ? { id: request.id, ...request.data() } : null;
}

async function areFriends(uid1, uid2) {
  return (await getDoc(doc(db, "friendships", friendshipId(uid1, uid2)))).exists();
}



async function sendFriendRequestTo(user) {
  if (!currentUser || !user) return;
  if (await areFriends(currentUser.uid, user.uid)) throw new Error("You are already friends.");
  const existing = await getFriendRequestBetween(currentUser.uid, user.uid);
  if (existing?.status === "pending") {
    if (existing.senderId === currentUser.uid) {
      // Request already sent — notification doc already exists in receiver's
      // subcollection from the original batch.commit(). Nothing to do here.
      renderAddFriendResults();
      return;
    }
    throw new Error("This user already sent you a friend request.");
  }
  if (existing?.status === "accepted") throw new Error("You are already friends.");
  /* The pair keeps exactly one request row, so a declined request is reopened
     rather than inserted again: the insert collided on the pair constraint and
     the inbox card that followed was rejected by RLS ("new row violates
     row-level security policy for table notifications"). */
  const reopen = existing?.status === "declined";
  const requestId = friendRequestId(currentUser.uid, user.uid);
  const requestData = {
    senderId: currentUser.uid,
    senderName: currentUser.displayName || currentUser.email?.split("@")[0] || "User",
    receiverId: user.uid,
    status: "pending",
    createdAt: serverTimestamp()
  };
  const notificationData = {
    type: "friend_request",
    requestId,
    senderId: currentUser.uid,
    senderName: currentUser.displayName || currentUser.email?.split("@")[0] || "User",
    receiverId: user.uid,
    status: "pending",
    createdAt: serverTimestamp()
  };

  const batch = writeBatch(db);
  if (reopen) {
    batch.update(doc(db, "friendRequests", requestId), {
      senderId: requestData.senderId,
      receiverId: requestData.receiverId,
      senderName: requestData.senderName,
      status: "pending",
      respondedAt: null,
    });
  } else {
    batch.set(doc(db, "friendRequests", requestId), requestData);
  }
  batch.set(doc(db, "notifications", user.uid, "items", requestId), notificationData);
  await batch.commit();
  renderAddFriendResults();
}


async function getRequestButtonState(user) {
  if (await areFriends(currentUser.uid, user.uid)) return { label: "Friends", disabled: true };
  const request = await getFriendRequestBetween(currentUser.uid, user.uid);
  if (request?.status === "pending") return { label: request.senderId === currentUser.uid ? "Sent" : "Respond in notifications", disabled: true };
  if (request?.status === "declined") return { label: "Declined", disabled: true };
  return { label: "Add friend", disabled: false };
}
