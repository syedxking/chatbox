# src/css — app stylesheet, assembled in order

`build.mjs` concatenates these in `_manifest.json` order into
`style.generated.css`, which esbuild minifies to `dist/chat.min.css` and which is
also the source for the inlined critical CSS in `chat.html`.

`10-profile-page.css` holds hand-written additions (profile-as-page, clickable
search rows); the numbered `NN-part.css` files are the original stylesheet split
at top-level rule boundaries. `_legacy-style.css.orig` is the pre-split file,
kept for reference only.
