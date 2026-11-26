# src/app — app core, assembled into one module

These files are **concatenated in `_manifest.json` order** by `build.mjs` into
`core.generated.js`, which esbuild bundles to `dist/core.min.js`.

They are *not* ES modules on purpose: the core has ~50 pieces of live state and
130 functions that reference each other, so splitting them behind import/export
would change evaluation order, hoisting and TDZ behaviour. One shared scope,
several files — grouped by responsibility:

| file | responsibility |
|---|---|
| `00-imports.js` | every import (must stay first) |
| `10-dom.js` | cached DOM element constants |
| `20-state.js` | app state (user, caches, listeners, limits) |
| `30-sound.js` | message sounds |
| `35-shell.js` | toasts, announcements, warnings, add-friend flow |
| `40-roles.js` | roles, avatars, friend requests, search results |
| `45-presence.js` | presence note |
| `50-auth.js` | auth mode, onboarding, email verification |
| `55-login.js` | login, Google sign-in, session guard |
| `60-accounts.js` | migration, logout, friendships, directory |
| `65-people.js` | user list, search, composer, emoji |
| `66-conversation-search.js` | in-conversation search |
| `67-password.js` | "create password" for Google accounts |
| `70-profile.js` | reports, public profile, user panel, own profile page |
| `80-chat.js` | select user, messages, send |
| `90-helpers.js` | small shared helpers |
| `99-registry.js` | service registry (must stay last) |

`_legacy-copy1.js.orig` is the pre-split single file, kept for reference only —
edits there have no effect.
