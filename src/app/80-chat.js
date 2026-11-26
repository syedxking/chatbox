/* =========================================================
   SELECT USER
   ========================================================= */


function closeMobileChat() {
  // Clear the group typing row while its id is still known, then leave.
  if (typeof clearGroupTyping === "function") clearGroupTyping();
  selectedUser = null;
  activeGroupId = null;
  delete document.body.dataset.chatId;
  // UI layer (src/ui/chat-theme.js) falls back to the default backdrop.
  window.dispatchEvent(new CustomEvent("chatbox:conversation", { detail: { id: "" } }));
  document.body.classList.remove("chat-open", "group-mode");
  document.querySelector(".app")?.classList.remove("chat-open");
  chatPanel?.classList.add("hidden");
  emptyChat?.classList.remove("hidden");
  // Drops our own typing row: the DM one through lastTypingRef, nothing else
  // is left to clear here because selectedUser is already null.
  stopTypingWatcher();
  if (unsubscribeMessages) {
    unsubscribeMessages();
    unsubscribeMessages = null;
  }
  if (typeof groupMessagesUnsubscribe !== "undefined" && groupMessagesUnsubscribe) {
    groupMessagesUnsubscribe();
    groupMessagesUnsubscribe = null;
  }
  if (typeof groupTypingUnsub !== "undefined" && groupTypingUnsub) {
    groupTypingUnsub();
    groupTypingUnsub = null;
  }
  renderUsers();
}
document.getElementById("chatBackBtn")?.addEventListener("click", closeMobileChat);

