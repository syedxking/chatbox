/* =========================================================
   REPORTS (privacy-safe: usernames only, no emails)
   ========================================================= */

let reportTarget = null;

function openReportModal(target) {
  if (!currentUser || !target || !reportModal) return;
  reportTarget = target;
  const uname = String(target.username || "").replace(/^@+/, "").trim();
  if (reportTargetLabel) reportTargetLabel.textContent = uname ? `@${uname}` : "this user";
  if (reportReasonInput) reportReasonInput.value = "";
  if (reportSubmitBtn) reportSubmitBtn.disabled = false;
  reportModal.classList.remove("hidden");
  document.body.classList.add("profile-overlay-open");
}

function closeReportModal() {
  reportModal?.classList.add("hidden");
  reportTarget = null;
  document.body.classList.remove("profile-overlay-open");
}

reportCloseBtn?.addEventListener("click", closeReportModal);
reportBackdrop?.addEventListener("click", closeReportModal);
reportCancelBtn?.addEventListener("click", closeReportModal);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && reportModal && !reportModal.classList.contains("hidden")) closeReportModal();
});
document.querySelectorAll(".report-quick-reasons button").forEach((button) => {
  button.addEventListener("click", () => {
    if (reportReasonInput) reportReasonInput.value = button.dataset.reason || button.textContent.trim();
  });
});

reportSubmitBtn?.addEventListener("click", async () => {
  if (!currentUser || !reportTarget || !reportSubmitBtn) return;
  const reason = (reportReasonInput?.value || "").trim().slice(0, 500);
  if (!reason) {
    showAppToast("Please write a short reason.", "error");
    return;
  }
  const uname = String(reportTarget.username || "").replace(/^@+/, "").trim();
  reportSubmitBtn.disabled = true;
  try {
    await addDoc(collection(db, "reports"), {
      reporterId: currentUser.uid,
      targetId: reportTarget.uid,
      reason,
      createdAt: serverTimestamp(),
      status: "open"
    });
    closeReportModal();
    showAppToast("Report submitted. Our team will review it.", "success");
  } catch (error) {
    console.error("Report error:", error);
    showAppToast(`Could not submit report: ${error.message}`, "error");
    reportSubmitBtn.disabled = false;
  }
});

// ⚑ button in chat header
reportUserBtn?.addEventListener("click", () => {
  if (selectedUser) openReportModal(selectedUser);
});

/* =========================================================
   PUBLIC PROFILE PREVIEW (no email shown)
   ========================================================= */

let publicProfileUser = null;
const ppAddFriendBtn = document.getElementById("ppAddFriendBtn");

/** Keep the profile's add-friend button in sync with the real request state. */
async function syncPublicProfileFriendButton(user) {
  if (!ppAddFriendBtn) return;
  if (!user || (currentUser && user.uid === currentUser.uid)) {
    ppAddFriendBtn.classList.add("hidden");
    return;
  }
  ppAddFriendBtn.classList.remove("hidden");
  ppAddFriendBtn.disabled = true;
  ppAddFriendBtn.textContent = "…";
  try {
    const state = await getRequestButtonState(user);
    ppAddFriendBtn.textContent = state.label;
    ppAddFriendBtn.disabled = state.disabled;
  } catch (_) {
    ppAddFriendBtn.textContent = "Add friend";
    ppAddFriendBtn.disabled = false;
  }
}

ppAddFriendBtn?.addEventListener("click", async () => {
  if (!publicProfileUser) return;
  const target = publicProfileUser;
  ppAddFriendBtn.disabled = true;
  try {
    await sendFriendRequestTo(target);
    showAppToast("Friend request sent", "success");
  } catch (error) {
    showAppToast(error.message || "Could not send request", "error");
  }
  void syncPublicProfileFriendButton(target);
});

