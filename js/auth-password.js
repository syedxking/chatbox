/* Email/username + password sign-in, sign-up and password reset — all backed
   by Clerk, with ChatBox profiles provisioned in Supabase by /api/link.

   The card in index.html already carries the fields (name, username, email,
   identifier, password, confirm); this file decides which ones a mode shows
   and talks to Clerk. Google stays available next to the form at all times.

   Clerk strategies in use:
     signIn.create({ identifier, password })              → password sign-in
     signIn.create({ strategy: "reset_password_email_code", identifier })
     attemptFirstFactor / attemptSecondFactor             → email codes
     signUp.create({ firstName, username, emailAddress, password })
     prepareEmailAddressVerification / attemptEmailAddressVerification
   Every flow ends with clerk.setActive({ session }) and then one /api/link
   call so the Supabase profile exists before chat.html boots. */
(function () {
  var form = document.getElementById("authForm");
  if (!form) return;

  var nameInput = document.getElementById("nameInput");
  var usernameInput = document.getElementById("usernameInput");
  var identifierInput = document.getElementById("loginIdentifierInput");
  var emailInput = document.getElementById("emailInput");
  var passwordInput = document.getElementById("passwordInput");
  var confirmInput = document.getElementById("confirmPasswordInput");
  var submitBtn = document.getElementById("authSubmit");
  var toggleBtn = document.getElementById("toggleAuth");
  var forgotBtn = document.getElementById("forgotPasswordBtn");
  var messageEl = document.getElementById("authMessage");
  var inlineEl = document.getElementById("authInlineError");
  var titleEl = document.getElementById("authTitle");
  var kickerEl = document.getElementById("authKicker");
  var subtitleEl = document.getElementById("authSubtitle");
  var segment = document.querySelector(".auth-segment");

  /* One extra field, reused for every code step. */
  var codeInput = document.createElement("input");
  codeInput.id = "authCodeInput";
  codeInput.type = "text";
  codeInput.inputMode = "numeric";
  codeInput.autocomplete = "one-time-code";
  codeInput.maxLength = 8;
  codeInput.placeholder = "6-digit code";
  codeInput.className = "hidden";
  passwordInput.parentNode.insertBefore(codeInput, passwordInput.nextSibling);

  /* The segment toggle predates the form's return; both methods are visible
     now, so it has nothing to switch between. */
  if (segment) segment.style.display = "none";

  var state = { mode: "login", pending: null, busy: false };

  function show(el, on) {
    if (!el) return;
    el.classList.toggle("hidden", !on);
    el.style.display = on ? "" : "none";
    // A hidden input that is still `required` makes the browser refuse to
    // submit the form ("An invalid form control is not focusable"), so a
    // field that is not on screen must also be disabled and not required.
    el.disabled = !on;
    el.required = Boolean(on && el.dataset.required === "1");
  }

  function requiredField(el) {
    if (el) el.dataset.required = "1";
    return el;
  }

  [nameInput, usernameInput, identifierInput, emailInput, passwordInput, confirmInput, codeInput].forEach(requiredField);

  function setError(text) {
    if (inlineEl) {
      inlineEl.textContent = text || "";
      inlineEl.classList.toggle("show", Boolean(text));
    }
    if (messageEl && text) messageEl.textContent = "";
  }

  function setNote(text) {
    if (messageEl) messageEl.textContent = text || "";
    if (inlineEl) {
      inlineEl.textContent = "";
      inlineEl.classList.remove("show");
    }
  }

  function errorText(err) {
    if (err && err.errors && err.errors[0]) {
      return err.errors[0].longMessage || err.errors[0].message || "That did not work.";
    }
    return String((err && err.message) || err || "That did not work.");
  }

  function label() {
    if (state.mode === "signup") return "Create account";
    if (state.mode === "verify") return "Verify code";
    if (state.mode === "reset") return "Email me a code";
    return "Log in";
  }

  function setBusy(on, text) {
    state.busy = Boolean(on);
    if (!submitBtn) return;
    submitBtn.disabled = Boolean(on);
    submitBtn.textContent = on ? text || "Please wait…" : label();
  }

  function setMode(mode) {
    state.mode = mode;
    // A new step always starts idle: the previous request has finished by the
    // time a step changes, so its "Please wait…" lock must not carry over.
    state.busy = false;
    if (submitBtn) submitBtn.disabled = false;
    var login = mode === "login";
    var signup = mode === "signup";
    var verify = mode === "verify";
    var reset = mode === "reset";

    document.body.dataset.authView = "password";
    document.body.dataset.authMode = signup ? "signup" : "login";

    show(nameInput, signup);
    show(usernameInput, signup);
    show(emailInput, signup || reset);
    show(identifierInput, login);
    show(passwordInput, login || signup || (verify && state.pending && state.pending.kind === "reset"));
    show(confirmInput, signup);
    show(codeInput, verify);
    show(forgotBtn, login);
    if (toggleBtn) toggleBtn.textContent = login ? "Create a new account" : "Back to sign in";

    if (titleEl) {
      titleEl.textContent = signup ? "Create your account" : reset ? "Reset your password" : verify ? "Check your email" : "Welcome back";
    }
    if (kickerEl) {
      kickerEl.textContent = signup ? "YOUR FIRST ROOM" : verify ? "ONE LAST STEP" : reset ? "LET'S GET YOU BACK" : "GOOD TO SEE YOU";
    }
    if (subtitleEl) {
      subtitleEl.innerHTML = signup
        ? "<strong>Pick a @handle and a password — Google stays optional.</strong>"
        : verify
          ? "<strong>Enter the code we emailed you.</strong>"
          : reset
            ? "<strong>We will email a code so you can choose a new password.</strong>"
            : "<strong>Sign in with your email or username.</strong>";
    }
    if (login) {
      passwordInput.placeholder = "Password";
      passwordInput.autocomplete = "current-password";
    } else if (signup) {
      passwordInput.placeholder = "Create a password";
      passwordInput.autocomplete = "new-password";
    } else if (verify && state.pending && state.pending.kind === "reset") {
      passwordInput.placeholder = "New password";
      passwordInput.autocomplete = "new-password";
    }
    if (submitBtn) submitBtn.textContent = label();
    if (verify) setTimeout(function () { codeInput.focus(); }, 60);
  }

  toggleBtn && toggleBtn.addEventListener("click", function () {
    if (state.busy) return;
    setError("");
    setNote("");
    state.pending = null;
    if (state.mode === "signup") {
      setMode("login");
    } else {
      setMode("signup");
    }
  });

  forgotBtn && forgotBtn.addEventListener("click", function () {
    if (state.busy) return;
    setError("");
    setNote("");
    state.pending = null;
    setMode("reset");
    var hint = emailInput && emailInput.value ? emailInput.value : (identifierInput && identifierInput.value.indexOf("@") > -1 ? identifierInput.value : "");
    if (emailInput && hint) emailInput.value = hint;
    setTimeout(function () { (emailInput || identifierInput).focus(); }, 60);
  });

  async function clerk() {
    if (!window.ChatBoxAuth || typeof window.ChatBoxAuth.init !== "function") {
      throw new Error("Sign-in is not configured on this page — reload and try again.");
    }
    var instance = await window.ChatBoxAuth.init();
    if (!instance) throw new Error("Sign-in is not configured on this page — reload and try again.");
    return instance;
  }

  async function finish() {
    try {
      var result = await window.ChatBoxAuth.link(true);
      if (!result || !result.linked) {
        var why = (result && result.reason) || "no profile";
        try { sessionStorage.setItem("chatbox:stackIssue", JSON.stringify({ reason: why })); } catch (_) {}
      }
    } catch (err) {
      console.warn("[chatbox] profile link after sign-in failed:", (err && err.message) || err);
    }
    window.location.replace("chat.html");
  }

  async function advanceSignIn(attempt) {
    var instance = await clerk();
    if (attempt.status === "complete") {
      await instance.setActive({ session: attempt.createdSessionId });
      return finish();
    }
    /* Password sign-in only ever asks for a second factor (email code) on an
       unrecognised device. A first factor here would mean the identifier is
       unverified — Clerk needs an emailAddressId ChatBox does not collect —
       so say that instead of preparing a factor that cannot complete. */
    if (attempt.status === "needs_second_factor") {
      var factors = attempt.supportedSecondFactors || [];
      var hasEmailCode = factors.some(function (f) { return f.strategy === "email_code"; });
      if (!hasEmailCode) throw new Error("This account needs a verification method ChatBox cannot show yet.");
      await attempt.prepareSecondFactor({ strategy: "email_code" });
      state.pending = { kind: "signin", attempt: attempt, status: attempt.status, strategy: "email_code" };
      setMode("verify");
      setNote("We emailed you a code. Enter it below.");
      return;
    }
    throw new Error("Sign-in needs another step: " + attempt.status);
  }

  async function doLogin() {
    var identifier = String(identifierInput && identifierInput.value || "").trim();
    var password = String(passwordInput && passwordInput.value || "");
    if (!identifier) throw new Error("Enter your email or username.");
    if (!password) throw new Error("Enter your password.");
    setError("");
    setBusy(true, "Signing in…");
    var instance = await clerk();
    var attempt = await instance.client.signIn.create({ identifier: identifier, password: password });
    await advanceSignIn(attempt);
  }

  function validateUsername(value) {
    var uname = String(value || "").trim().replace(/^@+/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(uname)) {
      throw new Error("Usernames use 3–20 lowercase letters, numbers or underscores.");
    }
    return uname;
  }

  async function doSignup() {
    var name = String(nameInput && nameInput.value || "").trim().replace(/\s+/g, " ");
    var username = validateUsername(usernameInput && usernameInput.value);
    var email = String(emailInput && emailInput.value || "").trim().toLowerCase();
    var password = String(passwordInput && passwordInput.value || "");
    var confirm = String(confirmInput && confirmInput.value || "");

    if (name.length < 2) throw new Error("Enter a display name with at least 2 characters.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
    if (password.length < 8) throw new Error("Use a password with at least 8 characters.");
    if (password !== confirm) throw new Error("The two passwords do not match.");
    if (nameInput) nameInput.value = name;

    setError("");
    setBusy(true, "Creating account…");
    var instance = await clerk();
    var signUp = await instance.client.signUp.create({
      firstName: name,
      username: username,
      emailAddress: email,
      password: password,
    });

    if (signUp.status === "complete") {
      await instance.setActive({ session: signUp.createdSessionId });
      return finish();
    }

    var missing = (signUp.missingFields || []).join(", ");
    if (missing && missing.indexOf("email_address") === -1 && missing.indexOf("username") === -1) {
      throw new Error("The account needs more details ChatBox cannot collect yet: " + missing);
    }

    var emailObj = (signUp.emailAddress || "").toLowerCase();
    var unverified = (signUp.unverifiedFields || []).some(function (f) { return String(f).indexOf("email") === 0; }) || !emailObj;
    if (unverified || signUp.status === "missing_requirements") {
      await signUp.prepareEmailAddressVerification({ strategy: "email_code" });
      state.pending = { kind: "signup", signUp: signUp };
      setMode("verify");
      setNote("We emailed a 6-digit code to " + (emailObj || email) + ". Enter it to finish.");
      return;
    }
    throw new Error("Sign-up needs another step: " + signUp.status);
  }

  async function doVerify() {
    var code = String(codeInput && codeInput.value || "").trim();
    if (!/^\d{4,8}$/.test(code)) throw new Error("Enter the code from your email.");
    var pending = state.pending;
    if (!pending) throw new Error("That code step expired — start again.");
    var instance = await clerk();
    setError("");
    setBusy(true, "Verifying…");

    if (pending.kind === "signup") {
      var result = await pending.signUp.attemptEmailAddressVerification({ code: code });
      if (result.status === "complete") {
        await instance.setActive({ session: result.createdSessionId });
        return finish();
      }
      if (result.status === "missing_requirements") {
        throw new Error("This account still needs: " + (result.missingFields || []).join(", "));
      }
      throw new Error("Verification needs another step: " + result.status);
    }

    if (pending.kind === "signin") {
      var next = pending.status === "needs_second_factor"
        ? await pending.attempt.attemptSecondFactor({ strategy: pending.strategy, code: code })
        : await pending.attempt.attemptFirstFactor({ strategy: pending.strategy, code: code });
      return advanceSignIn(next);
    }

    if (pending.kind === "reset") {
      var password = String(passwordInput && passwordInput.value || "");
      if (password.length < 8) throw new Error("Choose a new password with at least 8 characters.");
      var done = await pending.attempt.attemptFirstFactor({
        strategy: "reset_password_email_code",
        code: code,
        password: password,
      });
      return advanceSignIn(done);
    }

    throw new Error("That code step is no longer available — start again.");
  }

  async function doReset() {
    var email = String(emailInput && emailInput.value || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter the email on your account.");
    setError("");
    setBusy(true, "Sending code…");
    var instance = await clerk();
    var attempt = await instance.client.signIn.create({
      strategy: "reset_password_email_code",
      identifier: email,
    });
    state.pending = { kind: "reset", attempt: attempt };
    setMode("verify");
    setNote("We emailed a code to " + email + ". Enter it with your new password.");
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (state.busy) return;
    try {
      if (state.mode === "signup") await doSignup();
      else if (state.mode === "verify") await doVerify();
      else if (state.mode === "reset") await doReset();
      else await doLogin();
    } catch (err) {
      console.error("[chatbox] auth step failed:", err);
      setBusy(false);
      setError(errorText(err));
    }
  });

  setMode("login");
})();
