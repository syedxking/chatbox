/* =========================================================
   AUTH MODE
   ========================================================= */

const authSubtitle = document.getElementById("authSubtitle");

function syncAuthBrand() {
  document.body.dataset.authMode = isRegister ? "signup" : "login";
  const authTitle = document.getElementById("authTitle");
  const authKicker = document.getElementById("authKicker");
  if (authTitle) authTitle.textContent = isRegister ? "Create your account" : "Welcome back";
  if (authKicker) authKicker.textContent = isRegister ? "YOUR FIRST ROOM" : "GOOD TO SEE YOU";
  if (authSubtitle) {
    if (isSupabaseData()) {
      // The card offers Google and email/password side by side; keep the copy
      // neutral so it stays true in both modes (js/auth-password.js owns the
      // per-mode wording once a mode is chosen).
      authSubtitle.innerHTML = "<strong>Sign in with Google, or use your email and password.</strong>";
    } else {
      authSubtitle.innerHTML = isRegister
        ? "<strong>Claim your @handle now — then sign in anywhere with your username and password.</strong>"
        : "<strong>Sign in to pick up where the room left off.</strong>";
    }
  }
}

function animateAuthCard() {
  const card = document.querySelector(".auth-card");
  if (!card) return;
  card.classList.remove("auth-mode-enter");
  void card.offsetWidth;
  card.classList.add("auth-mode-enter");
  window.setTimeout(() => card.classList.remove("auth-mode-enter"), 760);
}

/* ── Inline auth errors, login throttling, method tabs ───────── */

const authInlineError = document.getElementById("authInlineError");

function setAuthFieldError(message) {
  if (authInlineError) {
    authInlineError.textContent = message || "";
    authInlineError.classList.toggle("show", Boolean(message));
  }
  if (message && authMessage) authMessage.textContent = "";
}

/* Client-side throttle: 5 failed attempts per identifier → 15 minute lock.
   The authoritative rate limit belongs on a server; this is the UX guard the
   Firebase free plan allows. */
const LOGIN_LOCK_PREFIX = "chatbox:loginLock:";
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

function loginLockKey(identifier) {
  return LOGIN_LOCK_PREFIX + String(identifier || "").trim().toLowerCase();
}

function readLoginLock(identifier) {
  try { return JSON.parse(localStorage.getItem(loginLockKey(identifier)) || "{}") || {}; }
  catch (_) { return {}; }
}

function isLoginLocked(identifier) {
  const record = readLoginLock(identifier);
  return record.until && Number(record.until) > Date.now() ? record : null;
}

function noteLoginFailure(identifier) {
  if (!identifier) return;
  const record = readLoginLock(identifier);
  const expired = record.until && Number(record.until) <= Date.now();
  const count = (expired ? 0 : Number(record.count) || 0) + 1;
  const locked = count >= LOGIN_MAX_ATTEMPTS;
  try {
    localStorage.setItem(loginLockKey(identifier), JSON.stringify({
      count: locked ? 0 : count,
      until: locked ? Date.now() + LOGIN_LOCK_MS : 0
    }));
  } catch (_) {}
}

function noteLoginSuccess(identifier) {
  try { localStorage.removeItem(loginLockKey(identifier)); } catch (_) {}
}

/* Google | Email-Username tabs */
const authTabs = Array.from(document.querySelectorAll("[data-auth-method]"));

function setAuthView(view) {
  const next = view === "google" ? "google" : "password";
  document.body.dataset.authView = next;
  authTabs.forEach((tab) => {
    const active = tab.dataset.authMethod === next;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  if (next === "password") {
    window.setTimeout(() => loginIdentifierInput?.focus(), 60);
  }
}

authTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    setAuthView(tab.dataset.authMethod);
    setAuthFieldError("");
  });
});

setAuthView("password");

/* Theme panel → src/ui/theme.js (applied on import). */

syncAuthBrand();
animateAuthCard();