async function openPublicProfile(user) {
  if (!user || !publicProfileModal) return;
  publicProfileUser = user;
  const uname = String(user.username || "").replace(/^@+/, "").trim();

  if (ppAvatar) ppAvatar.textContent = firstLetter(uname || "U");
  if (ppName) ppName.textContent = uname ? `@${uname}` : "ChatBox member";
  if (ppUsername) ppUsername.textContent = "ChatBox profile";

  const presence = presenceDetails.get(user.uid) || {};
  const online = presence.online === true || presenceCache.get(user.uid) === true;
  if (ppOnlinePill) {
    ppOnlinePill.textContent = online ? "● Online now" : "○ Offline";
    ppOnlinePill.style.background = online ? "#ecfdf5" : "#f1f5f9";
    ppOnlinePill.style.color = online ? "#047857" : "#64748b";
  }

  // Load the email-free public mirror (rules-safe for any signed-in user).
  let pub = {};
  try {
    const snap = await getDoc(doc(db, "publicProfiles", user.uid));
    if (snap.exists()) pub = snap.data() || {};
  } catch (_) {}

  if (ppName && pub.name) ppName.textContent = pub.name;
  if (ppAvatar) {
    const pubUrl = safePhotoURL(pub.photoURL || "");
    if (pubUrl) {
      ppAvatar.classList.add("has-photo");
      ppAvatar.innerHTML = `<img src="${escapeHTML(pubUrl)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || "U"))}</span>`;
    } else {
      ppAvatar.classList.remove("has-photo");
      ppAvatar.textContent = firstLetter(uname || "U");
    }
  }
  if (ppUsername) ppUsername.textContent = uname ? `@${uname}` : "";
  if (ppBioSection && ppBio) {
    const parts = [pub.status ? "Status: " + pub.status : "", pub.bio || ""].filter(Boolean);
    if (parts.length) { ppBio.textContent = parts.join("\n"); ppBioSection.classList.remove("hidden"); }
    else ppBioSection.classList.add("hidden");
  }
  if (ppWebsiteSection && ppWebsite) {
    const site = String(pub.website || "").trim();
    if (site) {
      ppWebsite.textContent = site;
      ppWebsite.href = /^https?:\/\//i.test(site) ? site : `https://${site}`;
      ppWebsiteSection.classList.remove("hidden");
    } else {
      ppWebsiteSection.classList.add("hidden");
    }
  }
  if (ppMemberSince) {
    const created = pub.createdAt?.toDate ? pub.createdAt.toDate().toLocaleDateString() : null;
    ppMemberSince.textContent = created ? `Member since ${created}` : "ChatBox member";
  }
  applyRoleBadge(ppRoleBadge, pub.role);
  if (ppReportBtn) ppReportBtn.disabled = false;

  void syncPublicProfileFriendButton(user);
  publicProfileModal.classList.remove("hidden");
  document.body.classList.add("profile-overlay-open");
}

function closePublicProfile() {
  publicProfileModal?.classList.add("hidden");
  document.body.classList.remove("profile-overlay-open");
}

publicProfileCloseBtn?.addEventListener("click", closePublicProfile);
publicProfileBackdrop?.addEventListener("click", closePublicProfile);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && publicProfileModal && !publicProfileModal.classList.contains("hidden")) closePublicProfile();
});
ppReportBtn?.addEventListener("click", () => {
  const target = publicProfileUser || selectedUser;
  closePublicProfile();
  if (target) openReportModal(target);
});

/* =========================================================
   USER DETAILS PANEL (right slide-in: block / mute / report)
   ========================================================= */

let userPanelOpen = false;
let userPanelTarget = null;

function resolveUserPanelName(target) {
  const uname = String(target?.username || "").replace(/^@+/, "").trim();
  const name = String(target?.name || "").trim();
  return { uname, name: name || (uname ? `@${uname}` : "User") };
}

