/* =========================================================
   AUTH STATE
   ========================================================= */

/* =========================================================
   LEGACY ACCOUNT MIGRATION
   Accounts created before the username/privacy system (or whose writes
   failed under the old rules) get their username claim + public profile
   mirror seeded automatically the first time they sign in.
   ========================================================= */

async function ensureLegacyAccountRecords(user) {
  if (!user) return;
  try {
    const profileSnap = await getDoc(doc(db, "users", user.uid));
    const data = profileSnap.exists() ? (profileSnap.data() || {}) : {};

    // 1) Seed the username claim when missing.
    const username = String(data.username || "").replace(/^@+/, "").toLowerCase();
    if (username && /^[a-z0-9_]{3,24}$/.test(username)) {
      const claimRef = doc(db, "usernames", username);
      const claim = await getDoc(claimRef).catch(() => null);
      if (claim && !claim.exists()) {
        // create-only: if another user already claimed this handle, the rules
        // reject the write and we leave the existing claim untouched.
        await setDoc(claimRef, {
          uid: user.uid,
          username,
          usernameChangedAt: data.usernameChangedAt ?? null,
          createdAt: serverTimestamp()
        }).catch(() => {});
      }
    }

    // 2) Seed the public profile mirror when missing.
    const mirrorRef = doc(db, "publicProfiles", user.uid);
    const mirror = await getDoc(mirrorRef).catch(() => null);
    if (mirror && !mirror.exists()) {
      await syncPublicProfile(user.uid, {
        uid: user.uid,
        username,
        name: data.name || user.displayName || "User",
        photoURL: data.photoURL || "",
        bio: data.bio || "",
        online: false,
        createdAt: data.createdAt || serverTimestamp(),
        usernameChangedAt: data.usernameChangedAt ?? null
      }).catch(() => {});
    }

    // 3) Copy a claim's username onto the private profile when only the
    //    claim knows it (pre-registration profiles).
    if (username && !data.username) {
      await setDoc(doc(db, "users", user.uid), { username }, { merge: true }).catch(() => {});
    }
  } catch (error) {
    console.warn("Legacy account migration skipped:", error?.message || error);
  }
}

/* Realtime listeners for the chat page. Started before any profile read so
   friends, groups and warnings show up immediately after login. */
function startChatDataListeners(user) {
  updateVerificationBadge();
  startOwnProfileGuard();
  startWarningsListener(user);
  startUsersListener();
  startFriendshipsListener();
  startFriendRequestListener();
  startGroupListener();
  void setMyPresence(true);
}

