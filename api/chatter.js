/**
 * /api/chatter — Chatter's model access, with the key kept on the server.
 *
 * Before this route existed, every admin who wanted conversation mode had to
 * paste a Groq key into the panel, and it lived in that one browser. One key on
 * the deployment fixes both: any admin on any device gets Chatter, and no key
 * is ever typed into a browser.
 *
 * GET  /api/chatter                 → { configured, model }
 * POST /api/chatter { messages, tools, … }
 *                                   → Groq's chat-completions JSON, unchanged,
 *                                     so the client parses one shape whichever
 *                                     path served it.
 *
 * The caller must be a signed-in ChatBox owner or admin, the same check /api/ops
 * makes. A browser key still works as a fallback when GROQ_API_KEY is absent —
 * the client decides that, this route simply answers `configured: false`.
 */
const { verifyToken, bearerToken } = require("./_clerk");

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const GROQ_KEY = process.env.GROQ_API_KEY || "";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/* Only models this console uses. A caller cannot spend the deployment's key on
   an arbitrary model name. */
/* Only what this key can actually run. Groq's Llama 3.x chat models are not on
   this account's list — asking for one answers model_not_found — so the
   allowlist is the gpt-oss and qwen families, both of which support tool
   calls, which is what Chatter's actions depend on. */
const MODELS = new Set(["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"]);
const DEFAULT_MODEL = "openai/gpt-oss-120b";
const MAX_MESSAGES = 40;
const MAX_TOKENS = 1200;
const MAX_CHARS = 12000;
const ROLES = new Set(["system", "user", "assistant", "tool"]);

async function callerProfile(sub) {
  const url = `${SUPABASE_URL}/rest/v1/profiles?select=id,role&or=(clerk_uid.eq.${encodeURIComponent(sub)},id.eq.${encodeURIComponent(sub)})&limit=1`;
  const res = await fetch(url, {
    headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY },
  });
  if (!res.ok) throw new Error("profile lookup failed (" + res.status + ")");
  const rows = await res.json();
  return (rows && rows[0]) || null;
}

/** Keep exactly the fields Groq accepts, clamped, so the payload is bounded. */
function sanitize(body) {
  const messages = (Array.isArray(body.messages) ? body.messages : []).slice(-MAX_MESSAGES).map((m) => {
    const out = {
      role: ROLES.has(String(m && m.role)) ? String(m.role) : "user",
      content: String((m && m.content) || "").slice(0, MAX_CHARS),
    };
    if (m && Array.isArray(m.tool_calls) && m.tool_calls.length) out.tool_calls = m.tool_calls.slice(0, 12);
    if (m && m.tool_call_id) out.tool_call_id = String(m.tool_call_id).slice(0, 200);
    return out;
  });
  const payload = {
    model: MODELS.has(String(body.model)) ? String(body.model) : DEFAULT_MODEL,
    temperature: Math.min(1, Math.max(0, Number(body.temperature) || 0.2)),
    max_tokens: Math.min(MAX_TOKENS, Math.max(64, Number(body.max_tokens) || 900)),
    messages,
  };
  /* gpt-oss is a reasoning model: left at default effort it spends the whole
     token budget thinking and returns empty content. Low effort still answers
     correctly and keeps the console responsive. */
  if (payload.model.startsWith("openai/gpt-oss")) payload.reasoning_effort = "low";
  if (Array.isArray(body.tools) && body.tools.length) {
    payload.tools = body.tools.slice(0, 24);
    payload.tool_choice = "auto";
  }
  return payload;
}

module.exports = async function handler(req, res) {
  /* The reply is per-admin and carries model output: never cached, and keyed on
     the Authorization header if anything ever does cache it. */
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Surrogate-Control", "no-store");
  res.setHeader("Vary", "Authorization");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  let claims;
  try {
    claims = await verifyToken(bearerToken(req));
  } catch (error) {
    /* The reason (expired, bad signature, unknown key) would tell a caller how
       to probe the verifier, so it is logged, not echoed. */
    console.warn("[chatter] rejected session:", String((error && error.message) || error));
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  try {
    const profile = await callerProfile(claims.sub);
    const role = String((profile && profile.role) || "").toLowerCase();
    if (role !== "owner" && role !== "admin") {
      res.status(403).json({ error: "admin role required" });
      return;
    }

    if (req.method === "GET") {
      res.status(200).json({ configured: Boolean(GROQ_KEY), model: DEFAULT_MODEL });
      return;
    }
    if (req.method !== "POST") {
      res.status(405).json({ error: "method not allowed" });
      return;
    }
    if (!GROQ_KEY) {
      res.status(501).json({ error: "not_configured", detail: "GROQ_API_KEY is not set for this deployment" });
      return;
    }

    let body;
    try {
      body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    } catch (_) {
      res.status(400).json({ error: "invalid JSON body" });
      return;
    }
    const payload = sanitize(body);
    if (!payload.messages.length) {
      res.status(400).json({ error: "messages required" });
      return;
    }

    const upstream = await fetch(GROQ_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + GROQ_KEY },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
    });
    const text = await upstream.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }

    if (!upstream.ok) {
      /* Vendor text can quote the key or the request; it stays in the log. */
      console.error("[chatter] groq", upstream.status, text.slice(0, 300));
      res.status(upstream.status === 429 ? 429 : 502).json({
        error: upstream.status === 429 ? "model rate limited" : "model request failed",
        detail: `Groq ${upstream.status}`,
      });
      return;
    }
    res.status(200).json(json || { error: "empty model reply" });
  } catch (error) {
    const detail = String((error && error.message) || error);
    console.error("[chatter]", detail);
    res.status(500).json({ error: "chatter request failed", detail: detail.slice(0, 200) });
  }
};