async function openUserPanel(target) {
  if (!target || !userPanel || !currentUser) return;
  userPanelTarget = target;
  const { uname, name } = resolveUserPanelName(target);

  // Reset badges until the mirror lookup confirms a role.
  applyRoleBadge(upRoleBadge, "");
  applyRoleBadge(chatRoleBadge, "");

  if (upAvatar) {
    void lookupPhoto(target.uid).then((url) => {
      if (url) {
        upAvatar.classList.add("has-photo");
        upAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || name || "U"))}</span>`;
      } else {
        upAvatar.classList.remove("has-photo");
        upAvatar.textContent = firstLetter(uname || name || "U");
      }
    });
  }
  if (upName) upName.textContent = name;
  if (upUsername) upUsername.textContent = uname ? `@${uname}` : "";

  const presence = presenceDetails.get(target.uid) || {};
  const online = presence.online === true || presenceCache.get(target.uid) === true;
  if (upOnlinePill) {
    upOnlinePill.textContent = online ? "● Online now" : "○ Offline";
    upOnlinePill.classList.toggle("is-online", online);
  }

  // Header mirrors the panel identity.
  if (chatName) chatName.textContent = name;

  const settings = await getDoc(doc(db, "settings", currentUser.uid, "contacts", target.uid))
    .catch(() => null);
  const data = settings?.exists() ? settings.data() || {} : {};
  const muted = data.muted === true;
  const blocked = data.blocked === true;

  if (upMuteRow) upMuteRow.classList.toggle("hidden", blocked);
  if (upMuteToggle) {
    upMuteToggle.checked = muted;
    upMuteToggle.disabled = false;
  }
  if (upBlockBtn) {
    upBlockBtn.textContent = blocked ? "Unblock user" : "🚫 Block user";
    upBlockBtn.classList.toggle("danger", !blocked);
    upBlockBtn.disabled = false;
  }
  if (upReportBtn) upReportBtn.disabled = false;
  if (upUnblockHint) {
    upUnblockHint.classList.toggle("hidden", !blocked);
    upUnblockHint.textContent = blocked
      ? "You blocked this user. Unblock to chat again."
      : "";
  }

  // Email-free public profile enrichment.
  try {
    const pub = await getDoc(doc(db, "publicProfiles", target.uid));
    const pd = pub.exists() ? pub.data() || {} : {};
    if (upName && pd.name) upName.textContent = pd.name;
    if (upBioSection && upBio) {
      const parts = [pd.status ? "Status: " + pd.status : "", pd.bio || ""].filter(Boolean);
      if (parts.length) { upBio.textContent = parts.join("\n"); upBioSection.classList.remove("hidden"); }
      else upBioSection.classList.add("hidden");
    }
    if (upMemberSince) {
      const created = pd.createdAt?.toDate ? pd.createdAt.toDate().toLocaleDateString() : null;
      upMemberSince.textContent = created ? `Member since ${created}` : "ChatBox member";
    }
    applyRoleBadge(upRoleBadge, pd.role);
    applyRoleBadge(chatRoleBadge, pd.role);
  } catch (_) { /* mirror is optional */ }

  setUserPanel(true);
}

function setUserPanel(open) {
  if (!userPanel) return;
  userPanelOpen = open;
  userPanel.classList.toggle("open", open);
  userPanel.setAttribute("aria-hidden", String(!open));
  userPanelBackdrop?.classList.toggle("visible", open);
  if (open) document.body.classList.add("profile-overlay-open");
  else if (!reportModal || reportModal.classList.contains("hidden")) {
    document.body.classList.remove("profile-overlay-open");
  }
}

function closeUserPanel() {
  setUserPanel(false);
  userPanelTarget = null;
}

userPanelCloseBtn?.addEventListener("click", closeUserPanel);
userPanelBackdrop?.addEventListener("click", closeUserPanel);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && userPanelOpen) closeUserPanel();
});

upMuteToggle?.addEventListener("change", async () => {
  if (!currentUser || !userPanelTarget) { if (upMuteToggle) upMuteToggle.checked = false; return; }
  const uid = userPanelTarget.uid;
  const muted = upMuteToggle.checked;
  try {
    await setDoc(doc(db, "settings", currentUser.uid, "contacts", uid), { muted }, { merge: true });
    if (muted) mutedUids.add(uid); else mutedUids.delete(uid);
    showAppToast(muted ? "Notifications muted for this user." : "Notifications unmuted.", "success");
  } catch (error) {
    if (upMuteToggle) upMuteToggle.checked = !muted;
    showAppToast(`Could not update: ${error.message}`, "error");
  }
});

/* Remove friend — the button existed in the panel markup but had no
   handler, so clicking it did nothing. Deleting the composite friendship row
   (legacy_id) is allowed by friendships_delete for either participant; the
   accepted request row is removed too so a re-add starts clean. */
upUnfriendBtn?.addEventListener("click", async () => {
  if (!currentUser || !userPanelTarget || !upUnfriendBtn) return;
  const target = userPanelTarget;
  const uid = target.uid;
  const uname = String(target.username || "").replace(/^@+/, "");
  const original = upUnfriendBtn.textContent;
  upUnfriendBtn.disabled = true;
  upUnfriendBtn.textContent = "Removing…";
  try {
    await deleteDoc(doc(db, "friendships", friendshipId(currentUser.uid, uid)));
    await deleteDoc(doc(db, "friendRequests", friendRequestId(currentUser.uid, uid))).catch(() => {});

    friendIds.delete(uid);
    const cached = usersCache.find((user) => user.uid === uid);
    if (cached) {
      cached.__isFriend = false;
      cached.unreadCount = 0;
    }
    if (selectedUser && selectedUser.uid === uid) closeMobileChat();
    closeUserPanel();
    scheduleUserListRender();
    showAppToast(uname ? `Removed @${uname} from your friends.` : "Friend removed.", "success");
  } catch (error) {
    showAppToast(`Could not remove friend: ${error.message}`, "error");
  } finally {
    upUnfriendBtn.disabled = false;
    upUnfriendBtn.textContent = original || "Remove friend";
  }
});

upBlockBtn?.addEventListener("click", async () => {
  if (!currentUser || !userPanelTarget || !upBlockBtn) return;
  const uid = userPanelTarget.uid;
  upBlockBtn.disabled = true;
  try {
    const ref = doc(db, "settings", currentUser.uid, "contacts", uid);
    const snap = await getDoc(ref);
    const blocked = !(snap.exists() && snap.data()?.blocked === true);
    await setDoc(ref, { blocked }, { merge: true });
    upBlockBtn.textContent = blocked ? "Unblock user" : "🚫 Block user";
    upBlockBtn.classList.toggle("danger", !blocked);
    if (upMuteRow) upMuteRow.classList.toggle("hidden", blocked);
    if (upUnblockHint) {
      upUnblockHint.classList.toggle("hidden", !blocked);
      upUnblockHint.textContent = blocked ? "You blocked this user. Unblock to chat again." : "";
    }
    if (blocked) {
      const request = await getFriendRequestBetween(currentUser.uid, uid).catch(() => null);
      const batch = writeBatch(db);
      if (request) batch.delete(doc(db, "friendRequests", request.id));
      batch.delete(doc(db, "friendships", friendshipId(currentUser.uid, uid)));
      await batch.commit().catch(() => {});
      closeUserPanel();
      closeMobileChat();
      showAppToast("User blocked.", "success");
    } else {
      showAppToast("User unblocked. You can add them as a friend again.", "success");
    }
  } catch (error) {
    showAppToast(`Could not update block: ${error.message}`, "error");
  } finally {
    if (upBlockBtn) upBlockBtn.disabled = false;
  }
});

upReportBtn?.addEventListener("click", () => {
  if (!userPanelTarget) return;
  closeUserPanel();
  openReportModal(userPanelTarget);
});

// Header dots menu: "User details" opens the slide-in panel.
document.getElementById("chatMoreMenu")?.addEventListener("click", (event) => {
  const item = event.target.closest("[data-chat-action]");
  if (!item || !selectedUser) return;
  if (item.dataset.chatAction === "details") openUserPanel(selectedUser);
});

/* =========================================================
   ANTI-DEVTOOLS GUARD (right-click / view-source / devtools)
   Warns, logs to the admin Security view. NOT real security —
   the server-side rules are; this is a polite deterrence layer.
   Admins are exempt.
   ========================================================= */

const SEC_LOG_MAX = 5;
let secLogQueue = Promise.resolve();
let secLogRecent = 0;

function logSecurityEvent(type, detail) {
  const user = currentUser || ChatBoxAuth.user();
  if (!user) return;
  const now = Date.now();
  if (now - secLogRecent < 8000) return; // rate-limit bursts
  secLogRecent = now;
  const payload = {
    type: String(type).slice(0, 60),
    uid: user.uid,
    detail: String(detail || "").slice(0, 400),
    page: location.pathname.split("/").pop() || "index.html",
    createdAt: serverTimestamp(),
    status: "open"
  };
  secLogQueue = secLogQueue
    .then(() => addDoc(collection(db, "securityLogs"), payload))
    .catch(() => { });
}

function showSecurityWarning() {
  let warn = document.getElementById("securityWarningToast");
  if (!warn) {
    warn = document.createElement("div");
    warn.id = "securityWarningToast";
    warn.className = "security-warning-toast";
    warn.setAttribute("role", "alert");
    warn.innerHTML = '<div class="swt-icon">⚠</div><div><strong>Security warning</strong><p>Viewing source or opening developer tools is not allowed on ChatBox. This attempt has been reported to the administrator.</p></div>';
    document.body.appendChild(warn);
  }
  warn.classList.add("show");
  clearTimeout(showSecurityWarning._t);
  showSecurityWarning._t = setTimeout(() => warn.classList.remove("show"), 5000);
}

let secWarnCount = 0;
function handleSecurityViolation(type, detail) {
  const admin = adminNavBtn && !adminNavBtn.classList.contains("hidden");
  if (admin) return; // admins can use devtools for moderation
  showSecurityWarning();
  secWarnCount += 1;
  if (secWarnCount <= SEC_LOG_MAX) logSecurityEvent(type, detail);
}

(function installSecurityGuards() {
  document.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    handleSecurityViolation("right_click", "Right-click / long-press blocked");
  });

  document.addEventListener("keydown", (event) => {
    const key = (event.key || "").toLowerCase();
    const blockedCombo =
      key === "f12"
      || (event.ctrlKey && event.shiftKey && ["i", "j", "c", "k", "e"].includes(key))
      || (event.metaKey && event.altKey && ["i", "j", "c"].includes(key))
      || (event.ctrlKey && ["u", "s"].includes(key) && !event.shiftKey)
      || (event.metaKey && event.altKey && key === "u");
    if (blockedCombo) {
      event.preventDefault();
      event.stopPropagation();
      handleSecurityViolation("devtools_shortcut", `Blocked ${event.ctrlKey || event.metaKey ? "Ctrl/Meta" : ""}${event.shiftKey ? "+Shift" : ""}+${key.toUpperCase()} or F12`);
    }
  });

  let devtoolsOpen = false;
  const threshold = 170;
  const isTouchLike = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 700;
  setInterval(() => {
    if (isTouchLike) return; // mobile chrome UI creates false size gaps
    const open = window.outerWidth - window.innerWidth > threshold
      || window.outerHeight - window.innerHeight > threshold;
    if (open && !devtoolsOpen) handleSecurityViolation("devtools_open", "Developer tools window detected (size heuristic)");
    devtoolsOpen = open;
  }, 2500);
})();

/* =========================================================
   DYNAMIC TAB TITLE (unread count)
   ========================================================= */

function updateTabTitle() {
  const total = usersCache.reduce((sum, u) => sum + (mutedUids.has(u.uid) ? 0 : (u.unreadCount || 0)), 0);
  document.title = total > 0 ? `(${total}) ChatBox` : "ChatBox";
}
const _renderUsersForTitle = renderUsers;
renderUsers = function (...args) {
  const result = _renderUsersForTitle(...args);
  Promise.resolve(result).finally(updateTabTitle).catch(() => {});
  return result;
};

/* =========================================================
   PROFILE PAGE (own account — edit name anytime,
   username once per 30 days)
   ========================================================= */

let profilePageOpen = false;
const USERNAME_LOCK_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function usernameLockRemaining(usernameChangedAt) {
  if (!usernameChangedAt) return 0;
  const changedAt = typeof usernameChangedAt === "number"
    ? usernameChangedAt
    : (usernameChangedAt.toMillis ? usernameChangedAt.toMillis() : 0);
  if (!changedAt) return 0;
  return Math.max(0, changedAt + USERNAME_LOCK_MS - Date.now());
}

function formatLockRemaining(ms) {
  const days = Math.ceil(ms / 86400000);
  if (days > 1) return `${days} days`;
  const hours = Math.max(1, Math.ceil(ms / 3600000));
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

function setProfilePage(open) {
  if (!profilePage) return;
  profilePageOpen = open;
  profilePage.classList.toggle("hidden", !open);
  document.body.classList.toggle("profile-overlay-open", open);
  profileNavBtnEl?.classList.toggle("active", open);
  // The profile is its own page: the URL reflects it and can be opened directly.
  try {
    if (open && location.hash !== PROFILE_ROUTE) {
      history.replaceState(null, "", PROFILE_ROUTE);
    } else if (!open && location.hash === PROFILE_ROUTE) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  } catch (_) { /* non-browser context */ }
  if (open) void fillProfilePage();
}

const PROFILE_ROUTE = "#/profile";

// chat.html#/profile opens the profile as soon as the session is ready.
if (location.hash === PROFILE_ROUTE) {
  let hashTries = 0;
  const hashTimer = setInterval(() => {
    if (currentUser) { clearInterval(hashTimer); setProfilePage(true); }
    else if (++hashTries > 60) clearInterval(hashTimer);
  }, 500);
}  profileNavBtnEl?.addEventListener("click", () => setProfilePage(!profilePageOpen));
  // The sidebar identity is a shortcut to your profile too.
  myName?.addEventListener("click", () => setProfilePage(true));
  myName?.style && (myName.style.cursor = "pointer");
profilePageCloseBtn?.addEventListener("click", () => setProfilePage(false));
profilePageBackdrop?.addEventListener("click", () => setProfilePage(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && profilePageOpen) setProfilePage(false);
});

function showProfilePageMessage(text, type = "success") {
  if (!profilePageMessage) return;
  profilePageMessage.textContent = text;
  profilePageMessage.style.color = type === "error" ? "#dc2626" : "#059669";
  clearTimeout(showProfilePageMessage._t);
  showProfilePageMessage._t = setTimeout(() => { if (profilePageMessage) profilePageMessage.textContent = ""; }, 6000);
}

async function fillProfilePage() {
  const user = currentUser || ChatBoxAuth.user();
  if (!user) return;

  let data = {};
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) data = snap.data() || {};
  } catch (_) {}

  const uname = String(data.username || myProfile.username || "").replace(/^@+/, "");
  const name = String(data.name || user.displayName || "").trim();

  myProfile.uid = user.uid;
  myProfile.name = name;
  myProfile.username = uname;
  myProfile.usernameChangedAt = data.usernameChangedAt || null;
  myProfile.emailVerified = data.emailVerified;
  myProfile.status = String(data.status || "").slice(0, 120);
  myProfile.createdAt = data.createdAt || null;
  myProfile.createdAtMs = data.createdAt?.toDate ? data.createdAt.toDate().getTime() : (typeof data.createdAtMs === "number" ? data.createdAtMs : myProfile.createdAtMs);
  const profileStatusInput = document.getElementById("profileStatusInput");
  if (profileStatusInput) profileStatusInput.value = myProfile.status || "";
  const profileBirthdayInput = document.getElementById("profileBirthdayInput");
  if (profileBirthdayInput) profileBirthdayInput.value = String(data.birthday || "");
  const profilePreviewStatus = document.getElementById("profilePreviewStatus");
  if (profilePreviewStatus) { profilePreviewStatus.textContent = myProfile.status ? myProfile.status : "Set a status — what are you up to?"; profilePreviewStatus.classList.toggle("muted", !myProfile.status); }

  if (profileAvatarLarge) {
    const existing = profileAvatarLarge.querySelector("img");
    const url = safePhotoURL(data.photoURL || "");
    if (url && !existing) {
      profileAvatarLarge.classList.add("has-photo");
      profileAvatarLarge.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || name || "U"))}</span>`;
    } else if (!url && existing) {
      profileAvatarLarge.classList.remove("has-photo");
      profileAvatarLarge.textContent = firstLetter(uname || name || "U");
    }
  }
  if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.toggle("hidden", !data.photoURL);
  void lookupPhoto(user.uid).then((url) => { if (url && profileAvatarLarge && !profileAvatarLarge.querySelector("img")) {
    profileAvatarLarge.classList.add("has-photo");
    profileAvatarLarge.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || name || "U"))}</span>`;
    if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.remove("hidden");
  } });
  if (profilePreviewName) profilePreviewName.textContent = name || uname || "User";
  if (profilePreviewUsername) profilePreviewUsername.textContent = uname ? `@${uname}` : "@—";
  if (profileEmailInput) profileEmailInput.value = user.email || "";

  // Account details from account creation (member since / provider / status).
  const providerId = String(user.providerData?.[0]?.providerId || "password");
  const providerLabel = providerId.includes("google") ? "Google account"
    : providerId.includes("password") ? "Email + password" : providerId;
  if (profileProvider) profileProvider.textContent = providerLabel;
  if (profileMemberSince) {
    const created = data.createdAt?.toDate
      ? data.createdAt.toDate().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
      : null;
    profileMemberSince.textContent = created || "—";
  }
  if (profileVerified) {
    const verified = isTrustedVerified(user) || data.emailVerified === true;
    profileVerified.textContent = verified ? "✓ Verified" : "⏳ Not verified yet";
    profileVerified.style.color = verified ? "#059669" : "#b45309";
  }
  void lookupRole(user.uid).then((role) => applyRoleBadge(profilePreviewRole, role));
  if (profileNameInput) profileNameInput.value = name;
  if (profileUsernameInput) {
    profileUsernameInput.value = uname;
    const remaining = usernameLockRemaining(myProfile.usernameChangedAt);
    const locked = remaining > 0;
    profileUsernameInput.readOnly = locked;
    if (profileUsernameHint) {
      profileUsernameHint.textContent = locked
        ? `🔒 You can change your username again in ${formatLockRemaining(remaining)}.`
        : "You can change your username once every 30 days.";
    }
  }
}

/* ── Profile-photo upload ───────────────────────────────────
   Client-side resize to 256×256 JPEG (~28KB) → data-URL in the public
   mirror. No storage bucket needed; visible to everyone, everywhere.
   Self-write only — the rules reject any other uid.
------------------------------------------------------------- */
function fileToCompressedDataURL(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) return reject(new Error("Choose a PNG, JPEG, WebP or GIF image."));
    if (file.size > 8 * 1024 * 1024) return reject(new Error("Image too large — pick one under 8 MB."));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file is not a valid image."));
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 256; canvas.height = 256;
        const ctx = canvas.getContext("2d");
        // Center-crop to square, then downscale — no distortion.
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
        let out = canvas.toDataURL("image/jpeg", 0.82);
        if (out.length > 38000) out = canvas.toDataURL("image/jpeg", 0.68);
        if (out.length > 38000) return reject(new Error("Image could not be compressed small enough — try another."));
        resolve(out);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function applyMyPhotoEverywhere(url) {
  photoCache.set(currentUser?.uid || "", url);
  const paint = (el) => {
    if (!el) return;
    if (url) {
      el.classList.add("has-photo");
      const fb = el.getAttribute("data-fallback") || el.textContent || "?";
      el.setAttribute("data-fallback", fb);
      el.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(fb)}</span>`;
    } else {
      el.classList.remove("has-photo");
      el.textContent = el.getAttribute("data-fallback") || "?";
    }
  };
  paint(myAvatar); paint(chatAvatar); paint(profileAvatarLarge); paint(ppAvatar);
  const panelAvatar = document.getElementById("upAvatar");
  paint(panelAvatar);
  // Nav-rail profile avatar (top-right icon shows YOUR photo too).
  const navAvatar = document.getElementById("navProfileAvatar");
  if (navAvatar) {
    if (url) {
      navAvatar.classList.add("has-photo");
      navAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async">`;
    } else {
      navAvatar.classList.remove("has-photo");
      navAvatar.textContent = "?";
    }
  }
}

