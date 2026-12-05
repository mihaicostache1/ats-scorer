// npm audit gate (L-31). Triage: docs/security-scans.md
//
//   node .github/security/npm-audit-check.mjs [dir] [allowlist]   (defaults: web, the allowlist here)
//
// Runs `npm audit` on dir's package-lock.json (no install needed) and fails on:
// - an advisory that is not in the allowlist, so every new one gets triaged;
// - an allowlist entry past its review_by date, so a known one is not forgotten.
// An allowlisted advisory that is no longer reported only gives a warning: remove it from the list.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [dir = "web", allowlistPath = new URL("./npm-audit-allowlist.json", import.meta.url)] =
  process.argv.slice(2);

function audit() {
  try {
    return execFileSync("npm", ["audit", "--json"], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (err) {
    // npm audit exits 1 when it finds anything; the report is still on stdout.
    if (err.stdout) return err.stdout;
    throw err;
  }
}

const report = JSON.parse(audit());
if (report.error) {
  console.error(`npm audit failed: ${JSON.stringify(report.error)}`);
  process.exit(2);
}

// Advisories by GHSA ID. A package's `via` lists the advisories found in that package (objects)
// and the vulnerable packages it depends on (strings); only the objects are advisories.
const found = new Map();
for (const vuln of Object.values(report.vulnerabilities ?? {})) {
  for (const via of vuln.via) {
    if (typeof via === "object") {
      found.set(via.url.split("/").pop(), via);
    }
  }
}

const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
const today = new Date().toISOString().slice(0, 10);
const allowed = new Map();
const problems = [];
for (const entry of allowlist.entries) {
  for (const id of entry.ids) allowed.set(id, entry);
  if (entry.review_by < today) {
    problems.push(`${entry.ticket}: review date ${entry.review_by} has passed, re-triage it`);
  }
}

let known = 0;
for (const [id, via] of found) {
  const entry = allowed.get(id);
  if (entry) {
    known += 1;
    console.log(`triaged  ${via.severity.padEnd(8)} ${via.name} ${id} -> ${entry.ticket}`);
  } else {
    problems.push(`new ${via.severity} advisory in ${via.name} ${via.range}: ${via.title} ${via.url}`);
  }
}
const gone = [...allowed.keys()].filter((id) => !found.has(id));
for (const id of gone) {
  console.log(`::warning::${id} is no longer reported: remove it from the allowlist`);
}

console.log(
  `\n${found.size} advisories: ${known} triaged, ${found.size - known} new; ` +
    `${gone.length} allowlisted no longer reported.`,
);
for (const problem of problems) console.log(`::error::${problem}`);
process.exit(problems.length ? 1 : 0);
