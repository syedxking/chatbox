/* =========================================================
   RENDER USERS
   ========================================================= */

/* Debounced sidebar search — typing fires at most one render per 140ms. */
let userListDebounceTimer = null;
function debounceRenderUserList() {
  clearTimeout(userListDebounceTimer);
  userListDebounceTimer = setTimeout(renderUsers, 140);
}

/* Live role watch: the badge states stay correct the moment an owner
   promotes/demotes someone — no reload needed. Refresh the caches, then
   re-render whatever surfaces are visible. */
let unsubscribeRoleWatch = null;
function startRoleWatch() {
  if (!currentUser || unsubscribeRoleWatch) return;
  try {
    unsubscribeRoleWatch = onSnapshot(
      query(collection(db, "publicProfiles"), where("role", "in", ["owner", "admin"])),
      (snap) => {
        const changed = new Map();
        snap.docChanges().forEach((change) => {
          const uid = change.doc.id;
          // 'removed' means the doc left the role query — demoted to member.
          const role = change.type === "removed" ? "" : normalizeRole(change.doc.data()?.role);
          roleCache.set(uid, role);
          changed.set(uid, role);
        });
        roleCacheVersion++;
        // Repaint the open chat header / user panel at once: a badge must
        // never keep saying ADMIN after the owner demoted that account.
        if (selectedUser && changed.has(selectedUser.uid)) {
          applyRoleBadge(chatRoleBadge, changed.get(selectedUser.uid));
        }
        if (userPanelTarget && changed.has(userPanelTarget.uid)) {
          applyRoleBadge(upRoleBadge, changed.get(userPanelTarget.uid));
        }
        // Re-render visible badge surfaces with fresh data.
        renderUsers();
        if (typeof refreshPresenceListeners === "function") refreshPresenceListeners();
        // Admin nav reflects MY current role instantly (demotion hides it).
        if (currentUser) {
          isAdmin = isConfiguredAdmin(currentUser.uid);
          adminNavBtn?.classList.toggle("hidden", !isAdmin);
        }
      },
      (error) => console.warn("Role watch unavailable:", error?.message || error)
    );
  } catch (_) { /* non-fatal */ }
}

// Presence/unread changes arrive in bursts; coalesce them into one paint.
let userListRenderQueued = false;
let lastUserListSignature = "";
function scheduleUserListRender() {
  if (userListRenderQueued) return;
  userListRenderQueued = true;
  requestAnimationFrame(() => {
    userListRenderQueued = false;
    renderUsers();
  });
}

async function renderUsers() {

  const renderVersion = ++userListRenderVersion;

  updateOnlineCounter();


  const term =
    searchUsers.value
      .trim()
      .toLowerCase();


  // USERNAME-ONLY search & display — emails are never matched or shown.
  const matchingUsers =
    usersCache.filter(
      (user) => {
        const username = String(user.username || "").replace(/^@+/, "").toLowerCase();
        const termBare = term.replace(/^@+/, "");
        return username.includes(termBare);
      }
    );

  const filtered = matchingUsers.filter((user) => friendIds.has(user.uid));

  if (renderVersion !== userListRenderVersion) return;

  // Rebuilding identical rows re-created every avatar and made the sidebar
  // (and with it the whole page) flicker on presence/unread churn.
  const signature = filtered
    .map((user) => `${user.uid}|${user.name || ""}|${user.username || ""}|${presenceCache.get(user.uid) === true ? 1 : 0}|${user.unreadCount || 0}`)
    .join(",") + `#${term}#${selectedUser ? selectedUser.uid : ""}#${activeGroupId || ""}`;
  if (signature === lastUserListSignature) {
    if (typeof renderSidebarGroups === "function") renderSidebarGroups();
    return;
  }
  lastUserListSignature = signature;


  if (!filtered.length) {

    userList.innerHTML =
      `
      <div class="empty empty-friends">
        <strong>No friends yet</strong>
        <p>Connect with someone to start chatting.</p>
        <button type="button" class="empty-action-btn" id="emptyAddFriendBtn">+ Add friend</button>
      </div>
      `;
    document.getElementById("emptyAddFriendBtn")?.addEventListener("click", () => {
      toggleAddFriend(true);
    });
    if (typeof renderSidebarGroups === "function") renderSidebarGroups();
    return;

  }


  userList.innerHTML = "";


  filtered.forEach(
    (user) => {


      const item =
        document.createElement("div");


      item.className = "user";


      /*
       Highlight selected user
      */

      if (
        selectedUser &&
        selectedUser.uid === user.uid
      ) {

        item.classList.add("active");

      }


      const uname = String(user.username || "").replace(/^@+/, "").trim();
      // Display name on top, @username underneath.
      const label = String(user.name || "").trim() || (uname ? `@${uname}` : "User");
      const sub = uname ? `@${uname}` : "";

      const initial =
        firstLetter(uname || label);


      item.innerHTML =
        `

        <div class="avatar" data-photo-uid="${escapeHTML(user.uid)}">
          ${escapeHTML(initial)}
        </div>

        <div class="user-info">

          <strong>
            ${escapeHTML(label)}
          </strong>

          <small class="user-username-line">${sub ? `<span class="user-sub">${escapeHTML(sub)}</span> <span class="role-slot" data-role-uid="${escapeHTML(user.uid)}"></span>` : `<span class="role-slot" data-role-uid="${escapeHTML(user.uid)}"></span>`}</small>

          <small>
            ${presenceCache.get(user.uid) === true
              ? (presenceDetails.get(user.uid)?.idle === true ? "Idle" : "Online")
              : lastSeenText(presenceDetails.get(user.uid)?.lastSeen)}
          </small>

        </div>

        ${
          presenceCache.get(user.uid) === true
            ? `<span class="online-dot${presenceDetails.get(user.uid)?.idle === true ? " idle" : ""}"></span>`
            : ""
        }

        ${(user.unreadCount || 0) > 0
          ? `<span class="unread-badge">${Math.min(user.unreadCount, 99)}</span>`
          : ""}

        `;


      item.addEventListener(
        "click",
        () => {

          selectUser(user);

        }
      );


      userList.appendChild(item);

    }
  );

  hydrateRoleBadges(userList);
  hydrateAvatars(userList);
  if (typeof renderSidebarGroups === "function") renderSidebarGroups();
  // Photo hydration for sidebar avatars (lazy, cached — one mirror read per uid).
  usersCache.forEach((user) => {
    if (photoCache.has(user.uid)) return;
    void lookupPhoto(user.uid).then((url) => {
      if (!url) return;
      const node = userList.querySelector(`.avatar[data-photo-uid="${CSS.escape(user.uid)}"]`);
      if (node) hydrateAvatars(userList);
    });
  });

}


