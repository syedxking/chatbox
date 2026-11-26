/* =========================================================
   ROLES (owner / admin / member)
   The role/photo kit (caches, sanitizers, badges, lookups) lives in
   js/roles.js and is imported from there.
   ========================================================= */

let roleCacheVersion = 0; // bumped by the live role watcher

async function renderAddFriendResults() {
  if (!addFriendResults || !currentUser) return;
  const term = addFriendSearch?.value.trim().toLowerCase() || "";
  if (!term) {
    addFriendResults.innerHTML = '<span class="search-hint">Start typing to find people.</span>';
    return;
  }

  const termBare = term.replace(/^@+/, "");
  if (!termBare) {
    addFriendResults.innerHTML = '<span class="search-hint">Start typing a username.</span>';
    return;
  }

  // Friend requests are sent by USERNAME — names and emails are never searched.
  // 1) Exact match first (owner of the exact handle always ranks on top).
  // 2) Directory matches (prefix + substring) below.
  const hasExact = (user) =>
    String(user.username || "").replace(/^@+/, "").toLowerCase() === termBare;
  const matches = usersCache.filter((user) => {
    const username = String(user.username || "").replace(/^@+/, "").toLowerCase();
    return username && (username.startsWith(termBare) || username.includes(termBare));
  }).sort((a, b) => {
    const aExact = hasExact(a) ? 0 : 1;
    const bExact = hasExact(b) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aIdx = String(a.username || "").toLowerCase().indexOf(termBare);
    const bIdx = String(b.username || "").toLowerCase().indexOf(termBare);
    if (aIdx !== bIdx) return aIdx - bIdx;
    return String(a.username || "").localeCompare(String(b.username || ""), undefined, { sensitivity: "base" });
  }).slice(0, 20);

  // 3) Direct probe: a user whose username contains the term only partially
  //    may be missing from the directory cache — query the claim directly.
  if (!matches.some(hasExact) && /^[a-z0-9_]{3,24}$/.test(termBare)) {
    try {
      const claim = await getDoc(doc(db, "usernames", termBare));
      if (claim.exists()) {
        const data = claim.data() || {};
        const uid = data.uid || claim.id;
        if (uid !== currentUser.uid && !matches.some((user) => user.uid === uid)) {
          matches.unshift({ uid, username: termBare, name: termBare, __isFriend: friendIds.has(uid) });
        }
      }
    } catch (_) { /* rules deny — directory results are enough */ }
  }

  if (!matches.length) {
    addFriendResults.innerHTML = `<span class="search-hint">No user found for “${escapeHTML(termBare)}”. Usernames are 3–24 characters — ask your friend for their exact @handle.</span>`;
    return;
  }

  if (!matches.length) {
    addFriendResults.innerHTML = `<span class="search-hint">No user found for “${escapeHTML(termBare)}”.</span>`;
    return;
  }

  addFriendResults.innerHTML = matches.map((user) => `
    <article class="add-friend-result" data-user-id="${escapeHTML(user.uid)}">
      <div class="avatar" data-photo-uid="${escapeHTML(user.uid)}">${escapeHTML(firstLetter(user.username))}</div>
      <div class="add-friend-result-info">
        <strong class="af-name">${escapeHTML(String(user.name || "").trim() || `@${String(user.username || "").replace(/^@+/, "")}`)}</strong>
        <small class="af-username">@${escapeHTML(String(user.username || "").replace(/^@+/, ""))}</small>
        <small class="af-state"><span class="role-slot" data-role-uid="${escapeHTML(user.uid)}"></span>ChatBox member</small>
      </div>
      <button class="friend-action result-action" type="button" data-add-user="${escapeHTML(user.uid)}" data-add-username="${escapeHTML(String(user.username || "").replace(/^@+/, ""))}">Add friend</button>
    </article>
  `).join("");

  // Enrich the display name + role from the email-free public mirror (search
  // is username-driven; the real name fills in only if the profile has one).
  await Promise.all(matches.map(async (user) => {
    try {
      const pub = await getDoc(doc(db, "publicProfiles", user.uid));
      if (!pub.exists()) return;
      const pubName = String(pub.data()?.name || "").trim();
      if (pubName && !user.name) {
        const card = addFriendResults.querySelector(`[data-user-id="${CSS.escape(user.uid)}"] .af-name`);
        if (card) card.textContent = pubName;
      }
      // Profile photo (public mirror only — sanitised the same way as avatars).
      const photo = safePhotoURL(pub.data()?.photoURL || "");
      if (photo) {
        const av = addFriendResults.querySelector(`.avatar[data-photo-uid="${CSS.escape(user.uid)}"]`);
        if (av) {
          av.classList.add("has-photo");
          av.innerHTML = `<img src="${escapeHTML(photo)}" alt="" loading="lazy" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(user.username || user.name))}</span>`;
        }
      }

      const role = normalizeRole(pub.data()?.role);
      if (role) {
        const slot = addFriendResults.querySelector(`[data-user-id="${CSS.escape(user.uid)}"] .role-slot`);
        if (slot) slot.innerHTML = roleBadgeHTML(role);
      }
    } catch (_) { /* cosmetic only */ }
  }));

  await Promise.all(matches.map(async (user) => {
    const state = await getRequestButtonState(user);
    const button = addFriendResults.querySelector(`[data-add-user="${CSS.escape(user.uid)}"]`);
    if (button) {
      button.textContent = state.label;
      button.disabled = state.disabled;
    }
  }));
}

