/* =========================================================
   SERVICE REGISTRY — what the split-out modules may call back into.
   Registered once, at the end of this module, so every getter is live.
   ========================================================= */
provideServices({
  getCurrentUser: () => currentUser,
  getSelectedUser: () => selectedUser,
  getUsersCache: () => usersCache,
  getFriendIds: () => friendIds,
  renderUsers,
  scheduleUserListRender,
  updateOnlineCounter,
  updateMessagesNavBadge,
  playMessageSound,
  resolveUserDisplayName,
  conversationId
});
