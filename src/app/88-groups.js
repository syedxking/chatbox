/* =========================================================
   GROUP CHAT
   ---------------------------------------------------------
   groups/{groupId}          { name, members[], createdBy, createdAt }
   groups/{groupId}/messages { senderId, senderName, type, text, ... }

   Groups live in their own section of the message list and open in
   the normal chat panel, so reactions-free group threads still feel
   like the rest of the app (same bubbles, same composer).
   ========================================================= */

const groupSheet = document.getElementById("groupSheet");
const groupBody = document.getElementById("groupBody");
const groupNavBtn = document.getElementById("groupNavBtn");
const closeGroupBtn = document.getElementById("closeGroupBtn");

let groupUnsubscribe = null;
let groupMessagesUnsubscribe = null;
let myGroups = [];
let groupThreadGroup = null;
let groupListRenderQueued = false;

/* ── data helpers ─────────────────────────────────────── */

function currentGroupsForSidebar() {
  const term = String(searchUsers?.value || "").trim().toLowerCase().replace(/^@+/, "");
  if (!term) return myGroups;
  return myGroups.filter((group) => String(group.name || "").toLowerCase().includes(term));
}

function groupMemberLabel(group) {
  const count = Array.isArray(group.members) ? group.members.length : 0;
  return count === 1 ? "1 member" : `${count} members`;
}

function groupInitial(name) {
  return String(name || "G").trim().charAt(0).toUpperCase() || "G";
}

/* ── sidebar section ──────────────────────────────────── */

function renderSidebarGroups() {
  if (!userList) return;
  userList.querySelector(".groups-section")?.remove();

  const groups = currentGroupsForSidebar();
  if (!groups.length && !myGroups.length && searchUsers?.value?.trim()) return;

  const section = document.createElement("div");
  section.className = "groups-section";

  const rows = groups
    .map(
      (group) => `
      <div class="user group-row-item${activeGroupId === group.id ? " active" : ""}" data-group-id="${escapeHTML(group.id)}">
        <div class="avatar group-avatar">${group.photoUrl
          ? `<img src="${escapeHTML(group.photoUrl)}" alt="" width="34" height="34" decoding="async">`
          : '<img src="assets/icon-group.svg" alt="" width="26" height="26" decoding="async">'}</div>
        <div class="user-info">
          <strong>${escapeHTML(group.name || "Group")}</strong>
          <small>${escapeHTML(groupMemberLabel(group))}</small>
        </div>
      </div>`
    )
    .join("");

  section.innerHTML = `
    <div class="groups-heading">
      <span>Groups</span>
      <button type="button" class="groups-new-btn" id="groupsNewBtn" title="New group" aria-label="New group">+</button>
    </div>
    ${rows || '<p class="groups-empty">No groups yet</p>'}`;

  userList.appendChild(section);
  section.querySelector("#groupsNewBtn")?.addEventListener("click", openGroupSheet);
  section.querySelectorAll(".group-row-item").forEach((row) => {
    row.addEventListener("click", () => {
      const group = myGroups.find((item) => item.id === row.dataset.groupId);
      if (group) openGroupConversation(group);
    });
  });
}

function scheduleGroupSidebarRender() {
  if (groupListRenderQueued) return;
  groupListRenderQueued = true;
  requestAnimationFrame(() => {
    groupListRenderQueued = false;
    renderSidebarGroups();
  });
}

/* ── opening a group conversation ─────────────────────── */

