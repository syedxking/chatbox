// =========================================================
// Supabase Edge Function — send transactional email with Resend
// ---------------------------------------------------------
// Deploy:
//   supabase functions deploy resend-send --no-verify-jwt
// Secrets:
//   supabase secrets set RESEND_API_KEY=re_...  FROM_EMAIL=no-reply@chatbox.dpdns.org
//   supabase secrets set CLERK_ISSUER=https://your-app.clerk.accounts.dev
//
// The caller must present a Clerk session token; this function verifies it
// before sending, so the endpoint cannot be used as an open mail relay.
// =========================================================

const RESEND_ENDPOINT = "https://api.resend.com/emails";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("APP_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Payload = {
  to?: string;
  subject?: string;
  html?: string;
  template?: "verify" | "warning" | "announcement" | "birthday";
  data?: Record<string, string>;
};

/** Check the Clerk session JWT against the issuer's JWKS. */
async function verifyClerk(token: string): Promise<{ sub: string } | null> {
  try {
    const [headerB64] = token.split(".");
    const header = JSON.parse(atob(headerB64.replace(/-/g, "+").replace(/_/g, "/")));
    const issuer = Deno.env.get("CLERK_ISSUER");
    if (!issuer) return null;

    const jwks = await fetch(`${issuer}/.well-known/jwks.json`).then((r) => r.json());
    const jwk = jwks.keys?.find((k: { kid?: string }) => k.kid === header.kid);
    if (!jwk) return null;

    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );

    const [h, p, s] = token.split(".");
    const signature = Uint8Array.from(
      atob(s.replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      signature,
      new TextEncoder().encode(`${h}.${p}`),
    );
    if (!valid) return null;

    const claims = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/")));
    if (claims.iss !== issuer) return null;
    if (claims.exp && claims.exp * 1000 < Date.now()) return null;
    return { sub: String(claims.sub || "") };
  } catch {
    return null;
  }
}

const templated = (p: Payload) => {
  const name = p.data?.name ?? "there";
  switch (p.template) {
    case "warning":
      return `<h2>Account warning</h2><p>Hi ${name}, an admin sent you a warning:</p>
              <blockquote>${p.data?.reason ?? ""}</blockquote>`;
    case "announcement":
      return `<h2>${p.data?.title ?? "ChatBox update"}</h2><p>${p.data?.body ?? ""}</p>`;
    case "birthday":
      return `<h2>🎂 Happy birthday, ${name}!</h2><p>Your friends on ChatBox are thinking of you.</p>`;
    default:
      return `<h2>Verify your ChatBox account</h2><p>Hi ${name}, confirm your email to finish signing up.</p>
              <p><a href="${p.data?.url ?? "#"}">Verify email</a></p>`;
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const claims = token ? await verifyClerk(token) : null;
  if (!claims?.sub) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...cors, "content-type": "application/json" },
    });
  }

  const body = (await req.json().catch(() => ({}))) as Payload;
  if (!body.to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.to)) {
    return new Response(JSON.stringify({ error: "valid `to` required" }), {
      status: 400,
      headers: { ...cors, "content-type": "application/json" },
    });
  }

  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("FROM_EMAIL");
  if (!apiKey || !from) {
    return new Response(JSON.stringify({ error: "email is not configured" }), {
      status: 503,
      headers: { ...cors, "content-type": "application/json" },
    });
  }

  const subject =
    body.subject ??
    (body.template === "birthday" ? "🎂 Happy birthday!" :
      body.template === "warning" ? "ChatBox account warning" :
        body.template === "announcement" ? "ChatBox announcement" :
          "Verify your ChatBox email");

  const res = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [body.to],
      subject,
      html: body.html ?? templated(body),
    }),
  });

  const result = await res.json().catch(() => ({}));
  return new Response(JSON.stringify({ ok: res.ok, result }), {
    status: res.ok ? 200 : 502,
    headers: { ...cors, "content-type": "application/json" },
  });
});