profilePhotoBtn?.addEventListener("click", () => profilePhotoInput?.click());

profilePhotoInput?.addEventListener("change", async () => {
  const user = currentUser || ChatBoxAuth.user();
  const file = profilePhotoInput?.files?.[0];
  if (profilePhotoInput) profilePhotoInput.value = "";
  if (!user || !file) return;
  profilePhotoBtn && (profilePhotoBtn.disabled = true);
  try {
    const dataUrl = await fileToCompressedDataURL(file);
    await syncPublicProfile(user.uid, { photoURL: dataUrl });
    await setDoc(doc(db, "users", user.uid), { photoURL: dataUrl }, { merge: true }).catch(() => {});
    applyMyPhotoEverywhere(dataUrl);
    if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.remove("hidden");
    showProfilePageMessage("Profile photo updated — visible to everyone now.");
  } catch (error) {
    showProfilePageMessage(error?.message || "Could not upload that image.", "error");
  } finally {
    if (profilePhotoBtn) profilePhotoBtn.disabled = false;
  }
});

profileRemovePhotoBtn?.addEventListener("click", async () => {
  const user = currentUser || ChatBoxAuth.user();
  if (!user) return;
  try {
    await syncPublicProfile(user.uid, { photoURL: "" });
    await setDoc(doc(db, "users", user.uid), { photoURL: "" }, { merge: true }).catch(() => {});
    applyMyPhotoEverywhere("");
    if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.add("hidden");
    showProfilePageMessage("Profile photo removed.");
  } catch (_) {
    showProfilePageMessage("Could not remove the photo — try again.", "error");
  }
});