function openGroupConversation(group) {
  if (!group || !currentUser) return;
  clearGroupTyping();
  activeGroupId = group.id;
  groupThreadGroup = group;
  selectedUser = null;
  closeChatSearch();

  groupMessagesUnsubscribe?.();
  groupMessagesUnsubscribe = null;
  groupTypingUnsub?.();
  groupTypingUnsub = null;
  document.getElementById("typingIndicator")?.classList.add("hidden");
  if (unsubscribeMessages) {
    unsubscribeMessages();
    unsubscribeMessages = null;
  }

  document.body.dataset.chatId = "";
  document.body.classList.add("chat-open", "group-mode");
  document.querySelector(".app")?.classList.add("chat-open");
  emptyChat?.classList.add("hidden");
  chatPanel?.classList.remove("hidden");

  chatName.textContent = group.name || "Group";
  chatAvatar.classList.add("has-photo");
  chatAvatar.innerHTML = group.photoUrl
    ? `<img src="${escapeHTML(group.photoUrl)}" alt="" decoding="async">`
    : '<img src="assets/icon-group.svg" alt="" decoding="async">';
  chatRoleBadge?.classList.add("hidden");
  const statusEl = document.getElementById("chatStatus");
  if (statusEl) statusEl.textContent = groupMemberLabel(group);
  renderSidebarGroups();

  messagesEl.replaceChildren();
  watchGroupTyping(group.id);
  groupMessagesUnsubscribe = onSnapshot(
    query(collection(db, "groups", group.id, "messages"), orderBy("createdAt", "asc"), limit(300)),
    (snapshot) => renderGroupMessages(snapshot, group),
    (error) => {
      console.warn("Group messages unavailable:", error.message);
      const failed = document.createElement("div");
      failed.className = "empty";
      failed.textContent = "Could not load this group: " + error.message;
      messagesEl.replaceChildren(failed);
    }
  );
}

const GROUP_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏"];
/* The reaction map behind each rendered bubble. Keeping it out of the markup
   avoids embedding JSON (with its quotes) in an HTML attribute. */
const groupReactionCache = new Map();

function groupReactionBar(id, reactions) {
  const mine = reactions[currentUser.uid] || "";
  const chips = Object.entries(reactions)
    .slice(0, 4)
    .map(([uid, emoji]) => `<span class="greaction-chip${uid === currentUser.uid ? " mine" : ""}">${escapeHTML(String(emoji))}</span>`)
    .join("");
  return `<div class="greactions" role="group" aria-label="Reactions">
    ${chips ? `<span class="greaction-summary">${chips}</span>` : ""}
    ${GROUP_QUICK_REACTIONS.map(
      (emoji) => `<button type="button" class="greaction-btn${mine === emoji ? " active" : ""}" data-greact="${emoji}" data-mid="${escapeHTML(id)}" aria-label="React ${emoji}">${emoji}</button>`
    ).join("")}
  </div>`;
}

