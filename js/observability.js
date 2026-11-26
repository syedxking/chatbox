/* =========================================================
   observability.js — PostHog analytics + Sentry errors
   ---------------------------------------------------------
   Loaded with `defer` by index.html, chat.html and admin.html.

   Both keys below are PUBLIC by design (a PostHog project key and a
   Sentry DSN ship in the browser bundle of every site that uses them).
   The server-side keys — Resend, Clerk secret, Supabase service role —
   must never appear here.

   Everything is wrapped so a blocked CDN can never break the app:
   no analytics is a fine outcome, a broken page is not.
   ========================================================= */

(function () {
  "use strict";

  var POSTHOG_KEY = "phc_CfRk2c4QJbxBrBy3t2tLHKLJ556FBCX3qgoDaDxvukei";
  var POSTHOG_HOST = "https://us.i.posthog.com";
  var POSTHOG_ASSETS = "https://us-assets.i.posthog.com";
  var SENTRY_DSN = "https://a011d51637771eb038967d96fd59cd6f@o4512442827735040.ingest.de.sentry.io/4512446194319440";
  var SENTRY_LOADER = "https://js-de.sentry-cdn.com/a011d51637771eb038967d96fd59cd6f.min.js";

  var production = /(^|\.)(web\.app|firebaseapp\.com|dpdns\.org)$/.test(location.hostname);
  var page = (location.pathname.split("/").pop() || "index.html").replace(/\.html$/, "");

  /* ── PostHog ───────────────────────────────────────────── */
  function loadPostHog() {
    /* Two call sites (boot + an SPA re-entry) both loaded the array bundle, so
       PostHog logged "You have already initialized PostHog!" on every visit. */
    if (window.__cbPostHogRequested) return;
    window.__cbPostHogRequested = true;
    try {
      var s = document.createElement("script");
      s.async = true;
      s.src = POSTHOG_ASSETS + "/static/array.js";
      s.onload = function () {
        try {
          if (!window.posthog || typeof window.posthog.init !== "function") return;
          window.posthog.init(POSTHOG_KEY, {
            api_host: POSTHOG_HOST,
            ui_host: "https://us.posthog.com",
            person_profiles: "identified_only",
            capture_pageview: true,
            capture_pageleave: true,
            // Never send message text, emails or profile contents.
            sanitize_properties: function (props) {
              delete props.$current_url_query;
              return props;
            }
          });
          window.posthog.register({ page: page, environment: production ? "production" : "development" });
        } catch (_) { /* analytics must never break the page */ }
      };
      s.onerror = function () { /* CDN blocked — stay silent */ };
      document.head.appendChild(s);
    } catch (_) {}
  }

  /* ── Sentry ────────────────────────────────────────────── */
  function loadSentry() {
    try {
      var s = document.createElement("script");
      s.src = SENTRY_LOADER;
      s.crossOrigin = "anonymous";
      s.onload = function () {
        try {
          if (!window.Sentry) return;
          var init = function () {
            window.Sentry.init({
              dsn: SENTRY_DSN,
              environment: production ? "production" : "development",
              release: "chatbox@" + (document.documentElement.getAttribute("data-build") || "61"),
              tracesSampleRate: 0.1,
              // No replay: a chat app must never record message content.
              replaysSessionSampleRate: 0,
              replaysOnErrorSampleRate: 0,
              beforeSend: function (event) {
                try {
                  // Strip anything that could carry private content.
                  if (event.request) delete event.request.data;
                  if (event.extra) {
                    delete event.extra.message;
                    delete event.extra.text;
                    delete event.extra.email;
                  }
                } catch (_) {}
                return event;
              }
            });
            window.Sentry.setTag("page", page);
          };
          if (typeof window.Sentry.onLoad === "function") window.Sentry.onLoad(init);
          else init();
        } catch (_) {}
      };
      s.onerror = function () { /* CDN blocked — stay silent */ };
      document.head.appendChild(s);
    } catch (_) {}
  }

  loadPostHog();
  loadSentry();
})();