toggleAuth?.addEventListener("click", () => {

  // Google sign-up needs no form mode: the account already exists in Clerk.
  if (isSupabaseData()) return;

  isRegister = !isRegister;
  syncAuthBrand();

  nameInput.classList.toggle("hidden", !isRegister);
  usernameInput?.classList.toggle("hidden", !isRegister);
  confirmPasswordInput?.classList.toggle("hidden", !isRegister);
  emailInput.classList.toggle("hidden", !isRegister);
  loginIdentifierInput?.classList.toggle("hidden", isRegister);
  emailInput.required = isRegister;
  if (loginIdentifierInput) loginIdentifierInput.required = !isRegister;
  if (confirmPasswordInput) confirmPasswordInput.required = isRegister;
  if (nameInput) nameInput.required = isRegister;
  if (usernameInput) usernameInput.required = isRegister;
  passwordInput.placeholder = isRegister ? "Create a password" : "Password";
  passwordInput.autocomplete = isRegister ? "new-password" : "current-password";

  if (!isRegister) {
    if (usernameInput) usernameInput.value = "";
    if (confirmPasswordInput) confirmPasswordInput.value = "";
  }

  authSubmit.textContent =
    isRegister ? "Create Account" : "Login";

  toggleAuth.textContent =
    isRegister
      ? "Already have an account? Login"
      : "Create a new account";

  authMessage.textContent = "";
  animateAuthCard();
});

/**
 * Resolve a login identifier: email goes straight through; a username is
 * mapped to its email through two cheap Firestore gets.
 *
 * NOTE: the old Cloud Function path (lookupEmailByUsername) is gone — the
 * project runs on the Spark (free) plan, so that function was never deployed
 * and every username login paid a failing network round-trip (CORS →
 * functions/internal, often 1s+) before falling back. The rules-based path
 * below is the only path now: the claim is public and email-free; the email
 * pointer lives in privateLogin/{uid} (gettable by uid, never listed, never
 * displayed). The email is consumed by the sign-in call only and still
 * requires the correct password afterwards.
 */
async function resolveLoginIdentifier(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (value.includes("@")) return value.toLowerCase();

  const username = value.replace(/^@+/, "").toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    throw new Error("Usernames use 3–24 letters, numbers or underscores.");
  }

  const claimDoc = await getDoc(doc(db, "usernames", username)).catch(() => null);
  const claim = claimDoc?.data() || {};
  if (!claimDoc?.exists() || !claim.username) {
    throw new Error("No account found with that username or email.");
  }
  const uid = claim.uid || claimDoc.id;
  if (!uid) throw new Error("No account found with that username or email.");

  if (claim.email) {
    return String(claim.email).toLowerCase();
  }

  /* Supabase has no password fallback to finish: the public mirror never
     exposes email and Clerk owns sign-in, so skip the private pointer there
     instead of reading an unmapped path on every username login. */
  if (isSupabaseData()) {
    throw new Error("Username sign-in isn't available on this build — use your email.");
  }

  const pointer = await getDoc(doc(db, "privateLogin", uid)).catch(() => null);
  const email = pointer?.data()?.email || claim.email || "";
  if (!email) throw new Error("Could not resolve that username to an email.");

  return email.toLowerCase();
}


/* =========================================================
   ========================================================= */

let usernameSetupActive = false;
let usernameCheckTimer = null;
let profileSetupSaving = false;
let registrationJustCompleted = false;

function passwordScore(value) {
  const v = String(value || "");
  let score = 0;
  if (v.length >= 6) score += 1;
  if (v.length >= 10) score += 1;
  if (/[a-z]/.test(v) && /[A-Z]/.test(v)) score += 1;
  if (/\d/.test(v) || /[^A-Za-z0-9]/.test(v)) score += 1;
  return Math.min(score, 4);
}