function renderGroupMessages(snapshot, group) {
  if (!messagesEl) return;
  const wasNearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 160;
  const buffer = document.createElement("div");
  buffer.className = "messages-inner";

  if (snapshot.empty) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = `Say hello to ${group.name || "the group"}.`;
    messagesEl.replaceChildren(empty);
    return;
  }

  let previousDateKey = "";
  let previousSenderId = null;
  let previousMs = 0;

  snapshot.forEach((item) => {
    const data = item.data() || {};
    const when = data.createdAt?.toDate?.() || new Date();
    const dateKey = when.toDateString();
    if (dateKey !== previousDateKey) {
      const separator = document.createElement("div");
      separator.className = "date-separator";
      separator.innerHTML = `<span>${escapeHTML(String(dateSeparatorLabel(when)).toUpperCase())}</span>`;
      buffer.appendChild(separator);
      previousDateKey = dateKey;
      previousSenderId = null;
      previousMs = 0;
    }

    const isOwn = data.senderId === currentUser.uid;
    const sameGroup = !isOwn && previousSenderId === data.senderId && when.getTime() - previousMs <= 5 * 60 * 1000;
    previousSenderId = data.senderId;
    previousMs = when.getTime();

    const text = String(data.text || "");
    const reactions = data.reactions || {};
    groupReactionCache.set(item.id, reactions);
    const pinned = data.pinned === true;
    const reply = data.replyTo || null;
    const row = document.createElement("div");
    row.className = "message-row " + (isOwn ? "sent" : "received") + (sameGroup ? " msg-continuation" : " msg-group-start");
    row.innerHTML =
      '<div class="msg-avatar-slot"></div><div class="msg-body">' +
      (isOwn || sameGroup ? "" : `<div class="msg-head"><span class="msg-author">${escapeHTML(String(data.senderName || "Member"))}</span></div>`) +
      "</div>";

    const bubble = document.createElement("div");
    bubble.className = "message " + (isOwn ? "sent" : "received");
    bubble.dataset.messageId = item.id;
    bubble.innerHTML = `
      ${pinned ? '<div class="message-pin-badge">📌 Pinned</div>' : ""}
      ${reply && (reply.text || reply.name)
        ? `<div class="reply-quote"><span class="reply-quote-name">${escapeHTML(String(reply.name || ""))}</span><span class="reply-quote-text">${escapeHTML(String(reply.text || "").slice(0, 120))}</span></div>`
        : ""}
      ${data.fileUrl && data.type !== "text" ? "" : `<p>${escapeHTML(text)}</p>`}
      ${typeof attachmentHTML === "function" ? attachmentHTML(data) : ""}
      ${groupReactionBar(item.id, reactions)}
      <div class="gmsg-actions">
        <button type="button" class="gmsg-act" data-greply="${escapeHTML(item.id)}" title="Reply">↩</button>
        <button type="button" class="gmsg-act" data-gpin="${escapeHTML(item.id)}" title="${pinned ? "Unpin" : "Pin"}">📌</button>
        ${isOwn ? `<button type="button" class="gmsg-act" data-gdel="${escapeHTML(item.id)}" title="Delete">🗑</button>` : ""}
      </div>`;
    if (isEmojiOnly(text)) bubble.classList.add("emoji-only");
    /* The pin button reads this class to decide whether it is pinning or
       unpinning; without it every press meant "pin". */
    if (pinned) bubble.classList.add("pinned");

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.innerHTML = `<span class="msg-rel-time">${relativeTimeFromMs(when.getTime())}</span>`;

    const body = row.querySelector(".msg-body");
    body.appendChild(bubble);
    body.appendChild(meta);
    buffer.appendChild(row);
  });

  messagesEl.replaceChildren(buffer);
  if (wasNearBottom) messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: "auto" });
}

/* ── group message actions ─────────────────────────────── */

function findGroupMessage(id) {
  return [...messagesEl.querySelectorAll(".message")].find((n) => n.dataset.messageId === id) || null;
}

messagesEl?.addEventListener("click", async (event) => {
  if (!activeGroupId) return;
  const reactBtn = event.target.closest("[data-greact]");
  const replyBtn = event.target.closest("[data-greply]");
  const pinBtn = event.target.closest("[data-gpin]");
  const delBtn = event.target.closest("[data-gdel]");
  if (!reactBtn && !replyBtn && !pinBtn && !delBtn) return;

  const id = (reactBtn || replyBtn || pinBtn || delBtn).dataset.greact
    || (replyBtn && replyBtn.dataset.greply)
    || (pinBtn && pinBtn.dataset.gpin)
    || (delBtn && delBtn.dataset.gdel);
  const messageId = reactBtn?.dataset.mid || replyBtn?.dataset.greply || pinBtn?.dataset.gpin || delBtn?.dataset.gdel;
  const ref = doc(db, "groups", activeGroupId, "messages", messageId);

  try {
    if (reactBtn) {
      const current = reactBtn.classList.contains("active") ? "" : reactBtn.dataset.greact;
      const reactions = { ...(groupReactionCache.get(messageId) || {}) };
      if (!current || reactions[currentUser.uid] === current) delete reactions[currentUser.uid];
      else reactions[currentUser.uid] = current;
      await updateDoc(ref, { reactions });
      return;
    }
    if (replyBtn) {
      const bubble = findGroupMessage(messageId);
      const authorEl = [...messagesEl.querySelectorAll(".message-row")]
        .find((r) => r.querySelector(".message")?.dataset.messageId === messageId)
        ?.querySelector(".msg-author");
      const title = authorEl?.textContent?.trim() || "Member";
      const quote = bubble?.querySelector("p")?.textContent?.trim() || "";
      pendingReply = { id: messageId, name: title, text: quote };
      renderComposerChip({ kind: "reply", title, text: quote });
      messageInput?.focus();
      return;
    }
    if (pinBtn) {
      const bubble = findGroupMessage(messageId);
      const pinnedNow = bubble?.classList.contains("pinned");
      await updateDoc(ref, { pinned: !pinnedNow });
      return;
    }
    if (delBtn) {
      await deleteDoc(ref);
    }
  } catch (error) {
    console.error(error);
    showAppToast("That action failed: " + error.message, "error");
  }
});

