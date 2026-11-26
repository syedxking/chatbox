/* Feature flags.
   The site runs on exactly one stack now: Clerk for sign-in, Supabase for
   data. Firebase has been removed, so the old `?auth=firebase&data=firebase`
   switch and the remembered per-tab override are gone — an old link can no
   longer strand a tab on a backend that does not exist.

   The config check stays: a page whose `js/stack-config.js` did not load
   cannot sign anyone in or read any data, and saying so in the console is
   better than failing with Clerk's "Missing publishableKey" later. */
(function () {
  // Clear what earlier builds persisted, so nobody keeps stale flags.
  try {
    localStorage.removeItem("chatbox:flags");
    sessionStorage.removeItem("chatbox:flags:tab");
  } catch (_) {}

  var stack = window.CHATBOX_STACK || {};
  if (!(stack.clerk && stack.clerk.publishableKey && stack.clerk.frontendApi)) {
    console.warn("[chatbox] Clerk config is missing on this page — sign-in will not work.");
  }
  if (!(stack.supabase && stack.supabase.url && stack.supabase.anonKey)) {
    console.warn("[chatbox] Supabase config is missing on this page — data will not load.");
  }

  /* Kept for the admin build that still calls it. */
  window.chatboxGrantClerk = function () {};

  var flags = { auth: "clerk", data: "supabase" };
  window.CHATBOX_FLAGS = flags;
  window.chatboxFlag = function (name) { return flags[name]; };
})();