function ensureUsernameModal() {
  let modal = document.getElementById("usernameSetupModal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "usernameSetupModal";
  modal.className = "username-modal hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "usernameSetupTitle");
  modal.innerHTML = `
    <div class="username-modal-backdrop"></div>
    <div class="username-modal-card">
      <aside class="onboard-preview" aria-hidden="true">
        <div class="onboard-brand"><img src="assets/dragon.svg" alt=""><span>Chat<b>Box</b></span></div>
        <div class="onboard-avatar" id="usernameSetupAvatar">?</div>
        <div class="onboard-preview-name" id="usernameSetupPreviewName">Your name</div>
        <div class="onboard-preview-handle" id="usernameSetupPreviewHandle">@username</div>
        <div class="onboard-preview-chip"><i></i> Profile preview</div>
        <p>This is what friends see. Your email address is never shown to anyone.</p>
      </aside>
      <div class="onboard-form">
        <div class="username-eyebrow">Step 1 of 1 · One last step</div>
        <h2 id="usernameSetupTitle">Claim your identity</h2>
        <p class="onboard-lede">Finish your profile once — then sign in from anywhere with your username and password. Google stays optional.</p>

        <label class="onboard-field" for="usernameSetupName">
          <span>Display name</span>
          <input id="usernameSetupName" type="text" maxlength="50" autocomplete="name"
                 placeholder="e.g. Ayesha Khan" spellcheck="false">
        </label>
        <small id="usernameSetupNameHint" class="username-hint" role="status">The name friends see next to your messages.</small>

        <label class="onboard-field" for="usernameSetupInput">
          <span>Username</span>
          <div class="username-input-wrap">
            <span class="username-at">@</span>
            <input id="usernameSetupInput" type="text" maxlength="20" autocomplete="off" autocapitalize="none"
                   spellcheck="false" placeholder="username" aria-label="Username">
          </div>
        </label>
        <small id="usernameSetupHint" class="username-hint" role="status">3–20 characters: lowercase letters, numbers or underscores.</small>

        <div id="usernamePasswordBlock" class="onboard-password-block">
          <div class="onboard-pw-col">
            <label class="onboard-field" for="usernameSetupPw">
              <span>Password</span>
              <div class="onboard-pw">
                <input id="usernameSetupPw" type="password" maxlength="72" autocomplete="new-password"
                       placeholder="Create a password" aria-label="Create a password">
                <button class="onboard-eye" type="button" data-eye="usernameSetupPw" aria-label="Show password">Show</button>
              </div>
            </label>
            <div class="onboard-strength" id="usernamePwStrength" aria-hidden="true">
              <i></i><i></i><i></i><i></i>
            </div>
            <small id="usernamePwHint" class="username-hint" role="status">8+ characters with 1 uppercase letter and 1 number.</small>
          </div>
          <div class="onboard-pw-col">
            <label class="onboard-field" for="usernameSetupPw2">
              <span>Confirm password</span>
              <div class="onboard-pw">
                <input id="usernameSetupPw2" type="password" maxlength="72" autocomplete="new-password"
                       placeholder="Repeat password" aria-label="Confirm password">
                <button class="onboard-eye" type="button" data-eye="usernameSetupPw2" aria-label="Show password">Show</button>
              </div>
            </label>
            <small id="usernamePw2Hint" class="username-hint" role="status">Same password again.</small>
          </div>
        </div>

        <button id="usernameSetupClaimBtn" class="username-claim-btn" type="button" disabled>
          Create my profile
        </button>
        <p class="onboard-footnote">Your username can be changed once every 30 days. Be kind — this is a small room.</p>
        <button id="usernameSetupSwitchBtn" class="onboard-switch" type="button">Use another account</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const nameField = modal.querySelector("#usernameSetupName");
  const input = modal.querySelector("#usernameSetupInput");
  const pwInput = modal.querySelector("#usernameSetupPw");
  const pw2Input = modal.querySelector("#usernameSetupPw2");
  const hint = modal.querySelector("#usernameSetupHint");
  const nameHint = modal.querySelector("#usernameSetupNameHint");
  const pwHint = modal.querySelector("#usernamePwHint");
  const pw2Hint = modal.querySelector("#usernamePw2Hint");
  const strength = modal.querySelector("#usernamePwStrength");
  const passwordBlock = modal.querySelector("#usernamePasswordBlock");
  const avatarPreview = modal.querySelector("#usernameSetupAvatar");
  const previewName = modal.querySelector("#usernameSetupPreviewName");
  const previewHandle = modal.querySelector("#usernameSetupPreviewHandle");
  const claimBtn = modal.querySelector("#usernameSetupClaimBtn");

  const setState = (text, tone) => {
    if (!hint) return;
    hint.textContent = text;
    hint.classList.toggle("ok", tone === "ok");
    hint.classList.toggle("bad", tone === "bad");
  };

  const setNameState = (text, tone) => {
    if (!nameHint) return;
    nameHint.textContent = text;
    nameHint.classList.toggle("ok", tone === "ok");
    nameHint.classList.toggle("bad", tone === "bad");
  };

  const pwState = (text, tone, target = pwHint) => {
    if (!target) return;
    target.textContent = text;
    target.classList.toggle("ok", tone === "ok");
    target.classList.toggle("bad", tone === "bad");
  };

  const validateName = (value) => {
    const name = value.trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, name };
    if (name.length < 2) return { ok: false, name, short: true };
    if (name.length > 50) return { ok: false, name, long: true };
    return { ok: true, name };
  };

  const passwordProblem = (value) => {
    const v = String(value || "");
    if (v.length < 8) return "Use at least 8 characters.";
    if (!/[A-Z]/.test(v)) return "Add at least 1 uppercase letter.";
    if (!/[0-9]/.test(v)) return "Add at least 1 number.";
    return "";
  };

  const validateLocal = (value) => {
    const uname = value.trim().replace(/^@+/, "").toLowerCase();
    if (!uname) return { ok: false, uname };
    if (!/^[a-z0-9_]{3,20}$/.test(uname)) {
      setState("Usernames use 3–20 lowercase letters, numbers or underscores.", "bad");
      return { ok: false, uname };
    }
    return { ok: true, uname };
  };

  const passwordsValid = () => {
    /* The block is hidden for accounts that already have a password (email /
       password sign-ups). When it is visible the two fields are mandatory. */
    if (passwordBlock?.classList.contains("hidden")) return { ok: true };
    const p1 = pwInput?.value || "";
    const p2 = pw2Input?.value || "";
    const problem = passwordProblem(p1);
    if (problem) return { ok: false, problem };
    if (!p2) return { ok: false, problem: "Repeat the password to confirm it." };
    if (p1 !== p2) return { ok: false, mismatch: true };
    return { ok: true };
  };

  const paintStrength = () => {
    if (!strength) return;
    const score = passwordScore(pwInput?.value || "");
    strength.dataset.score = String(score);
    if (!pwInput?.value) return;
    pwState(
      ["Too short", "Weak — add more characters", "Okay — add a number or symbol", "Good password", "Strong password"][score],
      score >= 3 ? "ok" : score <= 1 ? "bad" : ""
    );
  };

  const paintPreview = () => {
    const name = (nameField?.value || "").trim().replace(/\s+/g, " ");
    const uname = (input?.value || "").trim().replace(/^@+/, "").toLowerCase();
    if (previewName) previewName.textContent = name || "Your name";
    if (previewHandle) previewHandle.textContent = uname ? `@${uname}` : "@username";
    if (avatarPreview) avatarPreview.textContent = firstLetter(name || uname || "?");
  };

  // Set by the async Firestore availability check.
  let unameAvailable = false;

  const refreshClaimGate = () => {
    if (!claimBtn) return;
    const nameOk = validateName(nameField?.value || "").ok;
    const unameOk = /^[a-z0-9_]{3,20}$/.test((input?.value || "").trim().replace(/^@+/, "").toLowerCase());
    const pw = passwordsValid();
    claimBtn.disabled = !(nameOk && unameOk && pw.ok && unameAvailable);
    if (pwInput?.value || pw2Input?.value) {
      if (pw.mismatch) pwState("Passwords do not match.", "bad", pw2Hint);
      else if (!pw.ok) pwState(pw.problem || "Check your password.", "bad", pwHint);
      else pwState("Passwords match.", "ok", pw2Hint);
    }
  };

  nameField?.addEventListener("input", () => {
    const check = validateName(nameField.value);
    paintPreview();
    if (!nameField.value.trim()) setNameState("The name friends see next to your messages.", "");
    else if (!check.ok && check.short) setNameState("Use at least 2 characters.", "bad");
    else if (!check.ok && check.long) setNameState("Keep it at 50 characters or fewer.", "bad");
    else setNameState(`Looking good, ${check.name}.`, "ok");
    refreshClaimGate();
  });

  input?.addEventListener("input", () => {
    clearTimeout(usernameCheckTimer);
    unameAvailable = false;
    if (claimBtn) claimBtn.disabled = true;
    paintPreview();
    const { ok, uname } = validateLocal(input.value);
    if (!ok || !uname) return;
    setState("Checking availability…", "");
    usernameCheckTimer = setTimeout(async () => {
      try {
        const claim = await getDoc(doc(db, "usernames", uname));
        if (claim.exists()) {
          unameAvailable = false;
          setState("That username is already taken.", "bad");
        } else {
          unameAvailable = true;
          setState(`@${uname} is available!`, "ok");
        }
      } catch (_) {
        unameAvailable = false;
        setState("Could not check availability — try again.", "bad");
      }
      refreshClaimGate();
    }, 400);
  });

  pwInput?.addEventListener("input", () => {
    paintStrength();
    refreshClaimGate();
  });
  pw2Input?.addEventListener("input", refreshClaimGate);

  modal.querySelectorAll(".onboard-eye").forEach((button) => {
    button.addEventListener("click", () => {
      const field = modal.querySelector(`#${button.dataset.eye}`);
      if (!field) return;
      const show = field.type === "password";
      field.type = show ? "text" : "password";
      button.textContent = show ? "Hide" : "Show";
      button.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  });

  modal.querySelector("#usernameSetupSwitchBtn")?.addEventListener("click", async () => {
    modal.classList.add("hidden");
    usernameSetupActive = false;
    profileSetupSaving = false;
    try { await window.ChatBoxAuth.signOut(); } catch (_) {}
    if (!isChatPage) window.location.replace("index.html");
  });

  claimBtn?.addEventListener("click", async () => {
    const user = currentUser || ChatBoxAuth.user();
    if (!user || !input || !claimBtn) return;
    const nameCheck = validateName(nameField?.value || "");
    if (!nameCheck.ok) {
      nameField?.focus();
      setNameState("Choose a display name first.", "bad");
      return;
    }
    const { ok, uname } = validateLocal(input.value);
    if (!ok || !uname) return;
    claimBtn.disabled = true;
    claimBtn.textContent = "Saving…";
    profileSetupSaving = true;
    const name = nameCheck.name;

    // 1) Claim the handle first. Create-only, so a race can never overwrite
    //    someone else's username.
    try {
      await setDoc(doc(db, "usernames", uname), {
        uid: user.uid,
        username: uname,
        usernameChangedAt: null,
        createdAt: serverTimestamp()
      });
    } catch (error) {
      const code = String(error?.code || "");
      profileSetupSaving = false;
      claimBtn.textContent = "Create my profile";
      const taken =
        code.includes("permission-denied") ||
        code.includes("already-exists") ||
        code === "23505" ||
        /duplicate key|already exists/i.test(String(error?.message || ""));
      if (taken) {
        unameAvailable = false;
        setState("That username is already taken — pick another.", "bad");
      } else {
        setState("Could not claim the username — check your connection.", "bad");
        claimBtn.disabled = false;
      }
      return;
    }

    // 3) Persist the public identity everywhere it is read from.
    try {
      try { await updateProfile(user, { displayName: name }); } catch (_) {}
      await setDoc(doc(db, "users", user.uid), { username: uname, name }, { merge: true });
      await syncPublicProfile(user.uid, { username: uname, name, usernameChangedAt: null });
      if (user.email && !isSupabaseData()) {
        await setDoc(doc(db, "privateLogin", user.uid), { email: user.email }, { merge: true }).catch(() => {});
      }
    } catch (error) {
      console.warn("Profile save incomplete:", error?.message || error);
    }

    myProfile.username = uname;
    myProfile.name = name;
    if (myName) {
      myName.textContent = name.toLowerCase() !== uname.toLowerCase() ? `${name} / ${uname}` : uname;
    }
    if (myAvatar) myAvatar.textContent = firstLetter(name || uname);

    /* 4) Give the account a password so it can also sign in without Google.
       Done last: if anything above failed, no half-applied credential is left
       behind. An account that already has one keeps it untouched. */
    let passwordSaved = false;
    let passwordError = "";
    const clerkUser = window.ChatBoxAuth?.user ? window.ChatBoxAuth.user() : null;
    if (clerkUser && clerkUser.passwordEnabled !== true) {
      try {
        await clerkUser.updatePassword({ newPassword: pwInput?.value || "" });
        passwordSaved = true;
      } catch (error) {
        passwordError = (error && error.message) || "the password could not be saved";
      }
    }

    profileSetupSaving = false;
    modal.classList.add("hidden");
    usernameSetupActive = false;
    claimBtn.textContent = "Create my profile";

    if (passwordError) {
      showAppToast(`Profile ready. Password not saved: ${passwordError}`, "error");
    } else {
      showAppToast(passwordSaved ? "Profile ready — sign in with your username or Google." : "Profile ready.", "success");
    }

    // For newly created/first-time setup, show welcome note after profile setup.
    try { maybeShowWelcomePopup(user); } catch (_) {}

    if (!isChatPage) window.location.replace("chat.html");
  });

  return modal;
}