/* ── typing indicator ──────────────────────────────────── */

let groupTypingAt = 0;
let groupTypingUnsub = null;

function watchGroupTyping(groupId) {
  groupTypingUnsub?.();
  const label = document.getElementById("typingIndicator");
  groupTypingUnsub = onSnapshot(collection(db, "groups", groupId, "typing"), (snapshot) => {
    if (!label) return;
    const now = Date.now();
    const names = [];
    snapshot.forEach((item) => {
      const data = item.data() || {};
      if (item.id === currentUser.uid) return;
      if (now - Number(data.at || 0) > TYPING_TTL_MS) return;
      names.push(String(data.name || "Someone"));
    });
    if (names.length) {
      label.textContent = `${names.slice(0, 2).join(", ")} ${names.length > 1 ? "are" : "is"} typing…`;
      label.classList.remove("hidden");
    } else {
      label.classList.add("hidden");
    }
  }, () => {});
}

messageInput?.addEventListener("input", () => {
  if (activeGroupId) markGroupTyping();
});

/* Leaving a group or sending into it removes our typing row right away. A row
   nobody comes back to clear is swept by the typing-purge database job. */
function clearGroupTyping() {
  if (!activeGroupId || !currentUser) return;
  // The row is gone, so the throttle must not keep the next keystroke from
  // writing a fresh one.
  groupTypingAt = 0;
  Promise.resolve(deleteDoc(doc(db, "groups", activeGroupId, "typing", currentUser.uid))).catch(() => {});
}

function markGroupTyping() {
  if (!activeGroupId || !currentUser) return;
  const now = Date.now();
  if (now - groupTypingAt < 2500) return;
  groupTypingAt = now;
  setDoc(doc(db, "groups", activeGroupId, "typing", currentUser.uid), {
    name: currentUser.displayName || currentUser.email || "Member",
    at: now,
  }, { merge: true }).catch(() => {});
}

/* Send into the open group. Mirrors createMessage's shape so reactions,
   replies and attachments render the same way in either thread. */
async function createGroupMessage(payload) {
  if (!(currentUser || ChatBoxAuth.user()) || !currentUser || !activeGroupId) throw new Error("No group selected.");
  if (!isTrustedVerified(currentUser || ChatBoxAuth.user())) {
    showAppToast("Your email is not verified, so messaging is locked.", "error");
    throw new Error("Email verification required to send messages.");
  }

  const type = payload.type || "text";
  const text = sanitizeMessage(payload.text || "");
  if (type === "text" && !text) throw new Error("Message cannot be empty.");
  if (payload.fileUrl && String(payload.fileUrl).length > 850000) {
    throw new Error("that attachment is too large to send. Try a smaller photo or file.");
  }

  const messageDoc = {
    senderId: currentUser.uid,
    senderName: currentUser.displayName || currentUser.email || "Member",
    type,
    text,
    status: payload.status || "sent",
    reactions: {},
    pinned: false,
    ...(payload.fileUrl ? { fileUrl: payload.fileUrl } : {}),
    ...(payload.fileName ? { fileName: String(payload.fileName).slice(0, 120) } : {}),
    ...(payload.mimeType ? { mimeType: String(payload.mimeType).slice(0, 120) } : {}),
    ...(Number.isFinite(payload.fileSize) ? { fileSize: payload.fileSize } : {}),
    ...(Number.isFinite(payload.duration) ? { duration: payload.duration } : {}),
    ...(payload.replyTo && payload.replyTo.id
      ? { replyTo: { id: String(payload.replyTo.id).slice(0, 40), name: String(payload.replyTo.name || "").slice(0, 60), text: String(payload.replyTo.text || "").slice(0, 200) } }
      : {}),
    createdAt: serverTimestamp(),
  };

  const messagesRef = collection(db, "groups", activeGroupId, "messages");
  try {
    await addDoc(messagesRef, messageDoc);
  } catch (error) {
    if (!String(error?.code || "").toLowerCase().includes("permission-denied")) throw error;
    // A token minted before verification still carries the old claim.
    await (currentUser || ChatBoxAuth.user())?.getIdToken(true).catch(() => {});
    try {
      await addDoc(messagesRef, messageDoc);
    } catch (retryError) {
      const attachment = Boolean(payload.fileUrl);
      throw new Error(
        attachment
          ? "that attachment was rejected by the server. Try a smaller photo or file, then send again."
          : "the server rejected that message. Reload the app and try again."
      );
    }
  }
  clearGroupTyping();
}

