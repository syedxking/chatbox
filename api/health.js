/* Node.js serverless endpoint — runs on the Vercel Node runtime (nodejs24.x),
   next to /api/link. Public health probe: no secrets, no database access. */
export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(200).json({
    ok: true,
    runtime: process.version,
    region: process.env.VERCEL_REGION || null,
    time: new Date().toISOString(),
  });
}
