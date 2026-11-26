#!/usr/bin/env node
/* tools/scan-secrets.mjs — is a credential committed to this repository?
 *
 * Inspects only files Git tracks, so an ignored local secret directory is not
 * a finding. Prints file, line and what kind of credential matched — never the
 * value, and not even a prefix of it, because this output ends up in CI logs.
 *
 *   node tools/scan-secrets.mjs
 *
 * Exit 1 on any finding.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

/* Anything here is a credential by definition: the project keeps secrets in
   secrets/, which is git-ignored, so a tracked path means one escaped. */
const FORBIDDEN_PATH = [
  { test: (p) => p.startsWith("secrets/"), why: "lives under secrets/, which must never be tracked" },
  { test: (p) => /(^|\/)\.env($|\.)/.test(p) && !/\.(example|sample|template)$/.test(p), why: ".env file" },
  { test: (p) => /(^|\/)(id_rsa|id_ed25519|id_ecdsa)$/.test(p), why: "SSH private key" },
  { test: (p) => /\.(pem|p12|pfx|keystore|jks)$/.test(p), why: "key material file" },
];

/* Vendor token shapes. Each pattern is anchored on the prefix the vendor
   itself reserves, which keeps false positives near zero. */
const FORBIDDEN_CONTENT = [
  { name: "GitHub token", re: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/ },
  { name: "OpenAI/Anthropic-style key", re: /\b(sk-[A-Za-z0-9_-]{24,}|sk-ant-[A-Za-z0-9_-]{20,})/ },
  { name: "AWS access key id", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "private key block", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Stripe secret key", re: /\b(sk|rk)_live_[0-9A-Za-z]{20,}/ },
];

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);

const findings = [];

for (const path of tracked) {
  for (const rule of FORBIDDEN_PATH) {
    if (rule.test(path)) findings.push({ path, line: 0, why: rule.why });
  }

  /* Binary files and very large assets cannot hold a readable token and would
     only slow the scan down. */
  let text;
  try {
    if (statSync(path).size > 1_000_000) continue;
    text = readFileSync(path, "utf8");
  } catch (_) {
    continue;
  }
  if (text.includes("\0")) continue;

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 20) continue;
    for (const rule of FORBIDDEN_CONTENT) {
      if (rule.re.test(line)) findings.push({ path, line: i + 1, why: rule.name + " value" });
    }
  }
}

/* One row per path+reason so a file with many matches does not flood the log. */
const unique = [...new Map(findings.map((f) => [`${f.path}:${f.line}:${f.why}`, f])).values()];

if (!unique.length) {
  console.log(`No credentials found in ${tracked.length} tracked files.`);
  process.exit(0);
}

console.log(`${unique.length} finding(s) in ${tracked.length} tracked files:\n`);
for (const f of unique) {
  console.log(`  ${f.path}${f.line ? ":" + f.line : ""}  —  ${f.why}`);
}
console.log("\nValues are not printed. Remove the file from Git history, then rotate the credential.");
process.exit(1);
