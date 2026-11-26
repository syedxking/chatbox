/* =========================================================
   LOGIN / REGISTER
   ========================================================= */

/* =========================================================
   GOOGLE AUTH + PASSWORD RESET
   ========================================================= */

async function hasUsername(user) {
  if (!user) return false;
  try {
    const own = await getDoc(doc(db, "users", user.uid));
    const uname = String(own.exists() ? own.data()?.username : "").replace(/^@+/, "").toLowerCase();
    if (uname && /^[a-z0-9_]{3,20}$/.test(uname)) return true;
    // Fall back to scanning the directory for this uid (claim without profile write).
    const claims = await getDocs(query(collection(db, "usernames"), where("uid", "==", user.uid)));
    return !claims.empty;
  } catch (_) {
    return false;
  }
}

/* Merge fields into the email-free public mirror used by the sidebar, badges
   and presence. Fire-and-forget: a failed mirror write must never block a
   sign-in. */
function syncPublicProfile(uid, fields) {
  if (!uid || !fields || !Object.keys(fields).length) return Promise.resolve();
  return setDoc(doc(db, "publicProfiles", uid), fields, { merge: true }).catch((e) => {
    console.warn("Public profile sync skipped:", e?.message || e);
  });
}

googleAuthBtn?.addEventListener("click", async () => {
  authMessage.textContent = "";
  authMessage.classList.remove("success");

  /* Google sign-in is the only sign-in: Clerk owns the session. */
  if (!window.ChatBoxAuth || !window.ChatBoxAuth.usesClerk()) {
    authMessage.textContent = "Sign-in is not configured on this page — reload and try again.";
    return;
  }
  googleAuthBtn.disabled = true;
  try {
    authMessage.textContent = "Opening Google sign-in…";
    await window.ChatBoxAuth.signInWithGoogle();
  } catch (error) {
    console.error("Clerk Google sign-in error:", error);
    authMessage.textContent = window.ChatBoxAuth.friendly(error);
  } finally {
    googleAuthBtn.disabled = false;
  }
});

/* =========================================================
   NEW-STACK SIGN-IN (Clerk)
   ---------------------------------------------------------
   The Firebase email/password form cannot produce a Clerk session, so on the
   new stack it is replaced by the Google button plus one explicit way back to
   the classic backend for accounts that have not signed in with Google yet.
   ========================================================= */

/* ── Signed in, but no ChatBox profile ─────────────────────
   A Clerk session without a profile row used to bounce between chat.html
   and this card forever. Say what happened, let the user retry the server
   call, and keep classic sign-in one click away. */

function stackIssueMessage(reason) {
  const r = String(reason || "").toLowerCase();
  if (r.includes("claim function")) {
    return "Google sign-in worked, but the database is missing the profile-claim function. Run migration 06, then try again.";
  }
  if (r.includes("missing a column") || r.includes("missing a table") || r.includes("migrations 01")) {
    return "Google sign-in worked, but ChatBox could not create your profile because the database is not fully set up. Apply the pending Supabase migrations, then try again.";
  }
  if (r.includes("claimed by another")) {
    return "Google sign-in worked, but this email already belongs to a ChatBox profile linked to a different sign-in. Sign in with the Google account that owns that profile.";
  }
  if (r.includes("no email")) {
    return "Google did not share an email address with ChatBox. Allow email sharing in the Google prompt and try again.";
  }
  if (r.includes("not verified")) {
    return "Your Google email is not verified, so ChatBox cannot attach it to a profile. Verify the email with Google first.";
  }
  if (r.includes("not signed in") || r.includes("unauthorized") || r.includes("expired")) {
    return "Your Google session ended before ChatBox could read it. Sign in again.";
  }
  if (r.includes("could not create a profile")) {
    return "Google sign-in worked, but your ChatBox profile could not be created. Try again in a moment; if it keeps failing, reload and try again.";
  }
  return (
    "Google sign-in worked, but ChatBox could not open your profile. Try again — if it keeps failing, reload and try again." +
    (reason ? " (" + String(reason) + ")" : "")
  );
}