/* =========================================================
   SEARCH
   ========================================================= */

searchUsers?.addEventListener(
  "input",
  debounceRenderUserList
);

emojiBtn?.addEventListener("click", () => {
  emojiPicker?.classList.toggle("hidden");
});

emojiPicker?.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || !messageInput) return;
  messageInput.value += button.textContent;
  messageInput.focus();
  emojiPicker.classList.add("hidden");
});

const sendBtnEl = document.querySelector(".message-form .send-btn");

function syncSendState() {
  if (!sendBtnEl || !messageInput) return;
  sendBtnEl.disabled = !String(messageInput.value || "").trim();
}

function autosizeComposer() {
  if (!messageInput) return;
  messageInput.style.height = "auto";
  const line = parseFloat(getComputedStyle(messageInput).lineHeight) || 21;
  messageInput.style.height = Math.min(messageInput.scrollHeight, line * 5 + 22) + "px";
  messageInput.style.overflowY = messageInput.scrollHeight > line * 5 + 22 ? "auto" : "hidden";
}

/* One typing write per 2.5 s per conversation is enough: peers only need a
   fresh `at` (they ignore rows older than TYPING_TTL_MS), and writing on
   every keystroke fired a realtime event per key. The first keystroke of a
   new conversation always writes. */
let dmTypingAt = 0;
let dmTypingChatId = "";
function markDmTyping() {
  const chatKey = selectedUser?.uid || "";
  const now = Date.now();
  if (chatKey === dmTypingChatId && now - dmTypingAt < 2500) return;
  dmTypingChatId = chatKey;
  dmTypingAt = now;
  setTyping(true);
}

messageInput?.addEventListener("input", () => {
  autosizeComposer();
  syncSendState();
  if (!activeGroupId) markDmTyping();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => { dmTypingAt = 0; setTyping(false); }, 1500);
});

messageInput?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey) return;
  // Don't hijack Enter while an IME composition (e.g. Urdu/Hindi/Chinese) is open.
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (event.repeat) return;
  if (String(messageInput.value || "").trim()) messageForm?.requestSubmit();
});

autosizeComposer();
syncSendState();