profileViewPublicBtn?.addEventListener("click", () => {
  setProfilePage(false);
  if (myProfile.uid) {
    openPublicProfile({ uid: myProfile.uid, username: myProfile.username });
  }
});

profileSaveBtn?.addEventListener("click", async () => {
  const user = currentUser || ChatBoxAuth.user();
  if (!user || !profileSaveBtn) return;

  const newName = (profileNameInput?.value || "").trim().slice(0, 40);
  const newUsername = (profileUsernameInput?.value || "").trim().replace(/^@+/, "").toLowerCase();
  const oldUsername = String(myProfile.username || "").replace(/^@+/, "").toLowerCase();

  if (!newName) return showProfilePageMessage("Name cannot be empty.", "error");
  if (!/^[a-z0-9_]{3,24}$/.test(newUsername)) {
    return showProfilePageMessage("Username must be 3–24 characters: a-z, 0-9, underscore.", "error");
  }

  const remaining = usernameLockRemaining(myProfile.usernameChangedAt);
  const usernameChanging = newUsername !== oldUsername;

  if (usernameChanging && remaining > 0) {
    return showProfilePageMessage(`🔒 Username locked — try again in ${formatLockRemaining(remaining)}.`, "error");
  }

  profileSaveBtn.disabled = true;
  const originalLabel = profileSaveBtn.textContent;
  profileSaveBtn.textContent = "Saving…";

  try {
    if (usernameChanging) {
      // 1) Is the new username free?
      const newClaim = await getDoc(doc(db, "usernames", newUsername));
      if (newClaim.exists() && newClaim.data()?.uid !== user.uid) {
        throw new Error("That username is already taken.");
      }

      // 2) Move the claim (rules enforce the 30-day lock server-side too).
      const nowMs = Date.now();
      if (oldUsername) {
        await deleteDoc(doc(db, "usernames", oldUsername));
      }
      await setDoc(doc(db, "usernames", newUsername), {
        uid: user.uid,
        username: newUsername,
        usernameChangedAt: nowMs,
        createdAt: serverTimestamp()
      });

      // 3) Update private profile.
      await setDoc(doc(db, "users", user.uid), {
        username: newUsername,
        name: newName,
        status: String(document.getElementById("profileStatusInput")?.value||"").trim().slice(0,120),
        birthday: String(document.getElementById("profileBirthdayInput")?.value||"").trim(),
        usernameChangedAt: nowMs,
        lastSeen: serverTimestamp()
      }, { merge: true });

      // 4) Update the public mirror.
      await syncPublicProfile(user.uid, {
        username: newUsername,
        name: newName,
        status: String(document.getElementById("profileStatusInput")?.value||"").trim().slice(0,120),
        birthday: String(document.getElementById("profileBirthdayInput")?.value||"").trim(),
        usernameChangedAt: nowMs,
        lastSeen: serverTimestamp()
      });

      myProfile.username = newUsername;
      myProfile.usernameChangedAt = nowMs;
    } else {
      // Name-only change (status/photo edits land here too).
      const nextStatus = String(document.getElementById("profileStatusInput")?.value||"").trim().slice(0,120);
      const birthdayRaw = String(document.getElementById("profileBirthdayInput")?.value||"").trim();
      if (birthdayRaw && !/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(birthdayRaw)) {
        showProfilePageMessage("Birthday must look like 04-18 (month-day).", "error");
        return;
      }
      const nextBirthday = birthdayRaw;
      await setDoc(doc(db, "users", user.uid), {
        name: newName,
        status: nextStatus,
        birthday: nextBirthday,
        lastSeen: serverTimestamp()
      }, { merge: true });
      await syncPublicProfile(user.uid, {
        name: newName,
        status: nextStatus,
        birthday: nextBirthday,
        lastSeen: serverTimestamp()
      });
      myProfile.status = nextStatus;
      myProfile.birthday = nextBirthday;
    }

    try { await updateProfile(user, { displayName: newName }); } catch (_) {}

    myProfile.name = newName;
    showProfilePageMessage("Profile updated ✓");
    showAppToast("Profile updated", "success");
    void fillProfilePage();
    myName.textContent = myProfile.username ? `@${myProfile.username}` : newName;
    myAvatar.textContent = firstLetter(myProfile.username || newName);
  } catch (error) {
    console.error("Profile update failed:", error);
    showProfilePageMessage(error.message || "Could not update profile.", "error");
  } finally {
    profileSaveBtn.disabled = false;
    profileSaveBtn.textContent = originalLabel;
  }
});

