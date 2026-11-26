FIXED FILES — upload/redeploy these

1) database.rules.json  → project root, then:
   firebase deploy --only database

2) admin.js  → same folder as admin.html on Vercel host

3) vercel.json  → project root on Vercel (redeploy)

Also still required:
   firebase deploy --only firestore:rules

Firebase Console:
  Authentication → Authorized domains → add chatbox33.vercel.app
  Sign-in method → Google + Email/Password ON

Then hard refresh: Ctrl+Shift+R
