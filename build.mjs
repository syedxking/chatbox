/**
 * ChatBox build — v20 performance pass.
 *
 * Produces the *shipped* assets while leaving every source file untouched:
 *
 *   dist/chat.min.css    <- style.css
 *   dist/admin.min.css   <- admin.css
 *   dist/core.min.js     <- copy1.js + js/{firebase,roles,utils}.js  (one request)
 *   dist/ui.min.js       <- js/{ux,mobile-shell}.js                (one request)
 *
 * and inlines a *critical CSS* block into each HTML <head>. The critical block
 * is extracted from style.css itself by selector, so it can never drift out of
 * sync with the real stylesheet.
 *
 * Why a build step at all: there is no git history in this directory, so the
 * readable sources must stay authoritative and editable. Hand-rolled regex
 * minification of a 161 KB, 4,400-line app is not a safe trade for a few KB.
 *
 * Run:  node build.mjs
 */
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, statSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const VERSION = "131";
const OUT = "dist";
const root = process.cwd();

const kb = (n) => (n / 1024).toFixed(1) + " KB";
const sizeOf = (p) => statSync(join(root, p)).size;

/* ─────────────────────────────────────────────────────────────
   1 · Critical CSS extraction
   Pull these rules verbatim out of style.css. Everything the
   app shell needs to paint a believable first frame: the fixed
   window, the app bar, the list, the conversation and the tab
   bar. Anything not listed here arrives with the async stylesheet.
   ───────────────────────────────────────────────────────────── */
const CRITICAL_SELECTORS = new Set([
  ":root",
  "html:root",
  "html:root body:not(.landing)",
  "html:root .app",
  "html:root .nav-rail",
  "html:root .nav-item",
  "html:root .nav-icon",
  "html:root .nav-label",
  "html:root .sidebar",
  "html:root .sidebar-header",
  "html:root .profile",
  "html:root .avatar",
  "html:root .search-wrap",
  "html:root .search-wrap input",
  "html:root .user-list",
  "html:root .user",
  "html:root .status-line",
  "html:root .status-dot",
  "html:root .chat-area",
  "html:root .messages",
  "html:root .date-separator",
  "html:root .messages .message",
  "html:root .messages .message.sent",
  "html:root .messages .message.received",
  "html:root .message-form",
  "html:root .message-form input",
  "html:root .tool-btn",
  "html:root .send-btn",
  "html:root .typing-indicator",
  "html:root .chat-header",
  "html:root .chat-icon-btn",
  "html:root .mobile-app-bar",
  "html:root .mab-btn",
  "html:root .mab-title strong",
  "html",
  "body",
  ".app",
  ".sidebar",
  ".sidebar-header",
  ".search-wrap",
  ".search-wrap input",
  ".user-list",
  ".user",
  ".avatar",
  ".chat-area",
  ".chat-panel",
  ".chat-header",
  ".chat-header-actions",
  ".chat-back-btn",
  ".chat-icon-btn",
  ".messages",
  ".message",
  ".message.sent",
  ".message.received",
  ".message-form",
  ".message-form input",
  ".message-form button",
  ".send-btn",
  ".tool-btn",
  ".typing-indicator",
  ".date-separator",
  ".status-line",
  ".status-line.online",
  ".status-line.offline",
  ".status-dot",
  ".mobile-app-bar",
  ".mab-title",
  ".mab-title strong",
  ".mab-status",
  ".mab-btn",
  ".mab-btn svg",
  ".nav-rail",
  ".nav-item",
  ".nav-label",
  ".nav-icon",
]);

/**
 * Strip C-style block comments without being fooled by comment-looking text
 * inside quoted strings. Done before rule splitting so no declaration can
 * ever carry a comment fragment into the generated critical block.
 */
function stripComments(css) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      out += ch;
      if (ch === "\\") { out += css[i + 1] ?? ""; i += 2; continue; }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; i++; continue; }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 2;
      // keep declarations on separate lines readable after the join
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Split a stylesheet into rules, recursing into @media so we keep context. */
function* rules(css, media = "") {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open === -1) return;
    const prelude = css.slice(i, open).trim();
    // walk to the matching close brace (no nested braces inside a rule body)
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    const body = css.slice(open + 1, j - 1);
    if (prelude.startsWith("@media")) {
      yield* rules(body, (media ? media + " and " : "") + prelude.slice(6).trim());
    } else if (!prelude.startsWith("@") && !prelude.startsWith("/*")) {
      yield { selector: prelude, body, media };
    }
    i = j;
  }
}