/* =========================================================
   DELETE ACCOUNT (profile danger zone)
   Two-step confirm: reveal → type DELETE → cleanup → Auth delete.
   ========================================================= */

const profileDeleteAccountBtn = document.getElementById("profileDeleteAccountBtn");
const profileDeleteConfirm = document.getElementById("profileDeleteConfirm");
const profileDeleteInput = document.getElementById("profileDeleteInput");
const profileDeleteCancelBtn = document.getElementById("profileDeleteCancelBtn");
const profileDeleteConfirmBtn = document.getElementById("profileDeleteConfirmBtn");

profileDeleteAccountBtn?.addEventListener("click", () => {
  profileDeleteConfirm?.classList.remove("hidden");
  profileDeleteAccountBtn.classList.add("hidden");
  // Clerk accounts are Google accounts: the session is the credential.
  profileDeleteInput?.focus();
});

profileDeleteCancelBtn?.addEventListener("click", () => {
  profileDeleteConfirm?.classList.add("hidden");
  profileDeleteAccountBtn?.classList.remove("hidden");
  if (profileDeleteInput) profileDeleteInput.value = "";
  if (profileDeleteConfirmBtn) profileDeleteConfirmBtn.disabled = true;
});

profileDeleteInput?.addEventListener("input", () => {
  if (profileDeleteConfirmBtn) {
    profileDeleteConfirmBtn.disabled = (profileDeleteInput.value || "").trim().toUpperCase() !== "DELETE";
  }
});

