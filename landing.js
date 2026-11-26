/* =========================================================
   landing.js — landing page behaviour (no dependencies)
   1. Scroll reveal via IntersectionObserver
   2. Login modal: open/close, focus, Escape, backdrop, auto-open
      for ?verified=1 / ?account=removed / #login
   3. Smooth in-page anchors
   ========================================================= */
(function () {
  "use strict";

  var body = document.body;

  /* ── scroll reveal ───────────────────────────────────── */
  var revealEls = Array.prototype.slice.call(document.querySelectorAll(".reveal"));
  if (!revealEls.length) return;

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reduceMotion || !("IntersectionObserver" in window)) {
    revealEls.forEach(function (el) { el.classList.add("is-in"); });
  } else {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* ── login modal ─────────────────────────────────────── */
  var modal = document.getElementById("loginModal");
  if (!modal) return;

  var lastFocused = null;

  function focusable() {
    return modal.querySelectorAll(
      'button:not([disabled]), [href], input:not([type="hidden"]):not([disabled]), select, textarea'
    );
  }

  function openLogin(wantSignup) {
    lastFocused = document.activeElement;
    modal.hidden = false;
    body.classList.add("lock");

    // The auth module publishes its current mode on <body>. Compare against
    // it instead of guessing from the toggle label (the label does not
    // contain "create" once you are already in signup mode, so repeated
    // opens used to get stuck in the wrong mode).
    var mode = body.dataset.authMode || "login";
    var want = wantSignup ? "signup" : "login";
    var toggle = document.getElementById("toggleAuth");
    // On the new sign-in stack the email/password form (and its toggle) is
    // hidden: Google creates the account, so there is no mode to switch to.
    if (mode !== want && toggle && toggle.offsetParent !== null) {
      try { toggle.click(); } catch (e) { /* noop */ }
    }

    var first = modal.querySelector('input:not([type="hidden"]):not(.hidden)');
    if (first) {
      window.setTimeout(function () { try { first.focus({ preventScroll: true }); } catch (e) {} }, 60);
    }
  }

  function closeLogin() {
    modal.hidden = true;
    body.classList.remove("lock");
    if (lastFocused && typeof lastFocused.focus === "function") {
      try { lastFocused.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  document.addEventListener("click", function (event) {
    var opener = event.target.closest("[data-open-login]");
    if (opener) {
      event.preventDefault();
      openLogin(opener.getAttribute("data-auth") === "signup");
      return;
    }
    if (event.target.closest("[data-close-login]")) {
      event.preventDefault();
      closeLogin();
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !modal.hidden) {
      closeLogin();
      return;
    }
    // Keep tab focus inside the dialog while it is open.
    if (event.key === "Tab" && !modal.hidden) {
      var items = focusable();
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    }
  });

  /* Auto-open when the app sends someone here for a reason. */
  var params = new URLSearchParams(window.location.search);
  if (window.location.hash === "#login" || params.has("verified") || params.has("account")) {
    openLogin(false);
  }

  /* ── smooth anchors ──────────────────────────────────── */
  document.addEventListener("click", function (event) {
    var link = event.target.closest('a[href^="#"]');
    if (!link) return;
    var id = link.getAttribute("href");
    if (!id || id === "#") return;
    var target = document.querySelector(id);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  });
})();

/* APK download: Firebase Hosting refuses .apk uploads on the free plan, so the
   signed package ships base64-encoded and is rebuilt into a real .apk file in
   the browser. Browsers keep the download filename, so it installs normally. */
(function wireApkDownload() {
  const button = document.getElementById('apkDownloadBtn');
  if (!button) return;

  button.addEventListener('click', async () => {
    const source = button.dataset.apk;
    if (!source) return;
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Preparing…';
    try {
      const response = await fetch(source, { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const base64 = (await response.text()).replace(/\s+/g, '');
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/vnd.android.package-archive' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'ChatBox-1.1.0.apk';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      button.textContent = 'Downloaded — open the file to install';
    } catch (error) {
      console.error(error);
      button.textContent = 'Download failed — try again';
      return;
    } finally {
      button.disabled = false;
      setTimeout(() => { button.textContent = original; }, 8000);
    }
  });
})();