async function handleAuthUser(user) {

    if (!user) {
      clearInterval(accountSessionGuardTimer);
      accountSessionGuardTimer = null;
      accountSessionGuardRunning = false;
      clearInterval(supabaseProfileGuardTimer);
      supabaseProfileGuardTimer = null;
      if (new URLSearchParams(window.location.search).get("account") === "removed" && authMessage) {
        authMessage.classList.add("success");
        authMessage.textContent = "This account is no longer available. Please contact the administrator if you think this was a mistake.";
      }
    }

    if (user) {

      currentUser = user;
      // A password link inside the onboarding flow re-fires this callback.
      // Let the flow finish its writes and navigate on its own.
      if (profileSetupSaving) return;

      // Fire the realtime listeners first. Everything below reads profile
      // documents, and on a cold connection those reads took up to 20s — long
      // enough that the list sat on "Loading users..." before anything ran.
      if (isChatPage) startChatDataListeners(user);
      // Warm the verified-state helper immediately (Google accounts are
      // verified by Google; others may already have the mirror flag set).
      // One mirror read serves both the verified flag and the role — this
      // used to be two sequential reads of the same document.
      let mirrorData = null;
      try {
        const mirrorSnap = await getDoc(doc(db, "publicProfiles", user.uid));
        mirrorData = mirrorSnap.exists() ? (mirrorSnap.data() || {}) : null;
        if (mirrorData?.emailVerified === true) myProfile.emailVerified = true;
      } catch (_) {}
      startAccountSessionGuard();
      // Resolve my role early (drives the admin nav + own badge) then watch it live.
      // The linked profile is authoritative: the mirror read can arrive empty
      // on a cold boot, which used to leave a real admin without the nav.
      // Never overwrite a known role with an unresolved "" — a second boot
      // event (or a slow mirror read) used to hide the admin nav again.
      const resolvedRole = normalizeRole(mirrorData?.role) || normalizeRole(user.role);
      if (resolvedRole) roleCache.set(user.uid, resolvedRole);
      isAdmin = isConfiguredAdmin(user.uid);
      adminNavBtn?.classList.toggle("hidden", !isAdmin);
      startRoleWatch();


      // Allow unverified users into the app. Messaging is gated separately.
      if (!isChatPage) {
        // Google accounts without a username must set one up first.
        // (Registration just wrote one — never race it.)
        if (!registrationJustCompleted && !(await hasUsername(user))) {
          openUsernameSetup(user);
          return;
        }
        window.location.replace("chat.html");
        return;
      }

      // Username gate — the listeners above are already painting the sidebar.
      if (!registrationJustCompleted && !(await hasUsername(user))) {
        openUsernameSetup(user);
      }


      let name = user.displayName || user.email?.split("@")[0] || "User";
      let usernameLabel = "";
      try {
        const ownSnap = await getDoc(doc(db, "users", user.uid));
        if (ownSnap.exists()) {
          const own = ownSnap.data() || {};
          name = resolveUserDisplayName({ ...own, displayName: user.displayName, email: user.email });
          usernameLabel = String(own.username || "").replace(/^@+/, "");
        }
      } catch (_) {}

      // No username on the profile: guarantee the claim card is reachable even
      // if the earlier gate was skipped by a race or a stale cached bundle.
      if (!usernameLabel) {
        const openCard = document.getElementById("usernameSetupModal");
        if (!openCard || openCard.classList.contains("hidden")) {
          showIdentityBanner();
          window.setTimeout(() => {
            const card = document.getElementById("usernameSetupModal");
            if (card && !card.classList.contains("hidden")) return;
            openUsernameSetup(user);
          }, 800);
        }
      }

      myName.textContent = usernameLabel && name.toLowerCase() !== usernameLabel.toLowerCase()
        ? `${name} / ${usernameLabel}`
        : (usernameLabel || name);

      myAvatar.textContent =
        firstLetter(usernameLabel || name);
      myAvatar.setAttribute("data-fallback", firstLetter(usernameLabel || name));
      void lookupPhoto(user.uid).then((url) => {
        if (url && myAvatar) {
          myAvatar.classList.add("has-photo");
          myAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(usernameLabel || name))}</span>`;
        }
        // Mirror the photo onto the nav-rail profile icon.
        const navAvatar = document.getElementById("navProfileAvatar");
        if (navAvatar && url) {
          navAvatar.classList.add("has-photo");
          navAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async">`;
        }
      });


      /*
       IMPORTANT FIX:

       Every logged-in user gets a Firestore
       profile document.
      */

      // Enforcement: banned accounts are locked out, suspensions are timed.
      // On the new stack js/data.js routes this read to public.profiles; the
      // Clerk boot already checked it before starting any listener.
      try {
        const profileSnap = await getDoc(doc(db, "users", user.uid));
        const restriction = getAccountRestriction(profileSnap.exists() ? profileSnap.data() : null);
        if (restriction) {
          showAccountRestriction(restriction);
          // Keep watching so an admin lift reboots the app (the boot returned
          // before the normal guard/listeners were started).
          startOwnProfileGuard();
          return;
        }
      } catch (error) {
        console.error("Restriction check failed:", error);
      }

      // Sync verification flag only when Auth actually verified the email.
      // Google accounts are verified by Google — persist that so the badge
      // and composer never lock them out.
      if (isTrustedVerified(user)) {
        try {
          await setDoc(doc(db, "users", user.uid), { emailVerified: true }, { merge: true });
          void syncPublicProfile(user.uid, { emailVerified: true });
        } catch (error) {
          console.error("Could not sync verification status:", error);
        }
      }

      // Backfill username claim + public mirror for older accounts.
      void ensureLegacyAccountRecords(user);

      updateVerificationBadge();
      // Never bury the identity setup under the welcome/announcement popup:
      // the claim card must be the first thing a new account sees.
      if (!usernameSetupActive) {
        const welcomed = maybeShowWelcomePopup(user);
        if (!welcomed) void checkUnseenAnnouncementPopup(user);
      }

      try {

        await setDoc(
          doc(db, "users", user.uid),
          {

            uid: user.uid,

            name: name,

            email: user.email || "",

            online: true,

            lastSeen: serverTimestamp()

          },

          {
            merge: true
          }
        );

      }

      catch (error) {

        console.error(
          "Could not save user profile:",
          error
        );

        if (authMessage) {
          authMessage.textContent =
            "Login successful, but Firestore profile could not be saved. Check Firestore rules.";
        }

      }


      /*
       Start REALTIME users listener
      */

    }

    else {

      unsubscribeOwnProfile?.();
      unsubscribeOwnProfile = null;
      currentUser = null;
      isAdmin = false;
      adminNavBtn?.classList.add("hidden");


      if (isChatPage) {
        window.location.replace("index.html");
        return;
      }


      if (unsubscribeUsers) {

        unsubscribeUsers();

        unsubscribeUsers = null;

      }

      stopAllPresenceListeners();
      unsubscribeFriendships.forEach((unsubscribe) => unsubscribe());
      unsubscribeFriendships = [];
      friendIds.clear();
      unsubscribeFriendRequests?.();
      unsubscribeFriendRequests = null;


      if (unsubscribeMessages) {

        unsubscribeMessages();

        unsubscribeMessages = null;

      }

    }

  }