profileDeleteConfirmBtn?.addEventListener("click", async () => {
  const user = currentUser || ChatBoxAuth.user();
  if (!user || !profileDeleteConfirmBtn) return;
  if ((profileDeleteInput?.value || "").trim().toUpperCase() !== "DELETE") return;

  // No password step: a Clerk/Google session is the only credential.

  profileDeleteConfirmBtn.disabled = true;
  profileDeleteConfirmBtn.textContent = "Deleting…";

  try {
    // The Clerk session is the only credential; there is no Firebase password
    // to re-authenticate before deleting the account.
    const uid = user.uid;
    // Read the username FRESH — myProfile may not be populated yet if the
    // profile page was just opened (async fill). An orphaned claim would
    // permanently block re-registration with that handle.
    let username = String(myProfile.username || "").replace(/^@+/, "").toLowerCase();
    try {
      const freshProfile = await getDoc(doc(db, "users", uid));
      const freshUname = String(freshProfile.exists() ? freshProfile.data()?.username : "").replace(/^@+/, "").toLowerCase();
      if (freshUname) username = freshUname;
    } catch (_) { /* fall back to the cached value */ }

    // 1) Release the username claim so the handle becomes available again
    //    (rules let the owner delete it any time — the 30-day lock only
    //    guards claim MOVES, not account deletion).
    if (username && /^[a-z0-9_]{3,24}$/.test(username)) {
      const claim = await getDoc(doc(db, "usernames", username)).catch(() => null);
      if (claim?.exists() && claim.data()?.uid === uid) {
        await deleteDoc(doc(db, "usernames", username)).catch(() => {});
      }
    }

    // 2) Wipe friends: friendships + every request in either direction.
    try {
      const friendSnaps = await getDocs(collection(db, "friendships"));
      await Promise.all(friendSnaps.docs
        .filter((d) => d.data()?.user1Id === uid || d.data()?.user2Id === uid)
        .map((d) => deleteDoc(d.ref).catch(() => {})));
    } catch (_) {}
    try {
      const reqSnaps = await getDocs(collection(db, "friendRequests"));
      await Promise.all(reqSnaps.docs
        .filter((d) => d.data()?.senderId === uid || d.data()?.receiverId === uid)
        .map((d) => deleteDoc(d.ref).catch(() => {})));
    } catch (_) {}

    // 3) Private profile + public mirror (unread subcollection entries
    //    become orphaned and inaccessible — harmless).
    await Promise.allSettled([
      deleteDoc(doc(db, "users", uid)),
      deleteDoc(doc(db, "publicProfiles", uid))
    ]);

    // 4) Finally remove the Auth account (rules don't apply to Auth).
    await deleteAuthUser(user);

    showAppToast("Account deleted. Goodbye 👋", "success");
    window.location.replace("index.html?account=removed");
  } catch (error) {
    const code = String(error?.code || "");
    if (code.includes("wrong-password")) {
      showProfilePageMessage("That password is incorrect. Nothing was deleted.", "error");
    } else if (code.includes("requires-recent-login")) {
      showProfilePageMessage("For safety, please sign out, sign back in, then delete your account.", "error");
    } else if (code.includes("too-many-requests")) {
      showProfilePageMessage("Too many attempts — wait a moment and try again.", "error");
    } else {
      showProfilePageMessage(error?.message || "Could not delete the account.", "error");
    }
    profileDeleteConfirmBtn.disabled = false;
    profileDeleteConfirmBtn.textContent = "Delete forever";
  }
});
