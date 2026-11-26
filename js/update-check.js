/* Release feed watcher.
   ---------------------------------------------------------
   /version.json is the same feed the desktop app reads. `webBuild` is the
   build number build.mjs stamps on <html data-build>; when the feed announces
   a newer one, this window is running a cached bundle and the user is told to
   reload. An installed (Electron) copy keeps its own shell, so it only needs a
   restart — the page inside is the thing that changed. */
(function () {
  "use strict";

  var pageBuild = parseInt(document.documentElement.getAttribute("data-build") || "0", 10) || 0;

  function updateBanner(manifest) {
    if (document.getElementById("chatboxUpdateBanner")) return;
    var desktop = !!(window.chatboxDesktop && window.chatboxDesktop.isDesktop);
    var bar = document.createElement("div");
    bar.id = "chatboxUpdateBanner";
    bar.setAttribute("role", "status");
    bar.style.cssText =
      "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;" +
      "display:flex;align-items:center;gap:12px;max-width:min(560px,92vw);padding:11px 14px;" +
      "border-radius:14px;background:#0f172a;color:#e8eefc;border:1px solid rgba(198,255,79,.34);" +
      "box-shadow:0 18px 46px rgba(2,6,23,.5);font:600 13px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif";

    var text = document.createElement("span");
    text.textContent = desktop
      ? "ChatBox has been updated (build " + manifest.webBuild + "). Restart the app to load it."
      : "A new ChatBox build is ready (build " + manifest.webBuild + "). Reload to update.";

    var reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = desktop ? "Restart" : "Reload";
    reload.style.cssText =
      "flex:0 0 auto;border:0;border-radius:10px;padding:8px 13px;cursor:pointer;" +
      "background:#c6ff4f;color:#0a1020;font:800 12.5px/1 system-ui,sans-serif";
    reload.addEventListener("click", function () { location.reload(); });

    var close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "×";
    close.style.cssText =
      "flex:0 0 auto;border:0;background:transparent;color:#94a3b8;font-size:18px;line-height:1;cursor:pointer";
    close.addEventListener("click", function () { bar.remove(); });

    bar.append(text, reload, close);
    document.body.appendChild(bar);
  }

  var request;
  try {
    request = fetch("version.json", { cache: "no-store" });
  } catch (_) {
    return;
  }

  request
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (manifest) {
      if (!manifest) return;
      var latest = Number(manifest.webBuild || 0);
      if (pageBuild && latest > pageBuild) updateBanner(manifest);
    })
    .catch(function () { /* offline or feed missing: never block the app */ });
})();