/* Which stack drives the boot.

   Firebase: the existing listener, unchanged.

   Supabase (data=supabase): the Clerk session is the identity. The claim
   (api/link.js) has already mapped it to the migrated profile, so the app user
   is that profile and its id — the Firebase uid every migrated row still uses.
   That is what lets every listener below keep keying on `user.uid`. */
if (isSupabaseData() && window.ChatBoxAuth) {
  (async () => {
    try {
      let linkResult = await window.ChatBoxAuth.ready().catch(() => null);
      let profile = window.ChatBoxAuth.profile();
      const clerkUser = window.ChatBoxAuth.user();
      /* The first boot after the Google redirect can run before the session is
         usable, and a token minted during the handshake can be rejected once
         by the verifier. A brand-new account therefore used to land here with
         no profile and get ejected back to the login card — which also left it
         with no username, so the "claim your identity" card appeared instead
         of the chat. Give the server a few tries before ejecting anyone. */
      for (let attempt = 0; !profile && clerkUser && attempt < 3; attempt += 1) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 700));
        linkResult = await window.ChatBoxAuth.link(true).catch(() => null);
        profile = window.ChatBoxAuth.profile();
      }
      if (!clerkUser) {
        await handleAuthUser(null);
        return;
      }
      if (profile) {
        /* Enforce the Supabase flags before any listener or presence write
           starts. The guard immediately re-reads the row, so a timed
           suspension can replace the basic screen with its real date. */
        const restriction = getAccountRestriction(profile);
        if (restriction) {
          applyAccountRestriction(restriction);
          startSupabaseProfileGuard(profile.id);
          return;
        }
      }
      if (!profile) {
        /* Signed in, but the server could not attach or create a profile.
           Bounce to the login card with the reason, so the next attempt can
           explain itself instead of looping through Google forever. */
        const reason =
          (linkResult && linkResult.reason) ||
          window.ChatBoxAuth.lastReason() ||
          (window.ChatBoxAuth.lastError() && window.ChatBoxAuth.lastError().message) ||
          "your ChatBox profile could not be opened";
        try {
          sessionStorage.setItem("chatbox:stackIssue", JSON.stringify({ reason: String(reason), at: Date.now() }));
        } catch (_) {}
        // Only the chat shell navigates. Redirecting from the landing page
        // would reload it with the same reason and loop forever; there the
        // login card renders the explanation itself (55-login.js).
        if (isChatPage) window.location.replace("index.html?stack=unlinked");
        return;
      }
      /* The handle is chosen by the person, so a profile without one is not
         finished. Gate on the row we already hold, before the shell starts
         painting: a brand-new Google sign-up must land on the identity card,
         not in the chat with an empty identity. */
      if (!String(profile.username || "").trim()) {
        openUsernameSetup({
          uid: profile.id,
          displayName: profile.name || clerkUser.fullName || "",
          email: (clerkUser.primaryEmailAddress && clerkUser.primaryEmailAddress.emailAddress) || profile.email || "",
        });
      }

      await handleAuthUser({
        uid: profile.id,
        displayName: profile.name || clerkUser.fullName || "",
        email: (clerkUser.primaryEmailAddress && clerkUser.primaryEmailAddress.emailAddress) || profile.email || "",
        photoURL: profile.photo_url || "",
        emailVerified: !!profile.email_verified,
        role: profile.role || "",
        providerData: [],
        isClerk: true,
        getIdToken: () => window.ChatBoxAuth.token(),
      });
    } catch (error) {
      console.error("Clerk boot failed:", error);
      await handleAuthUser(null);
    }
  })();
} else {
}