function selectUser(user) {

  selectedUser = user;
  document.body.classList.remove("group-mode");
  // Leaving a group thread: drop its typing row and listener so 1:1 messages
  // own the panel.
  if (activeGroupId) {
    if (typeof clearGroupTyping === "function") clearGroupTyping();
    activeGroupId = null;
    if (typeof groupMessagesUnsubscribe !== "undefined" && groupMessagesUnsubscribe) {
      groupMessagesUnsubscribe();
      groupMessagesUnsubscribe = null;
    }
  }
  chatAvatar?.classList.remove("has-photo");
  closeChatSearch();

  // Chat themes are stored per conversation — tell the UI layer which one is open.
  document.body.dataset.chatId = user.uid;
  window.dispatchEvent(new CustomEvent("chatbox:conversation", { detail: { id: user.uid } }));

  // If this user blocked us, show a notice instead of opening the chat.
  getDoc(doc(db, "settings", user.uid, "contacts", currentUser.uid))
    .then((snap) => {
      if (snap.exists() && snap.data()?.blocked === true) {
        selectedUser = null;
        renderUsers();
        showAppToast("This user is not accepting messages right now.", "error");
      }
    })
    .catch(() => {});

  emptyChat.classList.add("hidden");

  chatPanel.classList.remove("hidden");
  document.body.classList.add("chat-open");
  document.querySelector(".app")?.classList.add("chat-open");


  const name = resolveUserDisplayName(user);

  chatName.textContent = name;

  chatAvatar.textContent =
    firstLetter(name);
  chatAvatar.removeAttribute("data-fallback");
  chatAvatar.setAttribute("data-fallback", firstLetter(name));
  void lookupPhoto(user.uid).then((url) => {
    if (!chatAvatar) return;
    if (url) {
      chatAvatar.classList.add("has-photo");
      chatAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(name))}</span>`;
    } else {
      chatAvatar.classList.remove("has-photo");
      chatAvatar.textContent = firstLetter(name);
    }
  });


  chatStatus.textContent =
    "";
  const presence = presenceDetails.get(user.uid) || {};
  setStatusElement(chatStatus, presence.online === true, presence.lastSeen);
  chatStatus.classList.toggle("idle", presence.online === true && presence.idle === true);

  watchTyping(user.uid);


  /*
   Re-render sidebar
  */

  renderUsers();


  /*
   Load messages
  */

  subscribeToMessages();

}


/* =========================================================
   CONVERSATION ID
   ========================================================= */

function conversationId(
  uid1,
  uid2
) {

  return [
    uid1,
    uid2
  ]
    .sort()
    .join("_");

}


/* =========================================================
   REALTIME MESSAGES
   ========================================================= */

let messagesRenderedOnce = false;

/** Full hover timestamp, e.g. "10/7/2026, 3:42 PM". */
function fullTimestamp(date) {
  try {
    return date.toLocaleString(undefined, {
      month: "numeric", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit"
    });
  } catch (_) {
    return date.toLocaleString();
  }
}

/** Relative label from epoch ms (kept separate from relativeTime(), which
 *  expects a Firestore Timestamp). */
function relativeTimeFromMs(ms) {
  const seconds = Math.max(0, Math.floor((Date.now() - Number(ms || 0)) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return seconds + " sec ago";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " hr ago";
  const days = Math.floor(hours / 24);
  return days + " day" + (days === 1 ? "" : "s") + " ago";
}

/** True when the message body is nothing but emoji (Discord jumbo style). */
function isEmojiOnly(text) {
  const raw = String(text || "").trim();
  if (!raw || raw.length > 24) return false;
  const compact = raw.replace(/[\s\uFE0F\u200D]/g, "");
  if (!compact) return false;
  try {
    return /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u20E3]+$/u.test(compact);
  } catch (_) {
    return false;
  }
}

/** 60s refresh for every visible relative timestamp. */
if (typeof window !== "undefined" && !window.__chatboxRelTimeTimer) {
  window.__chatboxRelTimeTimer = window.setInterval(() => {
    document.querySelectorAll("#messages .msg-rel-time[data-ms]").forEach((node) => {
      node.textContent = relativeTimeFromMs(node.dataset.ms);
    });
  }, 60000);
}

async function subscribeToMessages() {


  if (unsubscribeMessages) {

    unsubscribeMessages();

    unsubscribeMessages = null;

  }


  messagesRenderedOnce = false;
  messagesEl.innerHTML =
    `
    <div class="empty">
      Loading messages...
    </div>
    `;


  if (
    !currentUser ||
    !selectedUser
  ) {

    return;

  }

  if (!(await areFriends(currentUser.uid, selectedUser.uid))) {
    messageForm?.classList.add("friend-locked");
    messagesEl.innerHTML = `<div class="empty">Become friends to start chatting.</div>`;
    return;
  }

  // Blocked either way → no conversation view.
  try {
    const [theyBlocked, iBlocked] = await Promise.all([
      getDoc(doc(db, "settings", selectedUser.uid, "contacts", currentUser.uid)),
      getDoc(doc(db, "settings", currentUser.uid, "contacts", selectedUser.uid))
    ]);
    if (theyBlocked.exists() && theyBlocked.data()?.blocked === true) {
      messageForm?.classList.add("friend-locked");
      messagesEl.innerHTML = `<div class="empty">This user is not accepting messages right now.</div>`;
      return;
    }
    if (iBlocked.exists() && iBlocked.data()?.blocked === true) {
      messageForm?.classList.add("friend-locked");
      messagesEl.innerHTML = `<div class="empty">You blocked this user. Unblock them from their profile panel.</div>`;
      return;
    }
  } catch (_) { /* settings are optional */ }

  messageForm?.classList.remove("friend-locked");


  const chatId =
    conversationId(
      currentUser.uid,
      selectedUser.uid
    );


  const messagesRef =
    collection(
      db,
      "chats",
      chatId,
      "messages"
    );


  const q =
    query(
      messagesRef,
      orderBy(
        "createdAt",
        "asc"
      )
    );


  unsubscribeMessages =
    onSnapshot(

      q,

      (snapshot) => {

        const wasNearBottom =
          messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140;
        const firstPaint = !messagesRenderedOnce;
        const lastReadKey = "chatbox:lastRead:" + chatId + ":" + currentUser.uid;
        let lastReadMs = Number(localStorage.getItem(lastReadKey) || 0) || 0;
        let insertedNewSeparator = false;
        let previousSenderId = null;
        let previousMessageMs = 0;

        // Build off-DOM and swap once: emptying the live list mid-render made
        // images/audio re-layout and the whole screen blink on every update.
        const prevScrollTop = messagesEl.scrollTop;
        const renderBuffer = document.createElement("div");
        renderBuffer.className = "messages-inner";

        void ensureMutedCache();

        let renderedMessages = 0;
        let previousDateKey = "";
        // Read once per render — reading it per message made long chats crawl.
        const hiddenSet = loadLocalSet(localHiddenKey);


        if (snapshot.empty) {

          const emptyNode = document.createElement("div");
          emptyNode.className = "empty";
          emptyNode.textContent = "No messages yet. Say hello!";
          messagesEl.replaceChildren(emptyNode);

          return;

        }


        snapshot.forEach((item) => {
            const data = item.data();
            const messageDate = data.createdAt?.toDate?.() || new Date();
            const dateKey = messageDate.toDateString();
            const dateLabel = dateSeparatorLabel(messageDate);
            const ms = messageDate.getTime();
            const isOwn = data.senderId === currentUser.uid;
            const senderUser = isOwn ? currentUser : selectedUser;
            const senderName = resolveUserDisplayName(senderUser || {});
            const textBody = String(data.text || "");
            const reactions = data.reactions || {};
            const pinned = data.pinned === true;
            const status = String(data.status || "sent");
            const hidden = hiddenSet.has(item.id);
            const url = firstUrl(textBody);

            let ticks = "";
            if (isOwn) {
              if (status === "seen") ticks = '<span class="message-ticks seen">✓✓</span>';
              else if (status === "delivered") ticks = '<span class="message-ticks delivered">✓✓</span>';
              else ticks = '<span class="message-ticks single">✓</span>';
            }

            /* ── date separator (pill centered on a full-width rule) ── */
            let newDay = false;
            if (dateKey !== previousDateKey) {
              const separator = document.createElement("div");
              separator.className = "date-separator";
              separator.setAttribute("role", "separator");
              separator.innerHTML = `<span>${escapeHTML(String(dateLabel).toUpperCase())}</span>`;
              renderBuffer.appendChild(separator);
              previousDateKey = dateKey;
              previousSenderId = null;
              previousMessageMs = 0;
              newDay = true;
            }

            /* ── NEW separator: first message after the last read marker ── */
            if (!insertedNewSeparator && lastReadMs > 0 && ms > lastReadMs + 1000) {
              const nl = document.createElement("div");
              nl.className = "new-separator";
              nl.setAttribute("role", "separator");
              nl.innerHTML = "<span>NEW</span>";
              renderBuffer.appendChild(nl);
              insertedNewSeparator = true;
            }

            /* ── grouping: same sender, same day, within 5 minutes ── */
            const sameGroup =
              !newDay &&
              previousSenderId === data.senderId &&
              ms - previousMessageMs <= 5 * 60 * 1000;
            previousSenderId = data.senderId;
            previousMessageMs = ms;

            const row = document.createElement("div");
            row.className =
              "message-row " +
              (isOwn ? "sent" : "received") +
              (sameGroup ? " msg-continuation" : " msg-group-start");
            row.dataset.fulltime = fullTimestamp(messageDate);

            const initial = firstLetter(senderName);
            const avatar = avatarHTML(data.senderId, initial, "msg-avatar");
            const head = (isOwn || sameGroup)
              ? ""
              : `<div class="msg-head"><span class="msg-author">${escapeHTML(senderName)}</span></div>`;

            row.innerHTML = `<div class="msg-avatar-slot">${avatar}</div><div class="msg-body">${head}</div>`;
            const body = row.querySelector(".msg-body");

            const reactionEntries = Object.entries(reactions);
            const uniqEmojis = [...new Set(reactionEntries.map(([, e]) => e))].slice(0, 3);
            const myReaction = reactions[currentUser.uid] || "";
            const who = reactionEntries.length
              ? (myReaction
                  ? `You${reactionEntries.length > 1 ? " + " + (reactionEntries.length - 1) + " others" : ""}`
                  : `${reactionEntries.length} reaction${reactionEntries.length > 1 ? "s" : ""}`)
              : "";
            const reactionSummary = reactionEntries.length
              ? `<button type="button" class="reaction-summary" data-message-action="react-toggle" aria-label="Message reactions ${reactionEntries.length}">${uniqEmojis.map((e) => escapeHTML(String(e))).join("")}${reactionEntries.length > 1 ? `<span class="reaction-count">${reactionEntries.length}</span>` : ""}<span class="reaction-tooltip">${escapeHTML(who)}</span></button>`
              : "";
            const pinnedLabel = pinned ? `<div class="message-pin-badge">📌 Pinned</div>` : "";
            const translated = data.translatedText
              ? `<div class="message-translation"><span class="message-meta-label">Translated</span> ${escapeHTML(String(data.translatedText))}</div>`
              : "";
            const reply = data.replyTo || null;
            const replyBlock = reply?.text || reply?.name
              ? `<div class="reply-quote" data-reply-to="${escapeHTML(reply.id || "")}"><span class="reply-quote-name">${escapeHTML(reply.name || "")}</span><span class="reply-quote-text">${escapeHTML(String(reply.text || "").slice(0, 120))}</span></div>`
              : "";
            const hiddenNote = hidden ? `<div class="message-meta-label">Hidden from your view</div>` : "";
            const forwarded = /^\[Forwarded\]/.test(textBody) ? `<span class="message-meta-label">Forwarded</span>` : "";

            const quick = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
            const toolbar = `
              <div class="msg-toolbar" role="toolbar" aria-label="Message actions" tabindex="-1">
                <div class="msg-toolbar-row reactions" aria-label="Quick reactions">
                  ${quick.map((e) => `<button type="button" class="msg-emoji-btn" data-message-action="react-set" data-emoji="${e}" aria-label="React with ${e}" title="React ${e}">${e}</button>`).join("")}
                  <button type="button" class="msg-emoji-btn" data-message-action="react" aria-label="Open reactions" title="Reactions">🙂</button>
                </div>
                <div class="msg-toolbar-row actions">
                  <button type="button" class="msg-act-btn" data-message-action="reply" aria-label="Reply"><span aria-hidden="true">↩</span> Reply</button>
                  <button type="button" class="msg-act-btn" data-message-action="forward" aria-label="Forward"><span aria-hidden="true">➦</span> Forward</button>
                  <button type="button" class="msg-act-btn" data-message-action="pin" aria-label="${pinned ? "Unpin message" : "Pin message"}"><span aria-hidden="true">📌</span> ${pinned ? "Unpin" : "Pin"}</button>
                  <button type="button" class="msg-act-btn" data-message-action="delete" aria-label="Delete message"><span aria-hidden="true">🗑</span> Delete</button>
                  <button type="button" class="msg-act-btn msg-more-btn" data-message-action="more-menu" aria-label="More actions" title="More" aria-haspopup="true">⋯</button>
                </div>
              </div>`;

            const bubble = document.createElement("div");
            bubble.className = "message " + (isOwn ? "sent" : "received");
            if (hidden) bubble.classList.add("message-local-hidden");
            if (isEmojiOnly(textBody)) bubble.classList.add("emoji-only");
            bubble.innerHTML = `
              <label class="msg-select-box"><input type="checkbox" data-select-msg="${escapeHTML(item.id)}" aria-label="Select message"></label>
              ${pinnedLabel}
              ${replyBlock}
              ${hiddenNote}
              ${data.fileUrl && data.type !== "text" ? "" : `<p>${escapeHTML(textBody)}</p>`}
              ${attachmentHTML(data)}
              ${translated}
              ${reactionSummary}
              ${toolbar}`;

            bubble.dataset.messageId = item.id;
            bubble.dataset.messageText = textBody;
            bubble.dataset.reactions = JSON.stringify(reactions);
            bubble.dataset.pinned = pinned ? "1" : "";
            bubble.dataset.senderId = String(data.senderId || "");
            bubble.dataset.status = status;
            bubble.dataset.hasUrl = url ? "1" : "";
            bubble.tabIndex = 0;

            if (Date.now() - ms < 15000) bubble.classList.add("msg-new");

            const meta = document.createElement("div");
            meta.className = "msg-meta";
            meta.innerHTML = `
              ${forwarded}
              <span class="msg-rel-time" data-ms="${ms}">${relativeTimeFromMs(ms)}</span>
              ${data.editedAt ? '<span class="message-meta-label">edited</span>' : ""}
              ${ticks}`;
            body.appendChild(bubble);
            body.appendChild(meta);
            renderBuffer.appendChild(row);
            renderedMessages += 1;

            /* delivery + seen receipts, sound for fresh arrivals */
            if (data.receiverId === currentUser.uid && data.senderId !== currentUser.uid) {
              const messageRef = doc(db, "chats", chatId, "messages", item.id);
              if (data.status !== "seen") {
                updateDoc(messageRef, { status: "seen" }).catch((error) => {
                  console.error("Could not mark message as seen:", error);
                });
              }
              if (Date.now() - ms < 15000 && !mutedUids.has(data.senderId)) {
                playMessageSound();
              }
            }
          }
        );

        if (!renderedMessages) {
          const emptyNode = document.createElement("div");
          emptyNode.className = "empty";
          emptyNode.textContent = "No messages yet. Say hello!";
          messagesEl.replaceChildren(emptyNode);
        } else {
          messagesEl.replaceChildren(renderBuffer);
        }

        if (!renderedMessages) {
          // nothing to scroll to
        } else if (wasNearBottom || firstPaint) {
          messagesEl.scrollTo({
            top: messagesEl.scrollHeight,
            behavior: firstPaint ? "auto" : "smooth"
          });
          const stamps = messagesEl.querySelectorAll(".msg-rel-time[data-ms]");
          const newest = stamps[stamps.length - 1];
          const newestMs = Number(newest?.dataset.ms || 0);
          if (newestMs) {
            try { localStorage.setItem(lastReadKey, String(newestMs)); } catch (_) {}
          }
        } else {
          // Reading history: keep the reader exactly where they were.
          messagesEl.scrollTop = prevScrollTop;
          const jump = document.getElementById("scrollToLatestBtn");
          if (jump) {
            jump.textContent = "↓ New messages";
            jump.classList.remove("hidden");
          }
        }

        messagesRenderedOnce = true;

      },


      (error) => {

        console.error(
          "Messages error:",
          error
        );


        messagesEl.innerHTML =
          `
          <div class="empty">
            Could not load messages:
            ${escapeHTML(error.message)}
          </div>
          `;

      }

    );

}


/* =========================================================
   SEND TEXT MESSAGE
   ========================================================= */

let sendingMessage = false;

messageForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  if (!(currentUser || ChatBoxAuth.user()) || !currentUser || (currentUser || ChatBoxAuth.user()).uid !== currentUser.uid) {
    currentUser = null;
    window.location.replace("index.html");
    return;
  }

  // A held Enter key or a double tap used to queue the same text twice.
  if (sendingMessage) return;

  const text = sanitizeMessage(messageInput.value);
  if (!text || !currentUser) return;
  if (!activeGroupId && !selectedUser) return;

  const replySnapshot = pendingReply?.id ? { ...pendingReply } : null;
  const editingId = pendingEdit?.id || null;

  // Empty the composer now, before any await: the send uses the captured text,
  // so whatever the round trip does the box is clean and cannot re-send.
  messageInput.value = "";
  autosizeComposer();
  syncSendState();
  renderComposerChip(null);

  sendingMessage = true;
  try {
    if (editingId) {
      const messageRef = doc(db, "chats", conversationId(currentUser.uid, selectedUser.uid), "messages", editingId);
      await updateDoc(messageRef, { text, editedAt: serverTimestamp() });
      messageInput.focus();
      showAppToast("Message edited.", "success");
      return;
    }
    enforceSendRateLimit();
    // Paint the bubble immediately; the Firestore snapshot replaces it.
    const pendingNode = appendPendingMessage(text);
    try {
      if (activeGroupId) {
        await createGroupMessage({ type: "text", text, replyTo: replySnapshot });
      } else {
        await createMessage({
          type: "text",
          text,
          status: "sent",
          ...(replySnapshot ? { replyTo: replySnapshot } : {})
        });
      }
    } catch (sendError) {
      pendingNode?.remove();
      throw sendError;
    }
    messageInput.focus();
  } catch (error) {
    console.error(error);
    // Give the text back so nothing is lost.
    if (!messageInput.value) {
      messageInput.value = text;
      autosizeComposer();
      syncSendState();
    }
    showAppToast("Message could not be sent: " + error.message, "error");
  } finally {
    sendingMessage = false;
  }
});


async function createMessage(payload) {
  if (
    !(currentUser || ChatBoxAuth.user()) ||
    !currentUser ||
    (currentUser || ChatBoxAuth.user()).uid !== currentUser.uid ||
    !selectedUser
  ) {
    window.location.replace("index.html");
    throw new Error("No chat selected.");
  }

  // Hard client gate: unverified accounts cannot send messages to friends.
  // Google accounts are trusted-verified by Google itself.
  if (!isTrustedVerified(currentUser || ChatBoxAuth.user())) {
    showAppToast("Your email is not verified, so messaging is locked.", "error");
    throw new Error("Email verification required to send messages.");
  }

  if (!(await areFriendsCached(currentUser.uid, selectedUser.uid))) {
    throw new Error("You can only message accepted friends.");
  }

  const type = payload.type || "text";

  // Text messages require non-empty body.
  // File and voice messages carry text as a label/filename — allow empty.
  const text = sanitizeMessage(payload.text);
  if (type === "text" && !text) {
    throw new Error("Message cannot be empty.");
  }

  // A data: URL this large would blow the rule's field cap and come back as
  // "permission denied", so refuse it here with an honest message.
  if (payload.fileUrl && String(payload.fileUrl).length > 850000) {
    throw new Error("that attachment is too large to send. Try a smaller photo or file.");
  }

  const chatId = conversationId(currentUser.uid, selectedUser.uid);
  const messagesRef = collection(db, "chats", chatId, "messages");

  const messageDoc = {
    senderId: currentUser.uid,
    receiverId: selectedUser.uid,
    type,
    text,
    status: payload.status || "sent",
    ...(payload.fileUrl ? { fileUrl: payload.fileUrl } : {}),
    ...(payload.fileName ? { fileName: String(payload.fileName).slice(0, 120) } : {}),
    ...(payload.mimeType ? { mimeType: String(payload.mimeType).slice(0, 120) } : {}),
    ...(Number.isFinite(payload.fileSize) ? { fileSize: payload.fileSize } : {}),
    ...(Number.isFinite(payload.duration) ? { duration: payload.duration } : {}),
    ...(payload.replyTo && payload.replyTo.id ? { replyTo: { id: String(payload.replyTo.id).slice(0, 40), name: String(payload.replyTo.name || "").slice(0, 60), text: String(payload.replyTo.text || "").slice(0, 200) } } : {}),
    createdAt: serverTimestamp(),
  };

  try {
    await addDoc(messagesRef, messageDoc);
  } catch (error) {
    const code = String(error?.code || "").toLowerCase();
    if (!code.includes("permission-denied")) throw error;

    // The security rule reads the email_verified CLAIM from the ID token. A
    // token issued before verification (or before the account flag was
    // corrected) still says false, so a verified account can be refused.
    // Force a refresh, then retry once before giving up.
    await (currentUser || ChatBoxAuth.user())?.getIdToken(true).catch(() => {});
    try {
      await addDoc(messagesRef, messageDoc);
    } catch (retryError) {
      const retryCode = String(retryError?.code || "").toLowerCase();
      if (retryCode.includes("permission-denied")) {
        // Only blame verification when the account really is unverified.
        // Attachments used to trip the size cap and wrongly opened the
        // verify popup for accounts that were already verified.
        const verified = (currentUser || ChatBoxAuth.user())?.emailVerified === true && myProfile.emailVerified !== false;
        const attachment = Boolean(payload.fileUrl);
        if (!verified) {
          throw new Error(
            "your account is not verified for sending yet. Tap Verify to confirm your email, then send again after reloading."
          );
        }
        throw new Error(
          attachment
            ? "that attachment was rejected by the server. Try a smaller photo or file, then send again."
            : "the server rejected that message. Reload the app and try again."
        );
      }
      throw retryError;
    }
  }
}


/* =========================================================
   INSTANT SEND
   The bubble is painted before the network round trip, and the
   friendship document is cached for the session so a send costs
   one write instead of a read + write.
   ========================================================= */

const _friendshipCache = new Map();

async function areFriendsCached(uid1, uid2) {
  const key = friendshipId(uid1, uid2);
  if (_friendshipCache.get(key) === true) return true;
  const ok = await areFriends(uid1, uid2);
  if (ok) _friendshipCache.set(key, true);
  return ok;
}

function appendPendingMessage(text) {
  if (!messagesEl) return null;
  messagesEl.querySelector(".empty")?.remove();

  const row = document.createElement("div");
  row.className = "message-row sent msg-group-start is-pending";
  row.innerHTML =
    '<div class="msg-avatar-slot"></div>' +
    '<div class="msg-body">' +
    '<div class="message sent"><p></p></div>' +
    '<div class="msg-meta"><span class="msg-rel-time"></span>' +
    '<span class="message-ticks single">✓</span></div></div>';
  row.querySelector("p").textContent = text;

  const now = new Date();
  row.querySelector(".msg-rel-time").textContent =
    String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");

  messagesEl.appendChild(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return row;
}
