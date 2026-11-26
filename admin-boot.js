/* The admin console runs on the one stack: a Clerk session plus the role in
 * Supabase (admin-supabase.js). The old Firebase console (admin.js) is gone. */
import("./admin-supabase.js?v=131").catch(function (error) {
  console.error("Admin console failed to load:", error);
  const loading = document.getElementById("loading");
  if (loading) {
    loading.innerHTML =
      '<p>Admin console could not load. <a href="chat.html">Back to chat</a></p>';
  }
});
