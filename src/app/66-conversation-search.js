/* =========================================================
   CONVERSATION SEARCH (client-side over the rendered messages)
   The messages are already in the DOM, so searching costs no reads.
   ========================================================= */

let chatSearchMatches = [];
let chatSearchIndex = -1;
let chatSearchTimer = null;
let chatSearchObserver = null;

function chatSearchParts() {
  return {
    bar: document.getElementById("chatSearchBar"),
    input: document.getElementById("chatSearchInput"),
    count: document.getElementById("chatSearchCount")
  };
}

function clearChatSearchMarks() {
  document
    .querySelectorAll("#messages .message.search-hit, #messages .message.search-current")
    .forEach((node) => node.classList.remove("search-hit", "search-current"));
  chatSearchMatches = [];
  chatSearchIndex = -1;
}

function paintChatSearchMatch() {
  const { count } = chatSearchParts();
  document
    .querySelectorAll("#messages .message.search-current")
    .forEach((node) => node.classList.remove("search-current"));
  if (!chatSearchMatches.length) {
    if (count) count.textContent = "No matches";
    return;
  }
  const node = chatSearchMatches[chatSearchIndex];
  if (node) {
    node.classList.add("search-current");
    node.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  if (count) count.textContent = `${chatSearchIndex + 1}/${chatSearchMatches.length}`;
}

function runChatSearch() {
  const { input, count } = chatSearchParts();
  const term = String(input?.value || "").trim().toLowerCase();
  clearChatSearchMarks();
  if (!term) {
    if (count) count.textContent = "";
    return;
  }
  chatSearchMatches = Array.from(document.querySelectorAll("#messages .message"))
    .filter((node) => String(node.dataset.messageText || "").toLowerCase().includes(term));
  chatSearchMatches.forEach((node) => node.classList.add("search-hit"));
  if (!chatSearchMatches.length) {
    if (count) count.textContent = "No matches";
    return;
  }
  // Land on the newest match — that is nearly always the one being looked for.
  chatSearchIndex = chatSearchMatches.length - 1;
  paintChatSearchMatch();
}

/* A re-render (new message, reaction, delivery tick) rebuilds the bubbles, so
   the highlight has to be re-applied instead of silently disappearing. */
function watchChatSearchDom() {
  if (chatSearchObserver || typeof MutationObserver === "undefined") return;
  const container = document.getElementById("messages");
  if (!container) return;
  chatSearchObserver = new MutationObserver(() => {
    const { bar, input } = chatSearchParts();
    if (!bar || bar.classList.contains("hidden") || !String(input?.value || "").trim()) return;
    clearTimeout(chatSearchTimer);
    chatSearchTimer = setTimeout(runChatSearch, 120);
  });
  chatSearchObserver.observe(container, { childList: true });
}

function openChatSearch() {
  const { bar, input } = chatSearchParts();
  if (!bar) return;
  bar.classList.remove("hidden");
  watchChatSearchDom();
  input?.focus();
  input?.select();
  runChatSearch();
}

function closeChatSearch() {
  const { bar, input, count } = chatSearchParts();
  bar?.classList.add("hidden");
  if (input) input.value = "";
  if (count) count.textContent = "";
  clearTimeout(chatSearchTimer);
  clearChatSearchMarks();
}

function stepChatSearch(delta) {
  if (!chatSearchMatches.length) return;
  chatSearchIndex = (chatSearchIndex + delta + chatSearchMatches.length) % chatSearchMatches.length;
  paintChatSearchMatch();
}

document.getElementById("chatSearchBtn")?.addEventListener("click", () => {
  const { bar } = chatSearchParts();
  if (bar && !bar.classList.contains("hidden")) closeChatSearch();
  else openChatSearch();
});
document.getElementById("chatSearchInput")?.addEventListener("input", () => {
  clearTimeout(chatSearchTimer);
  chatSearchTimer = setTimeout(runChatSearch, 180);
});
document.getElementById("chatSearchInput")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    stepChatSearch(event.shiftKey ? -1 : 1);
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeChatSearch();
  }
});
document.getElementById("chatSearchPrev")?.addEventListener("click", () => stepChatSearch(-1));
document.getElementById("chatSearchNext")?.addEventListener("click", () => stepChatSearch(1));
document.getElementById("chatSearchClose")?.addEventListener("click", closeChatSearch);