function extractCritical(stylesheet) {
  const out = [];
  for (const r of rules(stylesheet)) {
    // A rule qualifies only if *every* selector in it is critical-safe.
    const parts = r.selector.split(",").map((s) => s.trim());
    if (!parts.length || !parts.every((s) => CRITICAL_SELECTORS.has(s))) continue;
    const decls = stripComments(r.body)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" ");
    out.push(
      r.media
        ? `@media ${r.media}{${parts.join(",")}{${decls}}}`
        : `${parts.join(",")}{${decls}}`
    );
  }
  return out.join("\n");
}

/* ─────────────────────────────────────────────────────────────
   2 · Bundle / minify
   ───────────────────────────────────────────────────────────── */
mkdirSync(OUT, { recursive: true });

/* The app core is authored as ordered chunks in src/app/ and assembled here.
   Concatenation (not ESM imports) keeps one shared scope: 130 functions and
   ~50 pieces of live state are mutually referenced, so splitting them behind
   import/export would change evaluation order and hoisting. */
const APP_CHUNKS = JSON.parse(readFileSync(join(root, "src/app/_manifest.json"), "utf8"));
writeFileSync(
  join(root, "core.generated.js"),
  APP_CHUNKS.map((f) => readFileSync(join(root, "src/app", f), "utf8")).join("\n")
);

/* The chat/theme layer is authored only in src/css/12-chat-ui.css. It is
   appended here, the same way the core JS is assembled from src/app chunks,
   so there is exactly one copy of those rules and it stays last in the
   cascade. style.generated.css only carries an @import marker for editors;
   it is stripped before assembly. */
const CHAT_UI_CSS = "src/css/12-chat-ui.css";
/* Assembled from src/css the same way core.generated.js is assembled from
   src/app: style.generated.css is only an editor mirror and had already drifted
   from the parts (a rule added to src/css/11-polish.css never reached the
   bundle). */
const CSS_CHUNKS = JSON.parse(readFileSync(join(root, "src/css/_manifest.json"), "utf8"));
const STYLE_BASE = CSS_CHUNKS
  .filter((file) => file !== "12-chat-ui.css")
  .map((file) => readFileSync(join(root, "src/css", file), "utf8"))
  .join("\n");
const STYLE_COMBINED =
  `${STYLE_BASE.replace(/\s+$/, "")}\n\n/* ---- ${CHAT_UI_CSS} (assembled) ---- */\n` +
  readFileSync(join(root, CHAT_UI_CSS), "utf8");
mkdirSync(join(root, ".build"), { recursive: true });
writeFileSync(join(root, ".build/style.css"), STYLE_COMBINED);

const jsTargets = [
  { entry: "core.generated.js", out: `${OUT}/core.min.js` },
  { entry: "js/_ui-entry.js", out: `${OUT}/ui.min.js` },
];

/* One build, both entry points, with code splitting.
   js/firebase.js is imported by the core AND by ui-layer modules (presence,
   theme, engage). Building each entry separately inlined two copies of the
   Firebase SDK, so initializeFirestore() ran twice with different options and
   threw. Splitting emits one shared chunk that both entries import. */
await build({
  entryPoints: {
    "core.min": join(root, "core.generated.js"),
    "ui.min": join(root, "js/_ui-entry.js"),
  },
  outdir: join(root, OUT),
  bundle: true,
  splitting: true,
  format: "esm",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  charset: "utf8",
  external: ["https://*"],
});

const cssTargets = [
  { entry: ".build/style.css", out: `${OUT}/chat.min.css` },
  { entry: "admin.css", out: `${OUT}/admin.min.css` },
];
for (const t of cssTargets) {
  await build({
    entryPoints: [join(root, t.entry)],
    outfile: join(root, t.out),
    bundle: true,
    minify: true,
    charset: "utf8",
    // Leave url() asset references exactly as written. Bundling them as data
    // URIs would bloat the stylesheet by 3.5 KB per image and defeat their
    // own long-lived cache entry.
    external: ["*.svg", "*.png", "*.jpg", "*.woff2"],
  });
}

/* ─────────────────────────────────────────────────────────────
   3 · Inline critical CSS + swap asset tags in the HTML
   Marker-based, so re-running the build is idempotent.
   ───────────────────────────────────────────────────────────── */
const CRIT_OPEN = "<!--v20:critical-->";
const CRIT_CLOSE = "<!--/v20:critical-->";