// Scroll-to-latest button (premium UX): appears when user scrolls up in a conversation
(function initScrollToLatest(){
  if (!messagesEl || !isChatPage) return;
  const btn = document.createElement('button');
  btn.id = 'scrollToLatestBtn';
  btn.type = 'button';
  btn.className = 'scroll-to-latest hidden';
  btn.setAttribute('aria-label','Jump to latest messages');
  btn.title = 'Jump to latest';
  btn.textContent = '↓ Latest';
  (messagesEl.parentElement || document.body).appendChild(btn);
  const atBottom = () => (messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight) < 140;
  const sync = () => btn.classList.toggle('hidden', atBottom() || !messagesEl.childElementCount);
  messagesEl.addEventListener('scroll', sync, { passive: true });
  btn.addEventListener('click', () => { messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' }); });
  const mo = new MutationObserver(sync);
  mo.observe(messagesEl, { childList: true });
})();


// ===== Enhanced message interaction helpers (restored) =====
let pendingEdit = null; // { id, original }
let msgSelectMode = false;
const selectedMsgIds = new Set();
const localHiddenKey = () => currentUser ? "chatbox:hiddenMsgs:" + currentUser.uid : "chatbox:hiddenMsgs:anon";
const localSavedKey = () => currentUser ? "chatbox:savedMsgs:" + currentUser.uid : "chatbox:savedMsgs:anon";
function loadLocalSet(keyFn){ try { return new Set(JSON.parse(localStorage.getItem(keyFn())||"[]")); } catch { return new Set(); } }
function saveLocalSet(keyFn,set){ try { localStorage.setItem(keyFn(), JSON.stringify([...set])); } catch {} }
function closeAllMsgOverlays(){
  try { closeReactionPicker(); } catch {}
  try { closeMessageMenu(); } catch {}
  document.querySelectorAll('.msg-toolbar .more-menu,.msg-toolbar.mobile-sheet-open').forEach(el=>el.remove());
  document.querySelectorAll('.message.toolbar-open').forEach(el=>el.classList.remove('toolbar-open'));
}
function findMsgEl(id){ return messagesEl?.querySelector(`[data-message-id="${CSS.escape(String(id))}"]`) || null; }
function firstUrl(text){ const m=String(text||'').match(/https?:\/\/[^\s)]+/i); return m?m[0]:''; }
function ensureSelectBar(){
  let bar=document.getElementById('msgSelectBar');
  if(bar) return bar;
  bar=document.createElement('div'); bar.id='msgSelectBar'; bar.className='msg-select-bar hidden';
  bar.innerHTML='<span id="msgSelectCount">0 selected</span><div class="msg-select-actions"><button type="button" class="cb-btn" id="msgSelectCancel" class="cb-btn msg-select-btn">Cancel</button><button type="button" class="cb-btn" id="msgSelectCopy" class="cb-btn msg-select-btn">Copy</button><button type="button" class="cb-btn" id="msgSelectDelete" class="cb-btn msg-select-btn danger">Delete mine</button></div>';
  document.body.appendChild(bar);
  bar.querySelector('#msgSelectCancel')?.addEventListener('click', ()=>setSelectMode(false));
  bar.querySelector('#msgSelectCopy')?.addEventListener('click', async ()=>{
    const texts=[...selectedMsgIds].map(id=>findMsgEl(id)?.dataset?.messageText||'').filter(Boolean);
    if(!texts.length) return showAppToast('No text selected.','info');
    try{ await navigator.clipboard.writeText(texts.join('\n\n')); showAppToast('Copied selected messages.','success'); }catch{ showAppToast('Copy failed.','error'); }
  });
  bar.querySelector('#msgSelectDelete')?.addEventListener('click', async ()=>{
    if(!currentUser||!selectedUser) return;
    if(!window.confirm('Delete selected messages you sent?')) return;
    const chatId=conversationId(currentUser.uid, selectedUser.uid);
    for(const id of [...selectedMsgIds]){
      const el=findMsgEl(id); if(!el || el.dataset.senderId!==currentUser.uid) continue;
      try{ await deleteDoc(doc(db,'chats',chatId,'messages',id)); }catch{}
    }
    setSelectMode(false); showAppToast('Selected messages processed.','success');
  });
  return bar;
}
function setSelectMode(on){
  msgSelectMode=!!on; selectedMsgIds.clear();
  document.body.classList.toggle('msg-select-mode', msgSelectMode);
  ensureSelectBar().classList.toggle('hidden', !msgSelectMode);
  const c=document.getElementById('msgSelectCount'); if(c) c.textContent='0 selected';
  document.querySelectorAll('.msg-select-box input').forEach(i=>{i.checked=false;});
}
function updateSelectBar(){ const c=document.getElementById('msgSelectCount'); if(c) c.textContent=`${selectedMsgIds.size} selected`; }
function openEmojiPicker(onPick, title='Pick emoji'){
  closeAllMsgOverlays();
  const emojis=['👍','❤️','😂','😮','😢','🙏','🔥','🎉','👏','😍','🤔','😡','💯','✅','👀','💔','🤝','😎','🥳','🙌','✨','😅','😭','😘','🤷','😴','💀','🫡','🤗','😬','🫶','⭐','💪','🙈','🎯'];
  const overlay=document.createElement('div'); overlay.className='cb-modal-overlay';
  overlay.innerHTML=`<div class="cb-modal" role="dialog" aria-modal="true" aria-label="${escapeHTML(title)}"><h3>${escapeHTML(title)}</h3><input class="cb-input" id="emojiSearch" placeholder="Search (heart, laugh, fire, sad...)" aria-label="Search emojis"><div class="cb-emoji-grid" id="emojiGrid"></div><div class="row"><button type="button" class="btn" id="emojiClose">Close</button></div></div>`;
  document.body.appendChild(overlay);
  const grid=overlay.querySelector('#emojiGrid');
  const render=(q='')=>{
    const qq=String(q||'').toLowerCase().trim();
    const map={heart:'❤️💔',love:'❤️😍😘🫶',laugh:'😂😅',fire:'🔥',sad:'😢😭',angry:'😡',wow:'😮👀',ok:'👍✅👏💯',pray:'🙏🙌',party:'🎉🥳',cool:'😎💪'};
    const list=emojis.filter(e=>!qq || Object.entries(map).some(([k,v])=>k.includes(qq)&&v.includes(e)) || e.includes(q));
    grid.innerHTML=list.map(e=>`<button type="button" data-e="${e}" aria-label="Emoji ${e}">${e}</button>`).join('');
    grid.querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{ try{onPick(b.dataset.e);}finally{overlay.remove();}}));
  };
  render();
  overlay.querySelector('#emojiSearch')?.addEventListener('input', e=>render(e.target.value));
  overlay.querySelector('#emojiClose')?.addEventListener('click', ()=>overlay.remove());
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ overlay.remove(); document.removeEventListener('keydown',esc);} });
}
function openForwardPicker(messageText){
  closeAllMsgOverlays();
  const friends=(usersCache||[]).filter(u=>u.uid && u.uid!==currentUser?.uid);
  const overlay=document.createElement('div'); overlay.className='cb-modal-overlay';
  overlay.innerHTML=`<div class="cb-modal" role="dialog" aria-modal="true" aria-label="Forward message"><h3>Forward to</h3><input class="cb-input" id="fwdSearch" placeholder="Search contacts" aria-label="Search contacts"><div class="cb-list" id="fwdList"></div><div class="row"><button type="button" class="btn" id="fwdClose">Cancel</button></div></div>`;
  document.body.appendChild(overlay);
  const list=overlay.querySelector('#fwdList');
  const draw=(q='')=>{ const qq=q.toLowerCase(); const f=friends.filter(u=>!qq||String(u.name||u.username||'').toLowerCase().includes(qq)); list.innerHTML=f.slice(0,80).map(u=>`<button type="button" data-uid="${escapeHTML(u.uid)}">${escapeHTML(u.name||u.username||'User')} <small class="fwd-username">${u.username?'@'+escapeHTML(u.username):''}</small></button>`).join('')||'<p class="fwd-empty">No contacts found.</p>'; list.querySelectorAll('[data-uid]').forEach(btn=>btn.addEventListener('click', async ()=>{ const target=friends.find(x=>x.uid===btn.dataset.uid); if(!target||!currentUser) return; try{ await addDoc(collection(db,'chats',conversationId(currentUser.uid,target.uid),'messages'),{ senderId: currentUser.uid, receiverId: target.uid, type:'text', text: sanitizeMessage('[Forwarded] ' + String(messageText||'')), status:'sent', createdAt: serverTimestamp() }); showAppToast('Message forwarded.','success'); overlay.remove(); }catch(err){ showAppToast('Forward failed: '+(err?.message||err),'error'); } })); };
  draw(); overlay.querySelector('#fwdSearch')?.addEventListener('input',e=>draw(e.target.value));
  overlay.querySelector('#fwdClose')?.addEventListener('click', ()=>overlay.remove());
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
}
function startEditMessage(messageId, text){
  pendingEdit={ id: String(messageId||''), original: String(text||'') };
  pendingReply=null;
  renderComposerChip({ kind:'edit', text: pendingEdit.original });
  if(messageInput){ messageInput.value=pendingEdit.original; messageInput.focus(); messageInput.setSelectionRange(messageInput.value.length,messageInput.value.length); }
}
function renderComposerChip(chip){
  let bar=document.getElementById('replyBar');
  if(!chip){ pendingReply=null; pendingEdit=null; bar?.remove(); return; }
  if(!bar){ bar=document.createElement('div'); bar.id='replyBar'; messageForm?.parentElement?.insertBefore(bar,messageForm); }
  bar.className='composer-chip';
  const label = chip.kind==='edit' ? '✏️ Editing message' : ('↩ Replying to ' + (chip.title||'message'));
  bar.innerHTML = `<div class="composer-chip-body"><strong>${escapeHTML(label)}</strong><div class="composer-chip-text">${escapeHTML(String(chip.text||'').slice(0,140))}</div></div><button type="button" id="replyCancelBtn" aria-label="Cancel">×</button>`;
  document.getElementById('replyCancelBtn')?.addEventListener('click', ()=>renderComposerChip(null));
}
// Long-press touch -> bottom sheet toolbar
let msgLongPressTimer=null;
messagesEl?.addEventListener('pointerdown', (e)=>{
  if (e.pointerType==='mouse') return;
  const msg=e.target.closest('.message'); if(!msg||e.target.closest('button,a,input,label')) return;
  clearTimeout(msgLongPressTimer);
  msgLongPressTimer=setTimeout(()=>{ document.querySelectorAll('.msg-toolbar').forEach(t=>t.classList.remove('mobile-sheet-open')); msg.querySelector('.msg-toolbar')?.classList.add('mobile-sheet-open'); }, 500);
}, {passive:true});
['pointerup','pointercancel','pointermove','scroll'].forEach(ev=>messagesEl?.addEventListener(ev, ()=>clearTimeout(msgLongPressTimer), {passive:true}));
// Right-click context menu -> open more menu
messagesEl?.addEventListener('contextmenu', (e)=>{
  const msg=e.target.closest('.message'); if(!msg) return;
  e.preventDefault();
  const btn=msg.querySelector('[data-message-action="more-menu"]'); if(btn) btn.click();
});
// Keyboard shortcuts when a message/toolbar is focused
document.addEventListener('keydown', (e)=>{
  if (e.target && ['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName) && e.key!=='Escape') return;
  const focused=document.activeElement?.closest?.('.message') || document.querySelector('.message.toolbar-open');
  if(!focused || !selectedUser || !currentUser) return;
  const mid=focused.dataset.messageId, text=focused.dataset.messageText||'', isOwn=focused.dataset.senderId===currentUser.uid;
  const k=e.key.toLowerCase();
  if(k==='r'){ e.preventDefault(); startReply(mid,text); messageInput?.focus(); }
  else if(k==='e' && !e.metaKey && !e.ctrlKey){ e.preventDefault(); openEmojiPicker((em)=>{ const r=JSON.parse(focused.dataset.reactions||'{}'); r[currentUser.uid]=em; updateDoc(doc(db,'chats',conversationId(currentUser.uid,selectedUser.uid),'messages',mid),{reactions:r}).catch(()=>{}); }); }
  else if(k==='c' && !e.metaKey && !e.ctrlKey){ e.preventDefault(); navigator.clipboard?.writeText(text).then(()=>showAppToast('Copied','success')).catch(()=>{}); }
  else if(k==='f' && !e.metaKey && !e.ctrlKey){ e.preventDefault(); openForwardPicker(text); }
  else if((k==='delete' || k==='backspace') && isOwn && !e.metaKey && !e.ctrlKey){ e.preventDefault(); focused.querySelector('[data-message-action="delete"]')?.click() || (async()=>{ if(window.confirm('Delete this message?')) try{await deleteDoc(doc(db,'chats',conversationId(currentUser.uid,selectedUser.uid),'messages',mid));}catch{}})(); }
});
// Global close (Escape/click outside/scroll) - keep single
document.addEventListener('keydown', (event)=>{ if(event.key==='Escape'){ try{ renderComposerChip(null); }catch{} closeAllMsgOverlays(); } }, true);
document.addEventListener('click', (event)=>{ if(!event.target.closest('.msg-toolbar,.cb-modal-overlay,.reaction-quickbar,.message-more-menu')) closeAllMsgOverlays(); }, true);
messagesEl?.addEventListener('scroll', ()=>closeAllMsgOverlays(), {passive:true});

messagesEl?.addEventListener("click", async (event) => {
  // select mode checkbox
  const sel = event.target.closest('[data-select-msg]');
  if (sel) {
    const id = sel.dataset.selectMsg;
    if (sel.checked) selectedMsgIds.add(id); else selectedMsgIds.delete(id);
    updateSelectBar();
    return;
  }
  if (msgSelectMode) {
    const m = event.target.closest('[data-message-id]');
    if (m) {
      const id = m.dataset.messageId; const box = m.querySelector('[data-select-msg]');
      if (selectedMsgIds.has(id)) { selectedMsgIds.delete(id); if(box) box.checked=false; } else { selectedMsgIds.add(id); if(box) box.checked=true; }
      updateSelectBar();
    }
    return;
  }

  const action = event.target.closest("[data-message-action]");
  if (!action) { /* close overflow menus if clicking elsewhere in messages */ return; }
  const message = action.closest("[data-message-id]");
  if (!message || !currentUser || !selectedUser) return;
  const act = action.dataset.messageAction;
  const mid = message.dataset.messageId;
  const text = String(message.dataset.messageText || "");
  const isOwn = message.dataset.senderId === currentUser.uid;
  const chatId = conversationId(currentUser.uid, selectedUser.uid);
  const messageRef = doc(db, "chats", chatId, "messages", mid);

  async function setReaction(emoji) {
    const reactions = JSON.parse(message.dataset.reactions || "{}");
    if (!emoji || reactions[currentUser.uid] === emoji) delete reactions[currentUser.uid];
    else reactions[currentUser.uid] = emoji;
    await updateDoc(messageRef, { reactions });
  }

  try {
    if (act === "react-set") { closeAllMsgOverlays(); await setReaction(action.dataset.emoji); return; }
    if (act === "react-toggle") {
      const reactions = JSON.parse(message.dataset.reactions || "{}");
      if (reactions[currentUser.uid]) await setReaction(reactions[currentUser.uid]); // toggle off
      else openEmojiPicker((e)=>setReaction(e), 'React');
      return;
    }
    if (act === "emoji-picker") { openEmojiPicker((e)=>setReaction(e), 'More reactions'); return; }
    if (act === "reply") { closeAllMsgOverlays(); startReply(mid, text); messageInput?.focus(); return; }
    if (act === "edit") {
      closeAllMsgOverlays();
      if (!isOwn) return showAppToast('You can only edit your own messages.', 'info');
      startEditMessage(mid, text);
      return;
    }
    if (act === "copy") { closeAllMsgOverlays(); try { await navigator.clipboard.writeText(text); showAppToast('Copied', 'success'); } catch { showAppToast('Copy failed', 'error'); } return; }
    if (act === "pin") {
      closeAllMsgOverlays();
      const pinned = message.dataset.pinned === "1";
      await updateDoc(messageRef, { pinned: !pinned, pinnedBy: currentUser.uid });
      showAppToast(pinned ? "Message unpinned." : "Message pinned.", "success");
      return;
    }
    if (act === "delete") {
      closeAllMsgOverlays();
      if (!isOwn) {
        const hidden = loadLocalSet(localHiddenKey); hidden.add(mid); saveLocalSet(localHiddenKey, hidden);
        message.classList.add('message-local-hidden');
        showAppToast('Removed from your view.', 'success');
        return;
      }
      // 5s undo: hide locally, delay actual delete
      const original = message.innerHTML;
      message.classList.add('message-local-hidden');
      message.querySelector('p') && (message.querySelector('p').innerHTML = '<em>You deleted this message</em>');
      let undone = false;
      showAppToast('Message deleted. Undo within 5 seconds (tap this toast is not available; use prompt).', 'info');
      // simple undo via confirm window is awkward; implement a timed undo button toast alternative
      const undoWrap = document.createElement('div');
      undoWrap.style.cssText='position:fixed;right:20px;bottom:70px;z-index:5001;background:#111827;color:#fff;padding:10px 12px;border-radius:12px;box-shadow:0 12px 30px rgba(0,0,0,.2);display:flex;gap:10px;align-items:center';
      undoWrap.innerHTML='<span>Message deleted</span><button type="button" class="undo-toast-btn">Undo</button>';
      document.body.appendChild(undoWrap);
      undoWrap.querySelector('button').onclick=()=>{ undone=true; message.innerHTML=original; message.classList.remove('message-local-hidden'); undoWrap.remove(); };
      setTimeout(async ()=>{ undoWrap.remove(); if(undone) return; try{ await deleteDoc(messageRef); }catch(e){ message.innerHTML=original; message.classList.remove('message-local-hidden'); showAppToast('Delete failed: '+(e?.message||e),'error'); } }, 5000);
      return;
    }
    if (act === "more" || act === "more-menu") {
      closeReactionPicker();
      document.querySelectorAll('.msg-toolbar .more-menu').forEach(n=>n.remove());
      const toolbar = action.closest('.msg-toolbar') || action.closest('.message');
      const hasUrl = message.dataset.hasUrl === "1";
      const status = message.dataset.status || 'sent';
      const canUnsend = isOwn && status !== 'seen';
      const pinned = message.dataset.pinned === "1";
      const menu = document.createElement('div'); menu.className='more-menu'; menu.setAttribute('role','menu');
      const items = [
        {a:'reply', l:'Reply'},
        ...(isOwn ? [{a:'edit', l:'Edit'}] : []),
        {a:'copy', l:'Copy text'},
        {a:'copy-link', l:'Copy link', d:!hasUrl},
        {a:'forward', l:'Forward'},
        {a:'pin', l: pinned ? 'Unpin' : 'Pin'},
        {a:'translate', l:'Translate'},
        ...(isOwn ? [{a:'unsend', l:'Unsend', d:!canUnsend}] : []),
        ...(isOwn ? [{a:'delete', l:'Delete', danger:true}] : []),
        ...(!isOwn ? [{a:'remove-local', l:'Remove (from your view)'}] : []),
        {a:'select-mode', l:'Select more'},
        ...(!isOwn ? [{a:'report', l:'Report'}] : []),
        ...(!isOwn ? [{a:'block', l:'Block', danger:true}] : []),
        {a:'save', l:'Save'},
        {a:'mark-unread', l:'Mark as unread'},
      ];
      menu.innerHTML = items.map(it=>`<button type="button" role="menuitem" data-message-action="${it.a}" ${it.d?'disabled':''} class="${it.danger?'danger':''}">${it.l}</button>`).join('');
      toolbar.appendChild(menu);
      return;
    }

    // overflow menu actions
    if (act === 'copy-link') { closeAllMsgOverlays(); const u=firstUrl(text); if(!u) return showAppToast('No link found.','info'); try{ await navigator.clipboard.writeText(u); showAppToast('Link copied','success'); }catch{ showAppToast('Copy failed','error'); } return; }
    if (act === 'forward') { closeAllMsgOverlays(); openForwardPicker(text); return; }
    if (act === 'translate') {
      closeAllMsgOverlays();
      // No configured translation backend/API key in this app.
      showAppToast('Translate is not configured yet (needs a translation API/service).', 'info');
      return;
    }
    if (act === 'unsend') {
      closeAllMsgOverlays();
      if (!isOwn) return;
      if (message.dataset.status === 'seen') return showAppToast('Cannot unsend: message already seen.', 'info');
      if (!window.confirm('Unsend this message for everyone?')) return;
      await deleteDoc(messageRef);
      showAppToast('Message unsent.', 'success');
      return;
    }
    if (act === 'remove-local') {
      closeAllMsgOverlays();
      const set = loadLocalSet(localHiddenKey); set.add(mid); saveLocalSet(localHiddenKey,set);
      message.classList.add('message-local-hidden'); message.querySelector('p') && (message.querySelector('p').innerHTML='<em>Removed from your view</em>');
      showAppToast('Removed from your view.', 'success');
      return;
    }
    if (act === 'save') {
      closeAllMsgOverlays();
      const list = JSON.parse(localStorage.getItem(localSavedKey())||'[]');
      list.unshift({ id: mid, text, chatWith: selectedUser?.uid||'', savedAt: Date.now() });
      localStorage.setItem(localSavedKey(), JSON.stringify(list.slice(0,200)));
      showAppToast('Saved to your local collection.', 'success');
      return;
    }
    if (act === 'mark-unread') {
      closeAllMsgOverlays();
      if (!selectedUser || !currentUser) return;
      try {
        {
          const uref = doc(db,'users',currentUser.uid,'unread',selectedUser.uid);
          const us = await getDoc(uref).catch(()=>null);
          const n = (us?.exists() ? (Number(us.data()?.count)||0) : 0) + 1;
          await setDoc(uref, { count: n, updatedAt: serverTimestamp() }, { merge: true });
        }
      } catch {}
      showAppToast('Conversation marked as unread.', 'success');
      closeMobileChat && closeMobileChat();
      return;
    }
    if (act === 'select-mode') { closeAllMsgOverlays(); setSelectMode(true); return; }
    if (act === 'report') { closeAllMsgOverlays(); if (selectedUser) openReportModal(selectedUser); return; }
    if (act === 'block') {
      closeAllMsgOverlays();
      if (!selectedUser || !currentUser) return;
      if (!window.confirm('Block this user? They will not be able to message you normally.')) return;
      await setDoc(doc(db,'settings',currentUser.uid,'contacts',selectedUser.uid), { blocked:true }, { merge:true }).catch(()=>{});
      showAppToast('User blocked.', 'success');
      return;
    }

    if (act === "react") {
      const emoji = action.dataset.emoji;
      // No emoji means "open the quick bar", not "react with undefined".
      if (!emoji) { openReactionPicker(action, mid); return; }
      await setReaction(emoji);
      closeReactionPicker();
      return;
    }
  } catch (error) {
    console.error(error);
    showAppToast('Action failed: ' + (error?.message || error), 'error');
  }
});

/* ── Reaction picker (WhatsApp quick bar) ───────────────────
   Floating ❤ 😂 😮 😢 😠 👍 strip anchored to the bubble.
------------------------------------------------------------- */
const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "😠", "👍"];
let openPickerEl = null;

/* This used to be referenced by closeAllMsgOverlays() and by the picker's own
   outside-click listener, but never defined — every close threw and the bar
   could only be removed by re-rendering the thread. */
function closeReactionPicker(event) {
  if (event && event.target && openPickerEl && openPickerEl.contains(event.target)) return;
  openPickerEl?.remove();
  openPickerEl = null;
  document.removeEventListener("click", closeReactionPicker, true);
}

function openReactionPicker(anchorBtn, messageId) {
  closeReactionPicker();
  const bubble = messagesEl?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)
    || anchorBtn.closest("[data-message-id]")
    || anchorBtn;
  const picker = document.createElement("div");
  picker.className = "reaction-quickbar";
  picker.setAttribute("role", "menu");
  picker.innerHTML = QUICK_REACTIONS.map((e) =>
    `<button type="button" data-message-action="react" data-emoji="${e}" title="React ${e}" aria-label="React with ${e}">${e}</button>`
  ).join("") + `<button type="button" class="quickbar-more" data-message-action="emoji-picker" title="More reactions" aria-label="More reactions">＋</button>`;
  bubble.appendChild(picker);
  /* The bar is a child of the bubble, so its offsets must be resolved against
     the bubble — the old code used the message list's rect, which pushed the
     bar hundreds of pixels away (usually off-screen). */
  const hostRect = messagesEl.getBoundingClientRect();
  const bubbleRect = bubble.getBoundingClientRect();
  /* Measured, not assumed: a fixed -46px left the bar's lower edge overlapping
     the bubble once the emoji buttons styled themselves taller. */
  const pickerHeight = picker.offsetHeight || 46;
  const roomAbove = bubbleRect.top - hostRect.top > pickerHeight + 10;
  picker.style.top = roomAbove ? `${-(pickerHeight + 6)}px` : `${bubble.offsetHeight + 6}px`;
  const isSent = bubble.classList.contains("sent");
  picker.style.left = isSent ? "auto" : "-8px";
  picker.style.right = isSent ? "-8px" : "auto";
  openPickerEl = picker;
  setTimeout(() => document.addEventListener("click", closeReactionPicker, true), 0);
}

