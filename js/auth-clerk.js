/* Clerk sign-in provider.
   Loaded on every page but inert unless the `auth` flag is "clerk", so the
   Firebase path stays exactly as it is until the flag is flipped.

   Sign-in uses Clerk's redirect flow rather than a popup: this is a multi-page
   site, the popup handshake needs the FAPI domain to be reachable and
   cookie-accessible on the app origin, and a blocked popup used to leave the
   button stuck on "Opening Google sign-in…". A full redirect always works and
   /sso-callback.html finishes the exchange. */
(function () {
  var STACK = window.CHATBOX_STACK || {};
  var clerkCfg = STACK.clerk || {};
  var sbCfg = STACK.supabase || {};

  var state = { clerk: null, loading: null, module: null, supabase: null, profile: null, linkPromise: null, sbLoading: null, autoLink: null, lastReason: "", lastError: null };

  /* The public config has to be present before anything may construct the
     Clerk SDK: instantiating it without a publishable key is what used to
     surface as "@clerk/clerk-js: Missing publishableKey" in production. */
  function configured() {
    return !!(clerkCfg.publishableKey && clerkCfg.frontendApi);
  }

  function usesClerk() {
    return configured() && !!(window.CHATBOX_FLAGS && window.CHATBOX_FLAGS.auth === "clerk");
  }

  /* CLERK_FRONTEND_API may arrive with or without a scheme. */
  function clerkHost() {
    return String(clerkCfg.frontendApi || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }

  /* Clerk's npm proxy stopped serving the ESM build: every
     `…/npm/@clerk/clerk-js@5/+esm` request answers 404, which failed the
     dynamic import and left the Google button stuck on "Opening…". The
     official browser bundle is still served from the same frontend API, so
     load that instead; with the publishable-key attribute it installs a ready
     instance on window.Clerk. It is also a constructor when the attribute is
     ignored, so init() handles both shapes. */
  async function loadClerkModule() {
    if (state.module) return state.module;
    var host = clerkHost();

    if (!(window.Clerk && typeof window.Clerk.load === "function")) {
      await new Promise(function (resolve, reject) {
        var script = document.createElement("script");
        script.src = "https://" + host + "/npm/@clerk/clerk-js@5/dist/clerk.browser.js";
        script.async = true;
        script.crossOrigin = "anonymous";
        script.setAttribute("data-clerk-publishable-key", clerkCfg.publishableKey);
        script.onload = resolve;
        script.onerror = function () {
          reject(new Error("Clerk could not be loaded from " + host));
        };
        document.head.appendChild(script);
      });
    }

    if (!window.Clerk) throw new Error("Clerk did not install itself on this page");
    state.module = { Clerk: window.Clerk };
    return state.module;
  }

  async function init() {
    if (!usesClerk()) return null;
    if (state.clerk) return state.clerk;
    if (state.loading) return state.loading;
    state.loading = (async function () {
      if (!configured()) {
        throw new Error("Clerk is not configured — js/stack-config.js is missing its publishable key");
      }
      var mod = await loadClerkModule();
      var Ctor = mod.Clerk || mod.default;
      var clerk = typeof Ctor === "function" ? new Ctor(clerkCfg.publishableKey) : Ctor;
      if (!clerk || typeof clerk.load !== "function") throw new Error("Clerk constructor not found in module");
      /* Every surface Clerk draws should say ChatBox, not Clerk: the SDK's own
         cards, the account-portal callbacks and the hosted pages all read this
         appearance. The Google account chooser is branded by the OAuth client
         itself, not by this object — the Clerk dashboard's Google connection
         has to carry the ChatBox name and logo for that screen (see the
         branding steps in the deploy notes). */
      await clerk.load({
        appearance: {
          variables: {
            colorPrimary: "#00a884",
            colorText: "#0f172a",
            colorBackground: "#ffffff",
            borderRadius: "12px",
            fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          },
          layout: {
            applicationName: "ChatBox",
            logoImageUrl: location.origin + "/assets/dragon.svg",
            logoLinkUrl: location.origin + "/",
            helpUrl: location.origin + "/",
            privacyPageUrl: location.origin + "/",
            termsPageUrl: location.origin + "/",
          },
        },
      });
      state.clerk = clerk;

      /* Clerk can surface a session after load() resolves (restored cookie,
         or a sign-in that completes while the page is already open). Claim
         once per user per page — never on an interval, never in a loop: the
         guard flips as soon as the profile is known. */
      var claimedFor = null;
      clerk.addListener(function () {
        var u = state.clerk && state.clerk.user;
        if (!u) { claimedFor = null; return; }
        if (state.profile || claimedFor === u.id) return;
        claimedFor = u.id;
        state.autoLink = null;
        void autoLink();
      });
      return clerk;
    })().catch(function (err) {
      state.loading = null; // let a retry try again instead of caching the failure
      throw err;
    });
    return state.loading;
  }

  function completeUrl() {
    return location.origin + "/chat.html";
  }

  async function signInWithGoogle() {
    var clerk = await init();
    if (!clerk) throw new Error("Clerk is not enabled on this page");
    // Already signed in (e.g. a second click): just continue.
    if (clerk.session) { location.href = completeUrl(); return; }
    if (!clerk.client) throw new Error("Clerk client is not ready");
    await clerk.client.signIn.authenticateWithRedirect({
      strategy: "oauth_google",
      redirectUrl: location.origin + "/sso-callback.html",
      redirectUrlComplete: completeUrl(),
    });
  }

  async function signOut() {
    var clerk = await init();
    if (clerk) await clerk.signOut();
    state.supabase = null;
  }

  function user() {
    return state.clerk && state.clerk.user ? state.clerk.user : null;
  }

  /** JWT for Supabase. The native Clerk↔Supabase integration validates it by JWKS. */
  async function token(skipCache) {
    var clerk = await init();
    if (!clerk || !clerk.session) return null;
    if (!skipCache) return clerk.session.getToken();
    return clerk.session.getToken({ skipCache: true }).catch(function () {
      return clerk.session.getToken();
    });
  }

  /* supabase-js is vendored (js/vendor/supabase.min.js) so the CSP keeps
     script-src 'self'. It is only fetched on pages that actually need it. */
  function loadSupabaseScript() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve();
    if (state.sbLoading) return state.sbLoading;
    state.sbLoading = new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = "js/vendor/supabase.min.js";
      el.onload = function () { resolve(); };
      el.onerror = function () { state.sbLoading = null; reject(new Error("supabase-js failed to load")); };
      document.head.appendChild(el);
    });
    return state.sbLoading;
  }

  async function supabase() {
    if (state.supabase) return state.supabase;
    var clerk = await init();
    if (!clerk || !clerk.session) throw new Error("Not signed in with Clerk");
    if (!sbCfg.url || !sbCfg.anonKey) throw new Error("Supabase config missing");
    await loadSupabaseScript();
    state.supabase = window.supabase.createClient(sbCfg.url, sbCfg.anonKey, {
      accessToken: async function () { return token(); },
    });
    return state.supabase;
  }

  /* Attach this Clerk account to its migrated Firebase profile row.
     The server verifies the token and reads the verified email from Clerk —
     see api/link.js. Cached for the tab so the boot path does one call. */
  function link(force) {
    if (state.profile && !force) return Promise.resolve({ linked: true, profile: state.profile, reason: "cached" });
    if (state.linkPromise && !force) return state.linkPromise;
    // A forced re-link must actually ask the server: the cached profile may
    // belong to a row that was unlinked or replaced since it was resolved.
    if (force) state.profile = null;
    state.linkPromise = (async function () {
      /* Right after a redirect the SDK can still hand back the previous
         session's token, and a cached one may already be expired; the server
         then answers 401 and a brand-new account would be bounced to the
         login card before its profile is created. Ask for an uncached token
         and retry once before treating the session as unusable. */
      var res, body;
      for (var attempt = 0; attempt < 2; attempt += 1) {
        var t = await token(attempt > 0);
        if (!t) throw new Error("Not signed in with Clerk");
        res = await fetch("/api/link", {
          method: "POST",
          headers: { Authorization: "Bearer " + t },
          credentials: "same-origin",
        });
        body = await res.json().catch(function () { return {}; });
        if (res.ok || res.status !== 401) break;
        if (attempt === 0) await new Promise(function (resolve) { setTimeout(resolve, 400); });
      }
      if (!res.ok) {
        throw new Error(body.reason || body.detail || body.error || "Link failed (" + res.status + ")");
      }
      if (body.profile) state.profile = body.profile;
      state.lastReason = body.reason || "";
      return body;
    })().catch(function (err) {
      state.linkPromise = null;
      throw err;
    });
    return state.linkPromise;
  }

  /* clerk.load() can resolve a moment before the session is attached, which
     made the boot after the Google redirect read "signed in, no profile" and
     bounce chat.html back to the login card. Give the handshake a few seconds
     before treating the session as absent. */
  async function waitForSession(clerk, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 4000);
    while (clerk && !clerk.session && Date.now() < deadline) {
      await new Promise(function (resolve) { setTimeout(resolve, 120); });
    }
    return !!(clerk && clerk.session);
  }

  /** Claim the migrated profile without being asked.
   *
   *  Runs on every flagged page load when a Clerk session already exists (a
   *  returning user, or the redirect back from Google), and again whenever
   *  Clerk reports a fresh sign-in in this tab. One attempt per tab is cached
   *  so restarting it costs nothing; a failure is logged and retried on the
   *  next signal instead of blocking the page. */
  function autoLink() {
    if (!usesClerk()) return Promise.resolve(null);
    if (state.autoLink) return state.autoLink;
    state.autoLink = (async function () {
      var clerk = await init();
      if (!clerk) return null;
      if (!clerk.session && !(await waitForSession(clerk, 4000))) return null;
      var res = await link(false);
      state.lastError = null;
      if (res && res.linked) {
        console.info("[chatbox] profile linked:", (res.profile && res.profile.id) || "", res.reason || "");
      } else if (res) {
        state.lastReason = res.reason || "unknown";
        console.info("[chatbox] no profile for this sign-in:", state.lastReason);
      }
      return res;
    })().catch(function (err) {
      state.autoLink = null;
      state.lastError = err;
      console.warn("[chatbox] automatic profile link skipped:", (err && err.message) || err);
      return null;
    });
    return state.autoLink;
  }

  /** Settles once the automatic claim has finished (or there is nothing to do). */
  function ready() { return autoLink(); }

  /** The profile row behind this session (migrated row once linked). */
  function profile() { return state.profile; }

  /** Why the last automatic link produced no profile, for the login card. */
  function lastReason() { return state.lastReason || ""; }

  /** The error behind the last failed automatic link, if any. */
  function lastError() { return state.lastError; }

  /** The id every row in Supabase is keyed by for this session. */
  function uid() {
    if (state.profile && state.profile.id) return state.profile.id;
    var u = user();
    return u ? u.id : null;
  }

  function onChange(cb) {
    if (!usesClerk()) return function () {};
    init().then(function (clerk) {
      if (!clerk) return;
      var lastSub = null;
      clerk.addListener(function () {
        var u = user();
        // A different (or first) user in this tab: claim their legacy row
        // before the app reads anything for them.
        if (u && u.id !== lastSub) {
          lastSub = u.id;
          state.autoLink = null;
          void autoLink();
        }
        if (!u) lastSub = null;
        cb(u);
      });
    }).catch(function (err) { console.error("Clerk init failed:", err); });
    return function () {};
  }

  function friendly(err) {
    var msg = String((err && err.message) || err || "Sign-in failed");
    var hint = err && err.errors && err.errors[0] && err.errors[0].longMessage;
    return (hint || msg).replace(/^Error:\s*/, "");
  }

  window.ChatBoxAuth = {
    configured: configured,
    usesClerk: usesClerk,
    init: init,
    signInWithGoogle: signInWithGoogle,
    signOut: signOut,
    user: user,
    token: token,
    supabase: supabase,
    link: link,
    autoLink: autoLink,
    ready: ready,
    profile: profile,
    lastReason: lastReason,
    lastError: lastError,
    uid: uid,
    onChange: onChange,
    friendly: friendly,
  };

  /* Flagged boot path: a returning user already has a session, so claim it as
     soon as the script runs — no manual ChatBoxAuth.link() call needed. */
  if (usesClerk()) void autoLink();
})();