function openUsernameSetup(user) {
  if (!user) return;
  const modal = ensureUsernameModal();
  if (usernameSetupActive && !modal.classList.contains("hidden")) return;
  usernameSetupActive = true;
  // Identity comes first: clear any welcome/announcement overlay that would
  // otherwise sit on top of (or distract from) the claim card.
  document.querySelectorAll(".update-popup-overlay.show").forEach((el) => el.classList.remove("show"));
  removeIdentityBanner();

  const nameField = modal.querySelector("#usernameSetupName");
  const input = modal.querySelector("#usernameSetupInput");
  const hint = modal.querySelector("#usernameSetupHint");
  const passwordBlock = modal.querySelector("#usernamePasswordBlock");
  const claimBtn = modal.querySelector("#usernameSetupClaimBtn");

  // Fresh user on a shared device: never leak the previous account's input.
  if (modal.dataset.uid !== user.uid) {
    modal.dataset.uid = user.uid;
    if (nameField) nameField.value = "";
    if (input) input.value = "";
    modal.querySelectorAll('.onboard-pw input').forEach((field) => { field.value = ""; });
    modal.querySelectorAll('.onboard-pw input').forEach((field) => { field.type = "password"; });
    const strength = modal.querySelector("#usernamePwStrength");
    if (strength) strength.dataset.score = "0";
  }

  /* A Google account has no password yet, so the card collects one (password +
     confirmation). Accounts that already sign in with a password keep the block
     hidden — asking them to type a new one here would be misleading. */
  const clerkUser = window.ChatBoxAuth?.user ? window.ChatBoxAuth.user() : null;
  passwordBlock?.classList.toggle("hidden", Boolean(clerkUser && clerkUser.passwordEnabled === true));
  if (claimBtn) claimBtn.textContent = "Create my profile";

  /* Nothing is prefilled on purpose: the person chooses both the display name
     and the handle here, and the account does not exist without them. */
  if (nameField) nameField.dispatchEvent(new Event("input"));
  if (hint) hint.textContent = "3–20 characters: lowercase letters, numbers or underscores.";

  if (claimBtn) claimBtn.disabled = true;
  modal.classList.remove("hidden");
  setTimeout(() => (nameField?.value.trim() ? input : nameField)?.focus(), 80);
}

/* Persistent fallback: never strand a signed-in account without an identity. */
function removeIdentityBanner() {
  const el = document.getElementById("identityBanner");
  if (el) el.remove();
}

function showIdentityBanner() {
  if (!isChatPage || document.getElementById("identityBanner")) return;
  const btn = document.createElement("button");
  btn.id = "identityBanner";
  btn.type = "button";
  btn.className = "identity-banner";
  btn.textContent = "Finish setting up your profile →";
  btn.addEventListener("click", () => openUsernameSetup(currentUser || ChatBoxAuth.user()));
  document.body.appendChild(btn);
}
