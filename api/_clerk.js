/**
 * Shared Clerk session verification for the server endpoints.
 *
 * Both /api/link and /api/ops need to know a request really comes from the
 * Clerk user it claims to, so the JWKS fetch, the RS256 check and the bearer
 * parsing live here once. The keys are cached per warm lambda; a rotation is
 * picked up by re-fetching the key set once before giving up.
 *
 * Vercel does not route files whose name starts with an underscore.
 */
const crypto = require("crypto");

const CLERK_ISSUER = (process.env.CLERK_ISSUER || "https://big-satyr-2688.clerk.accounts.dev").replace(/\/+$/, "");

let jwksCache = { at: 0, keys: [] };

async function signingKeys(force) {
  if (!force && jwksCache.keys.length && Date.now() - jwksCache.at < 10 * 60 * 1000) return jwksCache.keys;
  const res = await fetch(CLERK_ISSUER + "/.well-known/jwks.json");
  if (!res.ok) throw new Error("jwks unavailable (" + res.status + ")");
  const body = await res.json();
  jwksCache = { at: Date.now(), keys: Array.isArray(body.keys) ? body.keys : [] };
  return jwksCache.keys;
}

function b64urlToBuffer(s) {
  return Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** Verifies signature, issuer, expiry and subject. Returns the claims. */
async function verifyToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const [rawHeader, rawPayload, rawSig] = parts;
  const header = JSON.parse(b64urlToBuffer(rawHeader).toString("utf8"));
  const payload = JSON.parse(b64urlToBuffer(rawPayload).toString("utf8"));

  if (header.alg !== "RS256") throw new Error("unexpected alg");
  if (payload.iss && payload.iss !== CLERK_ISSUER) throw new Error("bad issuer");
  if (!payload.exp || payload.exp * 1000 <= Date.now()) throw new Error("token expired");
  if (!payload.sub) throw new Error("no subject");

  let lastError = null;
  for (const force of [false, true]) {
    const keys = await signingKeys(force);
    const jwk = keys.find((k) => !header.kid || k.kid === header.kid);
    if (!jwk) { lastError = new Error("no signing key"); continue; }
    const key = crypto.createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
    const ok = crypto.verify("RSA-SHA256", Buffer.from(rawHeader + "." + rawPayload), key, b64urlToBuffer(rawSig));
    if (ok) return payload;
    lastError = new Error("bad signature");
  }
  throw lastError || new Error("bad signature");
}

/** The token from an `Authorization: Bearer …` header, or "". */
function bearerToken(req) {
  const auth = String((req.headers && req.headers.authorization) || "");
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

module.exports = { CLERK_ISSUER, verifyToken, bearerToken };