/* Route media through whichever conversation is open. */
function deliverMessage(payload) {
  return activeGroupId ? createGroupMessage(payload) : createMessage(payload);
}

/* ── create-group sheet ───────────────────────────────── */

function openGroupSheet() {
  if (!groupSheet) return;
  groupSheet.classList.add("open");
  groupSheet.setAttribute("aria-hidden", "false");
  renderGroupCreate();
}

function closeGroupSheet() {
  if (!groupSheet) return;
  groupSheet.classList.remove("open");
  groupSheet.setAttribute("aria-hidden", "true");
}

function renderGroupCreate() {
  const friends = (usersCache || []).filter((user) => friendIds.has(user.uid)).slice(0, 80);

  groupBody.innerHTML = `
    <form id="groupCreateForm" class="group-create">
      <label class="group-label">Group name
        <input id="groupNameInput" type="text" maxlength="60" placeholder="Weekend crew" required>
      </label>
      <p class="group-label">Add friends</p>
      <div class="group-friends">
        ${
          friends.length
            ? friends
                .map(
                  (friend) => `
          <label class="group-friend">
            <input type="checkbox" value="${escapeHTML(friend.uid)}">
            <span>${escapeHTML(friend.name || friend.username || "Friend")}</span>
          </label>`
                )
                .join("")
            : '<p class="group-empty">Add some friends first — groups are built from your friend list.</p>'
        }
      </div>
      <div class="group-actions">
        <button type="button" id="cancelGroupBtn" class="group-ghost">Cancel</button>
        <button type="submit" class="group-primary">Create group</button>
      </div>
    </form>`;

  groupBody.querySelector("#cancelGroupBtn").addEventListener("click", closeGroupSheet);
  groupBody.querySelector("#groupCreateForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = groupBody.querySelector("#groupNameInput").value.trim();
    const members = [...groupBody.querySelectorAll(".group-friend input:checked")].map((input) => input.value);
    if (!name) return showAppToast("Give the group a name.", "error");
    if (!members.length) return showAppToast("Pick at least one friend.", "error");

    try {
      const ref = await addDoc(collection(db, "groups"), {
        name,
        members: [currentUser.uid, ...members],
        // Whoever creates the group owns it.
        admins: [currentUser.uid],
        photoUrl: "",
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
      });
      closeGroupSheet();
      showAppToast("Group created — you are the admin", "success");
      const created = { id: ref.id, name, members: [currentUser.uid, ...members], admins: [currentUser.uid], photoUrl: "", createdBy: currentUser.uid };
      myGroups = [created, ...myGroups.filter((g) => g.id !== ref.id)];
      renderSidebarGroups();
      openGroupConversation(created);
    } catch (error) {
      console.error(error);
      showAppToast("Could not create the group: " + error.message, "error");
    }
  });
}

/* ── listener ─────────────────────────────────────────── */