let addFriendSearchTimer = null;
addFriendSearch?.addEventListener("input", () => {
  // Debounce so rapid typing doesn't fire a Firestore probe per keystroke.
  clearTimeout(addFriendSearchTimer);
  addFriendSearchTimer = setTimeout(() => renderAddFriendResults(), 220);
});

addFriendResults?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-add-user]");
  if (!button) {
    // Tapping anywhere else on the row opens that person's profile first —
    // people want to check who they are adding before sending a request.
    const row = event.target.closest("[data-user-id]");
    if (row) {
      const uid = row.dataset.userId;
      const found = usersCache.find((item) => item.uid === uid);
      void openPublicProfile(found || {
        uid,
        username: String(row.querySelector(".af-username")?.textContent || "").replace(/^@+/, "").trim(),
        name: String(row.querySelector(".af-name")?.textContent || "").trim()
      });
    }
    return;
  }
  const uid = button.dataset.addUser;
  // The direct-probe result is intentionally not in usersCache — rebuild it
  // from the username stamped on the button.
  const unameAttr = String(button.dataset.addUsername || "").replace(/^@+/, "");
  const user = usersCache.find((item) => item.uid === uid)
    || { uid, username: unameAttr, name: unameAttr };
  button.disabled = true;
  try {
    await sendFriendRequestTo(user);
  } catch (error) {
    showAppToast(error.message, "error");
    button.disabled = false;
  }
});

async function respondToFriendRequest(requestId, status, senderId) {
  let requestRef = doc(db, "friendRequests", requestId);
  let snapshot = await getDoc(requestRef);
  /* A notification written by an older client stored a generated id instead
     of the request's own id, so the lookup above misses a request that is
     really there. The pair id is derived from the two profiles, so it always
     finds the row and lets the receiver answer it. */
  if (!snapshot.exists() && senderId && currentUser) {
    requestRef = doc(db, "friendRequests", friendRequestId(senderId, currentUser.uid));
    snapshot = await getDoc(requestRef);
  }
  if (!snapshot.exists()) throw new Error("This friend request is no longer available.");
  const request = snapshot.data();
  if (request.receiverId !== currentUser?.uid) throw new Error("Only the receiver can respond.");
  const resolvedId = snapshot.id || requestId;
  await updateDoc(requestRef, { status, respondedAt: serverTimestamp() });
  await setDoc(doc(db, "notifications", currentUser.uid, "items", resolvedId), {
    type: "friend_request",
    requestId: resolvedId,
    senderId: request.senderId,
    senderName: request.senderName || "Someone",
    receiverId: currentUser.uid,
    status
  }, { merge: true });
  if (status === "accepted") {
    await setDoc(doc(db, "friendships", friendshipId(request.senderId, request.receiverId)), {
      user1Id: [request.senderId, request.receiverId].sort()[0],
      user2Id: [request.senderId, request.receiverId].sort()[1],
      createdAt: serverTimestamp()
    });
    friendIds.add(request.senderId);
    friendIds.add(request.receiverId);
    usersCache.forEach((user) => { user.__isFriend = friendIds.has(user.uid); });
    await renderUsers();
  }
}

notificationsList?.addEventListener("click", async (event) => {
  const action = event.target.closest("[data-request-action]");
  const request = event.target.closest("[data-request-id]");
  if (!action || !request) return;
  try {
    const known = incomingRequests.find((entry) => entry.id === request.dataset.requestId) || {};
    await respondToFriendRequest(
      request.dataset.requestId,
      action.dataset.requestAction === "accept" ? "accepted" : "declined",
      known.senderId
    );
  } catch (error) {
    showAppToast(error.message, "error");
  }
});

notificationsBtn?.addEventListener("click", () => {
  const isOpen = !notificationsPanel?.classList.contains("hidden");
  toggleNotifications(!isOpen);
});

closeNotificationsBtn?.addEventListener("click", () => {
  toggleNotifications(false);
});

addFriendBtn?.addEventListener("click", () => {
  const isOpen = !addFriendPanel?.classList.contains("hidden");
  toggleAddFriend(!isOpen);
});

closeAddFriendBtn?.addEventListener("click", () => toggleAddFriend(false));


chatNavBtn?.addEventListener("click", () => {
  updatesPanel?.classList.add("hidden");
  updatesNavBtn?.classList.remove("active");
  notificationsPanel?.classList.add("hidden");
  notificationsBtn?.classList.remove("active");
  addFriendPanel?.classList.add("hidden");
  addFriendBtn?.classList.remove("active");
  chatNavBtn.classList.add("active");
});




