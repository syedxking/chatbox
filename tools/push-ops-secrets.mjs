#!/usr/bin/env node
/* Pushes the Operations API keys from secrets/*.{key,token} to Vercel
   production. The values are read from disk and piped straight into the CLI:
   nothing is echoed, logged or written anywhere else. */
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";

/* The npx cache path changes with every CLI download, so it is only a hint:
   when it is gone the script falls back to `npx -y vercel@latest`. A pinned
   path that no longer exists made the documented command fail silently. */
const CACHED_CLI = `${homedir()}/.npm/_npx/67eb4586ca667318/node_modules/vercel/dist/vc.js`;
const CLI = process.env.VERCEL_CLI || (existsSync(CACHED_CLI) ? CACHED_CLI : "");
const cliArgs = (args) => (CLI ? ["node", [CLI, ...args]] : ["npx", ["-y", "vercel@latest", ...args]]);

const MAP = [
  ["secrets/posthog.key", "POSTHOG_API_KEY"],
  ["secrets/sentry.token", "SENTRY_AUTH_TOKEN"],
  ["secrets/cloudflare.token", "CLOUDFLARE_API_TOKEN"],
  ["secrets/uptimerobot.key", "UPTIMEROBOT_API_KEY"],
  /* Chatter's own key. It is not an Operations service, but it goes to the
     same place and must never be typed into a browser or a chat window. */
  ["secrets/groq.key", "GROQ_API_KEY"],
  /* Alerting. The token is what makes /api/ops-alert refuse callers that are
     not the scheduler; the Resend key is the mail channel it uses. Both are
     optional in the sense that a missing one degrades the feature instead of
     breaking the deploy. */
  ["secrets/alert.token", "OPS_ALERT_TOKEN"],
  ["secrets/resend.key", "RESEND_API_KEY"],
];

let pushed = 0;
for (const [file, name] of MAP) {
  if (!existsSync(file)) {
    console.log(`skip ${name} — ${file} not found`);
    continue;
  }
  const value = readFileSync(file, "utf8").trim();
  if (!value) {
    console.log(`skip ${name} — ${file} is empty`);
    continue;
  }
  try {
    const [bin, args] = cliArgs(["env", "add", name, "production", "--force", "--yes", "--scope", "aillia"]);
    execFileSync(bin, args, {
      input: value + "\n",
      stdio: ["pipe", "ignore", "pipe"],
    });
    console.log(`set ${name} (${value.length} characters)`);
    pushed++;
  } catch (error) {
    const detail = String((error.stderr || "").toString() || error.message).split("\n")[0];
    console.log(`FAILED ${name}: ${detail}`);
  }
}
console.log(
  pushed
    ? `${pushed} variable(s) updated in production — redeploy for the panel to use them.`
    : "nothing updated",
);
