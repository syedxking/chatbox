/* =========================================================
   REALTIME PRESENCE → src/social/presence.js
   Online state now requires a fresh heartbeat, stale records are swept
   every 30s, and the list re-render is coalesced (see scheduleUserListRender).
   ========================================================= */