/* =========================================================
   LOGOUT
   ========================================================= */

logoutBtn?.addEventListener(
  "click",
  async () => {
    if (logoutBtn) logoutBtn.disabled = true;
    try {
      if (currentUser) {
        void setMyPresence(false).catch((error) => {
          console.warn("Presence cleanup failed during logout:", error.message);
        });
      }
      if (isSupabaseData() && window.ChatBoxAuth) {
        await window.ChatBoxAuth.signOut();
        await handleAuthUser(null);
      } else {
        await signOut(auth);
      }
    }
    catch (error) {
      console.error(error);
      if (ChatBoxAuth.user() && !isSupabaseData()) {
        try {
          await signOut(auth);
        } catch (signOutError) {
          console.error("Logout failed:", signOutError);
        }
      }
    }
  }
);


/* =========================================================
   REALTIME FRIENDSHIPS
   ========================================================= */

function startFriendshipsListener() {
  unsubscribeFriendships.forEach((unsubscribe) => unsubscribe());
  unsubscribeFriendships = [];
  friendIds.clear();
  if (!currentUser) return;

  const listen = (field) => onSnapshot(
    query(collection(db, "friendships"), where(field, "==", currentUser.uid)),
    (snapshot) => {
      snapshot.docs.forEach((item) => {
        const data = item.data() || {};
        const friendId = field === "user1Id" ? data.user2Id : data.user1Id;
        if (friendId) friendIds.add(friendId);
      });
      usersCache.forEach((user) => { user.__isFriend = friendIds.has(user.uid); });
      // Start unread listeners for any newly-confirmed friends.
      // This runs after friendIds is updated so the gate in refreshPresenceListeners
      // now passes for these UIDs.
      for (const uid of friendIds) {
        watchUnreadCount(uid);
      }
      debounceRenderUserList();
    },
    (error) => console.warn(`Friendship listener (${field}) unavailable:`, error.message)
  );

  unsubscribeFriendships.push(listen("user1Id"), listen("user2Id"));
}

/* =========================================================
   REAL USERS (email-free username directory)
   ---------------------------------------------------------
   The sidebar is built from `usernames/{username}` claims —
   profile documents (which contain emails) are never read for
   other users. Public previews use the `publicProfiles` mirror.
   ========================================================= */

function startUsersListener() {

  if (unsubscribeUsers) {
    unsubscribeUsers();
    unsubscribeUsers = null;
  }

  const claimsRef = collection(db, "usernames");

  unsubscribeUsers = onSnapshot(
    claimsRef,
    (snapshot) => {

      clearTimeout(usersFallbackTimer);

      const nextUsers = [];

      snapshot.forEach((item) => {
        const data = item.data() || {};
        const uid = data.uid || item.id;
        const username = String(data.username || item.id).replace(/^@+/, "").toLowerCase();

        // Don't show current user
        if (!currentUser || uid === currentUser.uid) return;

        nextUsers.push({
          uid,
          name: username,
          username,
          __isFriend: false
        });
      });

      nextUsers.sort((a, b) =>
        (a.username || "").localeCompare(b.username || "", undefined, { sensitivity: "base" })
      );

      usersCache = nextUsers.map((user) => ({ ...user, __isFriend: friendIds.has(user.uid) }));

      refreshPresenceListeners();
      void reconcileIncomingRequests();
      renderUsers();
      // If the add-friend drawer is open with a query, refresh its results
      // now that the directory has (new) data.
      if (addFriendSearch?.value.trim()) void renderAddFriendResults();

    },
    (error) => {
      console.error("Usernames listener error:", error);
      userList.innerHTML = `
        <div class="empty">
          Could not load users:
          ${escapeHTML(error.message)}
        </div>
      `;
    }
  );

  clearTimeout(usersFallbackTimer);

}

/* Migration hook: lets the Supabase boot be inspected from the console while
   modules are ported one at a time. Remove when the port completes. */
if (typeof window !== "undefined") {
  window.__chatboxBoot = () => ({
    uid: currentUser ? currentUser.uid : null,
    users: usersCache.length,
    friends: friendIds.size,
    groups: typeof myGroups !== "undefined" && myGroups ? myGroups.length : null,
    requests: typeof incomingRequests !== "undefined" && incomingRequests ? incomingRequests.length : null,
  });
}