// `critical: true` = inline critical CSS + load the full stylesheet async.
// Only chat.html earns that: its shell is what users wait for. index.html and
// admin.html have different designs (login card / admin tables) and their
// same-origin stylesheets arrive in one fast request — inlining chat-shell
// rules into them would paint the wrong thing, then repaint.
const PAGES = [
  { file: "chat.html", css: `${OUT}/chat.min.css`, app: true, critical: true },
  { file: "index.html", css: `${OUT}/chat.min.css`, app: false, critical: false },
  { file: "admin.html", css: `${OUT}/admin.min.css`, app: false, critical: false },
];

const criticalCss = extractCritical(stripComments(STYLE_COMBINED));

function applyHtml({ file, css, app, critical }) {
  let html = readFileSync(join(root, file), "utf8");
  const original = html;

  // Drop the Google Fonts round trips (render blocking, cross origin).
  html = html
    .replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">/g, "")
    .replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>/g, "")
    .replace(/\s*<link href="https:\/\/fonts\.googleapis\.com[^"]*" rel="stylesheet">/g, "");

  const sheetName = css.endsWith("admin.min.css") ? "admin.css" : "style.css";
  if (critical) {
    // Critical page: drop the ORIGINAL stylesheet link entirely. Without this
    // the page would still be blocked on the full-size stylesheet and would
    // also download it twice (the async copy loads the minified file).
    html = html.replace(
      new RegExp(`\\s*<link rel="stylesheet" href="${sheetName.replace(".", "\\.")}\\?v=\\d+">`, "g"),
      ""
    );
  } else {
    // Other pages keep ONE render-blocking stylesheet (no critical split for
    // their different designs) — but point it at the minified bundle.
    html = html.replace(
      new RegExp(`<link rel="stylesheet" href="(?:dist/)?(?:${sheetName.replace(".", "\\.")}|${css.replace(".", "\\.")})\\?v=\\d+">`),
      `<link rel="stylesheet" href="${css}?v=${VERSION}">`
    );
  }

  const block =
    `${CRIT_OPEN}\n<style>${criticalCss}</style>\n` +
    `<link rel="preload" as="style" href="${css}?v=${VERSION}">\n` +
    `<link rel="stylesheet" href="${css}?v=${VERSION}" media="print" onload="this.media='all'">\n` +
    `<noscript><link rel="stylesheet" href="${css}?v=${VERSION}"></noscript>\n` +
    `${CRIT_CLOSE}`;

  if (critical) {
    if (html.includes(CRIT_OPEN)) {
      html = html.replace(new RegExp(`${CRIT_OPEN}[\\s\\S]*?${CRIT_CLOSE}`), block);
    } else {
      html = html.replace("</head>", `${block}\n</head>`);
    }
  } else if (html.includes(CRIT_OPEN)) {
    // Drop a stale critical block (left over from an earlier build run).
    html = html.replace(new RegExp(`\\s*${CRIT_OPEN}[\\s\\S]*?${CRIT_CLOSE}\\n?`), "");
  }

  // Point the app at the bundles instead of the individual modules. Module
  // scripts execute in order after parsing (deferred like the old defer attr,
  // but keeping Firebase's CDN imports importable).
  if (app) {
    html = html
      .replace(
        /<script type="module" src="copy1\.js\?v=\d+"><\/script>\s*/,
        ""
      )
      .replace(
        /<script type="module" src="js\/mobile-shell\.js\?v=\d+"><\/script>\s*/,
        ""
      )
      .replace(
        /<script type="module" src="js\/ux\.js\?v=\d+"><\/script>/,
        `<script type="module" src="dist/core.min.js?v=${VERSION}"></script>\n` +
          `<script type="module" src="dist/ui.min.js?v=${VERSION}"></script>`
      )
      // Normalize bundles emitted by earlier v20 builds (deferred classic
      // scripts) to the module form so re-running the build self-heals.
      .replace(
        /<script src="dist\/core\.min\.js\?v=\d+" defer><\/script>/,
        `<script type="module" src="dist/core.min.js?v=${VERSION}"></script>`
      )
      .replace(
        /<script src="dist\/ui\.min\.js\?v=\d+" defer><\/script>/,
        `<script type="module" src="dist/ui.min.js?v=${VERSION}"></script>`
      );
  } else {
    html = html
      .replace(
        /<script type="module" src="copy1\.js\?v=\d+"><\/script>/,
        `<script type="module" src="dist/core.min.js?v=${VERSION}"></script>`
      )
      .replace(
        /<script src="dist\/core\.min\.js\?v=\d+" defer><\/script>/,
        `<script type="module" src="dist/core.min.js?v=${VERSION}"></script>`
      );
  }

  // Stamp the shipped build number on <html> so js/update-check.js can tell
  // the page in hand apart from the build /version.json announces.
  html = html.replace(/<html\b([^>]*)>/, function (tag, attrs) {
    const cleaned = attrs.replace(/\sdata-build="\d+"/, "");
    return `<html${cleaned} data-build="${VERSION}">`;
  });

  // Always stamp the current version onto the bundles. Without this the URL
  // kept whatever version it was first written with, so a rebuild shipped new
  // JS behind an unchanged ?v= and browsers kept running the old code.
  html = html.replace(/(dist\/(?:core|ui)\.min\.js)\?v=\d+/g, `$1?v=${VERSION}`);
  html = html.replace(/(js\/(?:auth-clerk|auth-password|stack-config|flags)\.js)\?v=\d+/g, `$1?v=${VERSION}`);

  if (html !== original) writeFileSync(join(root, file), html);
  return html !== original;
}

