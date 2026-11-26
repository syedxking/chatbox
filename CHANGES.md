# ChatBox fixes (free plan / Spark)

## Fixed
1. **Firestore rules** — message create syntax error (`);`) fixed; username `get` allowed for signed-in users during signup.
2. **No Cloud Functions required** — username check, admin list/suspend/block/delete use Firestore (+ RTDB presence).
3. **Google sign-in** — popup + redirect fallback; full profile create; clearer errors.
4. **Create account email** — verification email with continue URL back to the site.
5. **Speed** — no Functions SDK on client; deferred Chatbase; slower admin polling.
6. **PWA** — manifest + service worker shell cache.
7. **Toasts** instead of browser alerts.

## Deploy
```bash
firebase deploy --only firestore:rules,database
```
Upload all web files to your host. Hard refresh (Ctrl+Shift+R).

## Firebase Console (required)
- Authentication → Sign-in method → enable **Email/Password** and **Google**
- Authentication → Settings → **Authorized domains** → add your Vercel/host domain

## Verification email (latest)
- Registration no longer pretends the email was sent.
- `sendVerificationEmail` returns true/false and always shows the real Firebase error.
- If continue-URL domain is unauthorized, falls back to a plain verification email.
- Resend / login / signup all use the same robust path.