function startGroupListener() {
  groupUnsubscribe?.();
  groupUnsubscribe = null;
  myGroups = [];
  if (!currentUser) {
    renderSidebarGroups();
    return;
  }

  groupUnsubscribe = onSnapshot(
    query(collection(db, "groups"), where("members", "array-contains", currentUser.uid)),
    (snapshot) => {
      myGroups = snapshot.docs.map((item) => ({ id: item.id, ...(item.data() || {}) }));
      scheduleGroupSidebarRender();

      // Keep the open conversation and the settings sheet in sync with the
      // document, so a rename/kick/photo shows up everywhere immediately.
      const active = myGroups.find((item) => item.id === activeGroupId);
      if (active) {
        groupThreadGroup = active;
        if (chatName) chatName.textContent = active.name || "Group";
        const statusEl = document.getElementById("chatStatus");
        if (statusEl) statusEl.textContent = groupMemberLabel(active);
        if (chatAvatar) {
          chatAvatar.classList.add("has-photo");
          chatAvatar.innerHTML = active.photoUrl
            ? `<img src="${escapeHTML(active.photoUrl)}" alt="" decoding="async">`
            : '<img src="assets/icon-group.svg" alt="" decoding="async">';
        }
        if (groupSheet?.classList.contains("open") && !document.activeElement?.closest("#groupBody")) {
          renderGroupSettings(active);
        }
      } else if (activeGroupId) {
        // Removed from the group (or it was deleted): leave the thread.
        closeGroupSheet();
        if (typeof closeMobileChat === "function") closeMobileChat();
      }
    },
    (error) => console.warn("Groups unavailable:", error.message)
  );
}

groupNavBtn?.addEventListener("click", openGroupSheet);
closeGroupBtn?.addEventListener("click", closeGroupSheet);
groupSheet?.addEventListener("click", (event) => {
  if (event.target === groupSheet) closeGroupSheet();
});

/* =========================================================
   GROUP ADMIN — settings sheet
   ========================================================= */

function isGroupAdmin(group) {
  if (!group || !currentUser) return false;
  const admins = Array.isArray(group.admins) ? group.admins : [];
  return admins.includes(currentUser.uid) || group.createdBy === currentUser.uid;
}

function openGroupSettings(group) {
  if (!group || !groupSheet || !groupBody) return;
  groupSheet.classList.add("open");
  groupSheet.setAttribute("aria-hidden", "false");
  renderGroupSettings(group);
}