const touched = PAGES.map((p) => {
  const changed = applyHtml(p);
  return `${changed ? "updated" : "already current"}  ${p.file}`;
});

/* The admin console is a two-hop import: admin.html loads admin-boot.js, which
   dynamically imports admin-supabase.js with no query string. Both were frozen
   at their first version, so after a deploy the browser could keep running an
   hour-old console from cache. Stamp both with the build number. */
{
  const bootPath = join(root, "admin-boot.js");
  const boot = readFileSync(bootPath, "utf8");
  const stamped = boot.replace(/(\.\/admin-supabase\.js)(\?v=\d+)?/g, `$1?v=${VERSION}`);
  if (stamped !== boot) writeFileSync(bootPath, stamped);
}
for (const file of ["admin.html"]) {
  const path = join(root, file);
  const html = readFileSync(path, "utf8");
  const next = html.replace(/(admin-boot\.js)\?v=\d+/, `$1?v=${VERSION}`);
  if (next !== html) writeFileSync(path, next);
}

/* The release feed is what js/update-check.js compares the <html data-build>
   stamp against. It used to be edited by hand, so the site shipped build 125
   while the feed still announced 84 — no client was ever told to reload, and
   the announcement could not be trusted. Written from VERSION every build, so
   the two can no longer disagree. */
let feedUpdated = false;
{
  const feedPath = join(root, "version.json");
  let feed;
  try {
    feed = JSON.parse(readFileSync(feedPath, "utf8"));
  } catch (error) {
    console.error("version.json is not valid JSON: %s", (error && error.message) || error);
    process.exit(1);
  }
  const build = Number(VERSION);
  if (Number(feed.webBuild) !== build) {
    feed.webBuild = build;
    writeFileSync(feedPath, JSON.stringify(feed, null, 2) + "\n");
    feedUpdated = true;
  }
}

/* ─────────────────────────────────────────────────────────────
   4 · Report
   ───────────────────────────────────────────────────────────── */
console.log("ChatBox build v%s\n", VERSION);
console.log(
  "  critical CSS   %s (inlined into %s)",
  kb(criticalCss.length),
  PAGES.filter((p) => p.critical).map((p) => p.file).join(", ")
);
for (const t of [...jsTargets, ...cssTargets]) {
  console.log("  " + t.out.padEnd(22) + kb(sizeOf(t.out)));
}
console.log("  release feed          version.json webBuild %s (%s)", VERSION, feedUpdated ? "updated" : "already current");
console.log("");
for (const line of touched) console.log("  " + line);
/* Stale code-split chunks from earlier builds stayed in dist/ and were
   deployed — an old chunk still shipped the retired Firebase bundle. Keep only
   the chunks the current bundles actually import. */
const referenced = new Set(
  ["core.min.js", "ui.min.js"]
    .flatMap((f) =>
      [...readFileSync(join(root, OUT, f), "utf8").matchAll(/chunk-[A-Z0-9]+\.js/g)].map((m) => m[0])
    )
);
const pruned = [];
for (const file of readdirSync(join(root, OUT))) {
  if (/^chunk-[A-Z0-9]+\.js$/.test(file) && !referenced.has(file)) {
    unlinkSync(join(root, OUT, file));
    pruned.push(file);
  }
}
if (pruned.length) console.log("  pruned stale chunks: %s", pruned.join(", "));