function showStackProblem(message, busy) {
  const panel = document.getElementById("stackSigninProblem");
  const text = document.getElementById("stackSigninProblemText");
  if (!panel || !text) return;
  text.textContent = message || "";
  panel.hidden = false;
  const note = document.getElementById("stackSignin");
  if (note) note.hidden = true;
  const retry = document.getElementById("stackRetryBtn");
  if (retry) {
    retry.disabled = Boolean(busy);
    retry.textContent = busy ? "Trying…" : "Try again";
  }
}

async function retryStackProfile() {
  if (!window.ChatBoxAuth) return;
  showStackProblem("Trying again…", true);
  try {
    const result = await window.ChatBoxAuth.link(true);
    if (result && result.linked) {
      try { sessionStorage.removeItem("chatbox:stackIssue"); } catch (_) {}
      window.location.href = "chat.html";
      return;
    }
    showStackProblem(stackIssueMessage(result && result.reason));
  } catch (error) {
    showStackProblem(stackIssueMessage(window.ChatBoxAuth.friendly(error)));
  }
}

document.getElementById("stackRetryBtn")?.addEventListener("click", retryStackProfile);

/* Sign-in methods: Google and email/password are both shown on the card
   (see js/auth-password.js), so nothing is hidden here. */

/* Explain an unlinked session on the card itself: chat.html redirects here
   with ?stack=unlinked, and a returning Clerk session that still has no
   profile is reported without waiting for another Google round-trip. */
(function watchStackSignin() {
  if (!isSupabaseData() || !window.ChatBoxAuth) return;

  const flagged = new URLSearchParams(location.search).get("stack") === "unlinked";
  let storedReason = "";
  try {
    storedReason = (JSON.parse(sessionStorage.getItem("chatbox:stackIssue") || "{}") || {}).reason || "";
  } catch (_) { storedReason = ""; }

  if (flagged) showStackProblem(stackIssueMessage(storedReason));

  window.ChatBoxAuth.ready()
    .then((result) => {
      if (!window.ChatBoxAuth.user()) {
        if (flagged) showStackProblem("Your Google session ended before ChatBox could read it. Sign in again.");
        return;
      }
      if (window.ChatBoxAuth.profile()) {
        try { sessionStorage.removeItem("chatbox:stackIssue"); } catch (_) {}
        return;
      }
      showStackProblem(stackIssueMessage((result && result.reason) || storedReason));
    })
    .catch((error) => {
      if (flagged) showStackProblem(stackIssueMessage((error && error.message) || storedReason));
    });
})();


/* =========================================================
   ACCOUNT SESSION GUARD
   ========================================================= */

let accountSessionGuardTimer = null;
let accountSessionGuardRunning = false;

async function checkAccountSession() {
  const user = ChatBoxAuth.user();
  if (!user || accountSessionGuardRunning) return;
  accountSessionGuardRunning = true;
  try {
    // Force a token refresh so Firebase Auth immediately detects an account
    // that an administrator has deleted or disabled.
    await user.getIdToken(true);
  } catch (error) {
    const code = error?.code || "";
    if ([
      "auth/user-token-expired",
      "auth/user-disabled",
      "auth/user-not-found",
      "auth/invalid-user-token"
    ].includes(code)) {
      console.warn("Account is no longer active; signing out.", code);
      clearInterval(accountSessionGuardTimer);
      accountSessionGuardTimer = null;
      await signOut(auth);
      if (isChatPage) window.location.replace("index.html?account=removed");
    }
  } finally {
    accountSessionGuardRunning = false;
  }
}

function startAccountSessionGuard() {
  clearInterval(accountSessionGuardTimer);
  accountSessionGuardTimer = null;
  // Nothing to guard on the new stack: there is no Firebase user to refresh.
  if (isSupabaseData() || !ChatBoxAuth.user()) return;
  void checkAccountSession();
  accountSessionGuardTimer = setInterval(checkAccountSession, 60000);
}