function renderGroupSettings(group) {
  const admin = isGroupAdmin(group);
  const members = Array.isArray(group.members) ? group.members : [];
  const admins = Array.isArray(group.admins) ? group.admins : (group.createdBy ? [group.createdBy] : []);

  const rows = members
    .map((uid) => {
      const user = (usersCache || []).find((item) => item.uid === uid) || {};
      const isMe = uid === currentUser.uid;
      const label = isMe
        ? "You"
        : (user.name || user.username || "Member");
      const handle = user.username ? `@${user.username}` : "";
      const isGroupAdminUser = admins.includes(uid) || group.createdBy === uid;
      return `
        <div class="gm-row" data-uid="${escapeHTML(uid)}">
          <div class="avatar gm-avatar">${escapeHTML(firstLetter(label))}</div>
          <div class="gm-info">
            <strong>${escapeHTML(label)}</strong>
            <small>${escapeHTML(handle)}</small>
          </div>
          ${isGroupAdminUser ? '<span class="gm-badge">Admin</span>' : ""}
          ${
            admin && !isMe
              ? `<button type="button" class="gm-kick" data-kick="${escapeHTML(uid)}">Remove</button>`
              : ""
          }
        </div>`;
    })
    .join("");

  groupBody.innerHTML = `
    <div class="gs-hero">
      <label class="gs-photo" title="${admin ? "Change group photo" : "Group photo"}">
        ${
          group.photoUrl
            ? `<img src="${escapeHTML(group.photoUrl)}" alt="">`
            : '<img src="assets/icon-group.svg" alt="">'
        }
        ${admin ? '<span class="gs-photo-hint">Change</span>' : ""}
        ${admin ? '<input id="gsPhotoInput" type="file" accept="image/*" hidden>' : ""}
      </label>
      <p class="gs-sub">${members.length} member${members.length === 1 ? "" : "s"}${admin ? " · You are the admin" : ""}</p>
    </div>

    ${
      admin
        ? `<label class="group-label">Group name
             <input id="gsNameInput" type="text" maxlength="60" value="${escapeHTML(group.name || "")}">
           </label>
           <div class="group-actions">
             <button type="button" class="group-primary" id="gsSaveName">Save name</button>
           </div>`
        : `<p class="gs-name">${escapeHTML(group.name || "Group")}</p>`
    }

    <p class="group-label">Members</p>
    <div class="gm-list">${rows || '<p class="group-empty">No members yet.</p>'}</div>
    ${admin ? "" : '<p class="group-empty">Only a group admin can change these settings.</p>'}
  `;

  groupBody.querySelector("#gsSaveName")?.addEventListener("click", async () => {
    const name = String(groupBody.querySelector("#gsNameInput")?.value || "").trim();
    if (!name) return showAppToast("Give the group a name.", "error");
    try {
      await updateDoc(doc(db, "groups", group.id), { name });
      group.name = name;
      groupThreadGroup = { ...group };
      if (activeGroupId === group.id) chatName.textContent = name;
      myGroups = myGroups.map((item) => (item.id === group.id ? { ...item, name } : item));
      renderSidebarGroups();
      showAppToast("Group name saved", "success");
    } catch (error) {
      console.error(error);
      showAppToast("Could not rename the group: " + error.message, "error");
    }
  });

  groupBody.querySelector("#gsPhotoInput")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const pending = appendPendingMessage?.("Updating group photo…");
    try {
      const compressed = (await compressGroupPhoto(file)) || file;
      const dataUrl = await blobToDataURL(compressed);
      if (dataUrl.length > 190000) throw new Error("That photo is too large — pick a smaller one.");
      await updateDoc(doc(db, "groups", group.id), { photoUrl: dataUrl });
      group.photoUrl = dataUrl;
      groupThreadGroup = { ...group };
      if (activeGroupId === group.id) {
        chatAvatar.innerHTML = `<img src="${escapeHTML(dataUrl)}" alt="" decoding="async">`;
      }
      myGroups = myGroups.map((item) => (item.id === group.id ? { ...item, photoUrl: dataUrl } : item));
      renderSidebarGroups();
      renderGroupSettings(group);
      showAppToast("Group photo updated", "success");
    } catch (error) {
      console.error(error);
      showAppToast("Could not update the photo: " + error.message, "error");
    } finally {
      pending?.remove();
    }
  });

  groupBody.querySelectorAll("[data-kick]").forEach((button) => {
    button.addEventListener("click", async () => {
      const uid = button.dataset.kick;
      const nextMembers = members.filter((id) => id !== uid);
      if (!nextMembers.length) return;
      try {
        await updateDoc(doc(db, "groups", group.id), { members: nextMembers });
        group.members = nextMembers;
        groupThreadGroup = { ...group };
        myGroups = myGroups.map((item) => (item.id === group.id ? { ...item, members: nextMembers } : item));
        renderSidebarGroups();
        renderGroupSettings(group);
        showAppToast("Member removed from the group", "success");
      } catch (error) {
        console.error(error);
        showAppToast("Could not remove that member: " + error.message, "error");
      }
    });
  });
}

/* Square, small, and well under the 200 KB rule cap. */
async function compressGroupPhoto(file) {
  if (!String(file.type || "").startsWith("image/") || typeof createImageBitmap !== "function") return null;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const size = 320;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const scale = Math.max(size / bitmap.width, size / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size, size);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  } finally {
    bitmap.close?.();
  }
}

/* The 3-dot menu shows a single entry inside a group. */
document.getElementById("chatMoreMenu")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-chat-action]");
  if (!button) return;
  if (button.dataset.chatAction !== "group-settings") return;
  event.preventDefault();
  event.stopPropagation();
  const menu = document.getElementById("chatMoreMenu");
  const trigger = document.getElementById("chatMoreBtn");
  menu?.classList.add("hidden");
  trigger?.setAttribute("aria-expanded", "false");
  const group = myGroups.find((item) => item.id === activeGroupId);
  if (group) openGroupSettings(group);
});
