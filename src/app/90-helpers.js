/* =========================================================
   HELPERS
   ========================================================= */


function sanitizeMessage(value) {
  const container = document.createElement("div");
  container.textContent = String(value ?? "");

  return container.textContent
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, MAX_MESSAGE_LENGTH);
}

function enforceSendRateLimit() {
  const now = Date.now();
  sendTimestamps = sendTimestamps.filter(
    (timestamp) => now - timestamp < SEND_WINDOW_MS
  );

  if (sendTimestamps.length >= SEND_LIMIT) {
    throw new Error("Too many messages. Please wait a few seconds.");
  }

  sendTimestamps.push(now);
}



if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("verified") === "1") {
}


if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
