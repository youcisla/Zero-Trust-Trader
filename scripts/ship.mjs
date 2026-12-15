// Publish only the checked commit of this checkout. Never approve someone else's PR.
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", timeout: 120000 }).trim();
const git = (...args) => run("git", ...args);
const repo = "youcisla/Zero-Trust-Trader";
const gh = (...args) => run("gh", ...args, "--repo", repo);
const branch = git("branch", "--show-current");
const sha = git("rev-parse", "HEAD");
assert.match(branch, /^(feat|fix|codex)\//);
for (const flags of [[], ["--push"]]) {
  const url = git("remote", "get-url", ...flags, "origin").replace(/\.git$/, "");
  assert.ok(["https://github.com/" + repo, "git@github.com:" + repo].includes(url), "Unexpected Git remote");
}
function clean() {
  assert.equal(git("rev-parse", "HEAD"), sha);
  assert.equal(git("branch", "--show-current"), branch);
  assert.equal(git("status", "--porcelain", "--", ".", ":(exclude).vscode"), "", "Commit changes first");
}
clean();
git("fetch", "origin", "main");
const base = git("rev-parse", "origin/main");
git("merge-base", "--is-ancestor", base, sha);
assert.notEqual(base, sha);
for (const task of ["test", "typecheck", "lint", "build"]) {
  execFileSync(process.execPath, [process.env.npm_execpath, "run", task], { stdio: "inherit" });
}
clean();
git("push", "-u", "origin", branch);
const existing = JSON.parse(gh("pr", "list", "--head", branch, "--base", "main", "--json", "number"));
assert.ok(existing.length <= 1);
const url = existing.length ? String(existing[0].number) : gh("pr", "create", "--base", "main",
  "--head", branch, "--title", git("log", "-1", "--format=%s"), "--body",
  git("log", "--format=- %s", base + "..HEAD") + "\n\nLocal tests, typecheck, lint and build passed at " + sha);
console.log("PR", url);
const required = ["Vercel", "rust", "rust-windows", ...["ubuntu-latest, 3.12", "ubuntu-latest, 3.13",
  "ubuntu-latest, 3.14", "windows-latest, 3.14"].map(s => "test (" + s + ")")];
for (let i = 0; i < 120; i++) {
  const pr = JSON.parse(gh("pr", "view", url, "--json",
    "headRefOid,baseRefOid,isDraft,state,isCrossRepository,mergeStateStatus,reviewDecision,statusCheckRollup"));
  assert.ok(pr.headRefOid === sha && pr.baseRefOid === base && !pr.isCrossRepository && !pr.isDraft && pr.state === "OPEN",
    "PR or base changed, or PR is not ready");
  assert.ok(!["CHANGES_REQUESTED", "REVIEW_REQUIRED"].includes(pr.reviewDecision), "Review required");
  const checks = pr.statusCheckRollup;
  for (const c of checks) {
    const status = c.conclusion || c.state;
    if (status && !["SUCCESS", "PENDING", "EXPECTED"].includes(status)) throw Error((c.name || c.context) + " " + status);
  }
  if (required.every(name => checks.some(c => (c.name || c.context) === name)) &&
      checks.every(c => (c.conclusion || c.state) === "SUCCESS") && pr.mergeStateStatus === "CLEAN") {
    clean();
    gh("pr", "merge", url, "--merge", "--match-head-commit", sha);
    git("fetch", "origin", "main");
    git("merge-base", "--is-ancestor", sha, "origin/main");
    git("merge-base", "--is-ancestor", "main", "origin/main");
    git("switch", "main");
    git("merge", "--ff-only", "origin/main");
    console.log("Synced main", git("rev-parse", "HEAD"));
    process.exit(0);
  }
  await sleep(15000);
}
throw Error("Checks did not clear in 30 minutes. PR left open.");