let openMsgMenuEl = null;
function closeMessageMenu() {
  openMsgMenuEl?.remove();
  openMsgMenuEl = null;
  document.removeEventListener("click", closeMessageMenu, true);
}
function openMessageMenu(anchorBtn, message) {
  closeReactionPicker();
  closeMessageMenu();
  const canDelete = anchorBtn.dataset.canDelete === "1";
  const pinned = anchorBtn.dataset.pinned === "1" || message?.dataset?.pinned === "1";
  const menu = document.createElement("div");
  menu.className = "message-more-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML =
    `<button type="button" data-message-action="pin">${pinned ? "Unpin message" : "Pin message"}</button>` +
    (canDelete ? `<button type="button" data-message-action="delete" class="danger">Delete message</button>` : "");
  (message || messagesEl)?.appendChild(menu);
  const rect = (message || anchorBtn).getBoundingClientRect();
  const host = messagesEl.getBoundingClientRect();
  menu.style.top = `${Math.max(4, rect.top - host.top + 28)}px`;
  const isSent = message?.classList.contains("sent");
  menu.style.left = isSent ? `${Math.max(4, rect.right - host.left - 170)}px` : `${Math.min(host.width - 174, Math.max(4, rect.left - host.left))}px`;
  openMsgMenuEl = menu;
  setTimeout(() => document.addEventListener("click", closeMessageMenu, true), 0);
}


/* ── Reply-to state ───────────────────────────────────────── */
let pendingReply = null; // { id, text, name }

function startReply(messageId, text) {
  if (!selectedUser) return;
  pendingEdit = null;
  pendingReply = { id: messageId || "", text: String(text || ""), name: resolveUserDisplayName(selectedUser) };
  renderComposerChip({ kind:'reply', title: pendingReply.name, text: pendingReply.text });
}
function renderReplyBar(reply) {
  if (!reply) return renderComposerChip(null);
  renderComposerChip({ kind:'reply', title: reply.name, text: reply.text });
}

// File and voice messages are intentionally disabled in the no-Storage build.
// Text chat, reactions, typing, presence, notifications and admin features remain available.
