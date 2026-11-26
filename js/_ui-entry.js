/**
 * Bundle entry for the UI layer.
 *
 * `chat.html` used to load js/ux.js and js/mobile-shell.js as two separate
 * modules, in that order, after copy1.js. Importing them here reproduces
 * exactly that evaluation order inside a single request.
 *
 * Not loaded directly by any page — it only exists so `build.mjs` can emit
 * dist/ui.min.js.
 */
import "./ux.js";
import "./mobile-shell.js";
import "./engage.js";
import "../src/ui/theme.js";
import "../src/ui/chat-theme.js";