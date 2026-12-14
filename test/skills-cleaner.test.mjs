import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  discoverInventory,
  formatTable,
  globToRegExp,
  moveToTrash,
  parseArgs,
  parseFrontmatter,
  pruneCandidates,
  runCli,
  scanUsage,
  selectCandidates,
} from "../skills-cleaner.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI_MJS = path.join(REPO_ROOT, "skills-cleaner.mjs");
const CLI_SH = path.join(REPO_ROOT, "skills-cleaner.sh");

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "skills-cleaner-test-"));
}

function writeSkill(dir, { name, description = "Test skill description.", body = "Do the thing." } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const skillName = name ?? path.basename(dir);
  const content = `---\nname: ${skillName}\ndescription: "${description}"\n---\n\n${body}\n`;
  const file = path.join(dir, "SKILL.md");
  fs.writeFileSync(file, content, "utf8");
  return file;
}

function linkSkill(linkPath, targetDir) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const rel = path.relative(path.dirname(linkPath), targetDir);
  fs.symlinkSync(rel, linkPath, process.platform === "win32" ? "junction" : "dir");
}

test("discoverInventory merges symlinks pointing to same canonical skill and tracks all links", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const canonical = path.join(home, ".agents", "skills", "alpha");
  writeSkill(canonical, { name: "alpha", description: "Alpha skill for testing." });
  linkSkill(path.join(home, ".claude", "skills", "alpha"), canonical);
  linkSkill(path.join(home, ".codex", "skills", "alpha"), canonical);
  linkSkill(path.join(home, ".pi", "agent", "skills", "alpha"), canonical);

  const inv = discoverInventory({ homeDir: home });

  assert.equal(inv.skills.length, 1);
  assert.equal(inv.skills[0].name, "alpha");
  assert.equal(inv.skills[0].scope, "canonical");
  assert.equal(inv.skills[0].externalTarget, false);
  assert.equal(inv.skills[0].links.length, 3);
  assert.deepEqual(
    inv.skills[0].links.map((l) => l.agent).sort(),
    ["claude", "codex", "pi"],
  );
  assert.ok(inv.skills[0].sizeBytes > 0);
  assert.equal(inv.brokenLinks.length, 0);
});

test("discoverInventory detects distinct realpath standalone copies separately and skips .system", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  writeSkill(path.join(home, ".claude", "skills", "dup"), { name: "dup", body: "Same body" });
  writeSkill(path.join(home, ".codex", "skills", "dup"), { name: "dup", body: "Same body" });
  writeSkill(path.join(home, ".codex", "skills", ".system", "builtin"), { name: "builtin" });

  const inv = discoverInventory({ homeDir: home });

  assert.equal(inv.skills.length, 2);
  assert.ok(inv.skills.every((s) => s.name === "dup" && s.scope === "standalone"));
  assert.equal(inv.skills[0].bodyHash, inv.skills[1].bodyHash);
  assert.notEqual(inv.skills[0].realDir, inv.skills[1].realDir);
  assert.equal(inv.skills.filter((s) => s.name === "builtin").length, 0);
});

test("discoverInventory reports broken symlinks without crashing", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const deadLink = path.join(home, ".cursor", "skills", "dead");
  fs.mkdirSync(path.dirname(deadLink), { recursive: true });
  fs.symlinkSync(path.join("..", "..", ".agents", "skills", "missing"), deadLink, "dir");

  const inv = discoverInventory({ homeDir: home });

  assert.equal(inv.skills.length, 0);
  assert.equal(inv.brokenLinks.length, 1);
  assert.equal(inv.brokenLinks[0].name, "dead");
  assert.equal(inv.brokenLinks[0].agent, "cursor");
  assert.equal(inv.brokenLinks[0].path, deadLink);
});

test("discoverInventory marks symlink targeting outside skill roots as externalTarget", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const externalDir = path.join(home, "Projects", "myrepo", "skills", "ext");
  writeSkill(externalDir, { name: "ext" });
  linkSkill(path.join(home, ".claude", "skills", "ext"), externalDir);

  const inv = discoverInventory({ homeDir: home });

  assert.equal(inv.skills.length, 1);
  assert.equal(inv.skills[0].name, "ext");
  assert.equal(inv.skills[0].externalTarget, true);
  assert.equal(inv.skills[0].scope, "external");
  assert.equal(inv.skills[0].links.length, 1);
});

test("discoverInventory loads installedAt from ~/.agents/.skill-lock.json and ignores malformed lockfile", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const canonical = path.join(home, ".agents", "skills", "alpha");
  writeSkill(canonical, { name: "alpha" });
  const lockPath = path.join(home, ".agents", ".skill-lock.json");
  fs.writeFileSync(
    lockPath,
    JSON.stringify({
      version: 3,
      skills: {
        alpha: { installedAt: "2026-01-25T04:56:33.189Z" },
      },
    }),
    "utf8",
  );

  const invValid = discoverInventory({ homeDir: home });
  assert.equal(invValid.lockfilePath, lockPath);
  assert.equal(invValid.skills[0].installedAtMs, Date.parse("2026-01-25T04:56:33.189Z"));

  // Now corrupt the lockfile and verify discovery degrades safely without throwing.
  fs.writeFileSync(lockPath, "{not valid json", "utf8");
  const invBroken = discoverInventory({ homeDir: home });
  assert.equal(invBroken.skills.length, 1);
  assert.equal(invBroken.skills[0].installedAtMs, null);
});

test("parseFrontmatter supports folded/literal YAML block descriptions", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const dir = path.join(home, "block-skill");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "SKILL.md");
  fs.writeFileSync(
    file,
    "---\nname: block-skill\ndescription: >\n  Line one\n  line two.\nlicense: MIT\n---\n\nBody text.\n",
    "utf8",
  );

  const parsed = parseFrontmatter(file);
  assert.equal(parsed.name, "block-skill");
  assert.equal(parsed.description, "Line one line two.");
  assert.equal(typeof parsed.bodyHash, "string");
});

test("scanUsage detects Codex function_call SKILL.md reads and history.jsonl $skill mentions", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  const beta = path.join(home, ".agents", "skills", "beta");
  writeSkill(alpha, { name: "alpha" });
  writeSkill(beta, { name: "beta" });
  linkSkill(path.join(home, ".codex", "skills", "alpha"), alpha);
  linkSkill(path.join(home, ".codex", "skills", "beta"), beta);

  const codexSessDir = path.join(home, ".codex", "sessions", "2026", "12");
  fs.mkdirSync(codexSessDir, { recursive: true });
  const t1 = "2026-12-10T12:00:00.000Z";
  fs.writeFileSync(
    path.join(codexSessDir, "rollout-1.jsonl"),
    JSON.stringify({
      timestamp: t1,
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec",
        arguments: JSON.stringify({ cmd: `cat ${path.join(home, ".codex", "skills", "alpha", "SKILL.md")}` }),
      },
    }) + "\n",
    "utf8",
  );

  const t2Sec = Math.floor(Date.parse("2026-12-11T15:30:00.000Z") / 1000);
  fs.writeFileSync(
    path.join(home, ".codex", "history.jsonl"),
    JSON.stringify({ session_id: "s1", ts: t2Sec, text: "please run $beta on this repo" }) + "\n",
    "utf8",
  );

  const inv = discoverInventory({ homeDir: home });
  const { usageByRealDir, logFilesScanned } = scanUsage(inv.skills, {
    homeDir: home,
    cutoffMs: Date.parse("2026-11-14T00:00:00.000Z"),
  });

  const alphaSkill = inv.skills.find((s) => s.name === "alpha");
  const betaSkill = inv.skills.find((s) => s.name === "beta");
  assert.ok(logFilesScanned >= 2);
  assert.equal(usageByRealDir.get(alphaSkill.realDir).lastUsedMs, Date.parse(t1));
  assert.equal(usageByRealDir.get(alphaSkill.realDir).count, 1);
  assert.deepEqual(usageByRealDir.get(alphaSkill.realDir).sources, ["codex"]);

  assert.equal(usageByRealDir.get(betaSkill.realDir).lastUsedMs, t2Sec * 1000);
  assert.equal(usageByRealDir.get(betaSkill.realDir).count, 1);
  assert.deepEqual(usageByRealDir.get(betaSkill.realDir).sources, ["codex"]);
});

test("scanUsage detects Claude Code Skill tool_use, Read tool_use on SKILL.md, and history.jsonl /skill", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  const beta = path.join(home, ".agents", "skills", "beta");
  const gamma = path.join(home, ".agents", "skills", "gamma");
  writeSkill(alpha, { name: "alpha" });
  writeSkill(beta, { name: "beta" });
  writeSkill(gamma, { name: "gamma" });
  linkSkill(path.join(home, ".claude", "skills", "alpha"), alpha);
  linkSkill(path.join(home, ".claude", "skills", "beta"), beta);
  linkSkill(path.join(home, ".claude", "skills", "gamma"), gamma);

  const projDir = path.join(home, ".claude", "projects", "my-proj");
  fs.mkdirSync(projDir, { recursive: true });
  const t1 = "2026-12-08T10:00:00.000Z";
  const t2 = "2026-12-09T10:00:00.000Z";
  const t3Ms = Date.parse("2026-12-12T10:00:00.000Z");

  fs.writeFileSync(
    path.join(projDir, "session-1.jsonl"),
    [
      JSON.stringify({
        timestamp: t1,
        message: {
          role: "assistant",
          content: [{ type: "tool_use", name: "Skill", input: { skill: "alpha" } }],
        },
      }),
      JSON.stringify({
        timestamp: t2,
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              name: "Read",
              input: { file_path: path.join(home, ".claude", "skills", "beta", "SKILL.md") },
            },
          ],
        },
      }),
    ].join("\n") + "\n",
    "utf8",
  );

  fs.writeFileSync(
    path.join(home, ".claude", "history.jsonl"),
    JSON.stringify({ display: "/gamma do a sweep", timestamp: t3Ms }) + "\n",
    "utf8",
  );

  const inv = discoverInventory({ homeDir: home });
  const { usageByRealDir } = scanUsage(inv.skills, {
    homeDir: home,
    cutoffMs: Date.parse("2026-11-14T00:00:00.000Z"),
  });

  const sAlpha = inv.skills.find((s) => s.name === "alpha");
  const sBeta = inv.skills.find((s) => s.name === "beta");
  const sGamma = inv.skills.find((s) => s.name === "gamma");

  assert.equal(usageByRealDir.get(sAlpha.realDir).lastUsedMs, Date.parse(t1));
  assert.deepEqual(usageByRealDir.get(sAlpha.realDir).sources, ["claude"]);
  assert.equal(usageByRealDir.get(sBeta.realDir).lastUsedMs, Date.parse(t2));
  assert.equal(usageByRealDir.get(sGamma.realDir).lastUsedMs, t3Ms);
});

test("scanUsage detects Pi read toolCall and /skill:name user invocations", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  const beta = path.join(home, ".agents", "skills", "beta");
  writeSkill(alpha, { name: "alpha" });
  writeSkill(beta, { name: "beta" });
  linkSkill(path.join(home, ".pi", "agent", "skills", "alpha"), alpha);
  linkSkill(path.join(home, ".pi", "agent", "skills", "beta"), beta);

  const piSessDir = path.join(home, ".pi", "agent", "sessions", "--proj--");
  fs.mkdirSync(piSessDir, { recursive: true });
  const t1 = "2026-12-13T08:00:00.000Z";
  const t2 = "2026-12-13T09:00:00.000Z";
  fs.writeFileSync(
    path.join(piSessDir, "s1.jsonl"),
    [
      JSON.stringify({
        type: "message",
        timestamp: t1,
        message: {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              name: "read",
              arguments: { path: path.join(home, ".pi", "agent", "skills", "alpha", "SKILL.md") },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "message",
        timestamp: t2,
        message: {
          role: "user",
          content: [{ type: "text", text: "/skill:beta please run" }],
        },
      }),
    ].join("\n") + "\n",
    "utf8",
  );

  const inv = discoverInventory({ homeDir: home });
  const { usageByRealDir } = scanUsage(inv.skills, {
    homeDir: home,
    cutoffMs: Date.parse("2026-11-14T00:00:00.000Z"),
  });

  const sAlpha = inv.skills.find((s) => s.name === "alpha");
  const sBeta = inv.skills.find((s) => s.name === "beta");
  assert.equal(usageByRealDir.get(sAlpha.realDir).lastUsedMs, Date.parse(t1));
  assert.deepEqual(usageByRealDir.get(sAlpha.realDir).sources, ["pi"]);
  assert.equal(usageByRealDir.get(sBeta.realDir).lastUsedMs, Date.parse(t2));
  assert.deepEqual(usageByRealDir.get(sBeta.realDir).sources, ["pi"]);
});

test("scanUsage ignores Pi and Claude system prompts listing <available_skills>", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  writeSkill(alpha, { name: "alpha" });
  linkSkill(path.join(home, ".pi", "agent", "skills", "alpha"), alpha);
  linkSkill(path.join(home, ".claude", "skills", "alpha"), alpha);

  const piSessDir = path.join(home, ".pi", "agent", "sessions", "--proj--");
  fs.mkdirSync(piSessDir, { recursive: true });
  fs.writeFileSync(
    path.join(piSessDir, "sys.jsonl"),
    JSON.stringify({
      type: "session",
      timestamp: "2026-12-13T10:00:00.000Z",
      systemPrompt: `<available_skills><skill><name>alpha</name><location>${path.join(alpha, "SKILL.md")}</location></skill></available_skills>`,
    }) + "\n",
    "utf8",
  );

  const claudeProjDir = path.join(home, ".claude", "projects", "p1");
  fs.mkdirSync(claudeProjDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeProjDir, "sys.jsonl"),
    JSON.stringify({
      timestamp: "2026-12-13T10:00:00.000Z",
      type: "system",
      message: {
        role: "system",
        content: `Available skill: ${path.join(home, ".claude", "skills", "alpha", "SKILL.md")}`,
      },
    }) + "\n",
    "utf8",
  );

  const inv = discoverInventory({ homeDir: home });
  const { usageByRealDir } = scanUsage(inv.skills, {
    homeDir: home,
    cutoffMs: Date.parse("2026-11-14T00:00:00.000Z"),
  });

  const sAlpha = inv.skills[0];
  assert.equal(usageByRealDir.get(sAlpha.realDir).lastUsedMs, null);
  assert.equal(usageByRealDir.get(sAlpha.realDir).count, 0);
});

test("scanUsage skips log files older than cutoffMs and respects noLogs", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  writeSkill(alpha, { name: "alpha" });
  linkSkill(path.join(home, ".codex", "skills", "alpha"), alpha);

  const codexSessDir = path.join(home, ".codex", "sessions", "2025", "01");
  fs.mkdirSync(codexSessDir, { recursive: true });
  const oldLog = path.join(codexSessDir, "old.jsonl");
  fs.writeFileSync(
    oldLog,
    JSON.stringify({
      timestamp: "2025-01-10T00:00:00.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec",
        arguments: JSON.stringify({ cmd: `cat ${path.join(alpha, "SKILL.md")}` }),
      },
    }) + "\n",
    "utf8",
  );
  const oldDate = new Date("2025-01-10T00:00:00.000Z");
  fs.utimesSync(oldLog, oldDate, oldDate);

  const inv = discoverInventory({ homeDir: home });
  const cutoff = Date.parse("2026-11-14T00:00:00.000Z");
  const resOld = scanUsage(inv.skills, { homeDir: home, cutoffMs: cutoff });
  assert.equal(resOld.logFilesScanned, 0);
  assert.equal(resOld.usageByRealDir.get(inv.skills[0].realDir).lastUsedMs, null);

  const resNoLogs = scanUsage(inv.skills, { homeDir: home, cutoffMs: 0, noLogs: true });
  assert.equal(resNoLogs.logFilesScanned, 0);
});

test("scanUsage ignores bulk-audit session files that read many distinct SKILL.md files", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const lines = [];
  for (let i = 1; i <= 16; i++) {
    const name = `bulk-skill-${i}`;
    const dir = path.join(home, ".agents", "skills", name);
    writeSkill(dir, { name });
    const link = path.join(home, ".claude", "skills", name);
    linkSkill(link, dir);
    lines.push(
      JSON.stringify({
        timestamp: "2026-12-14T02:46:48.843Z",
        message: {
          role: "assistant",
          content: [{ type: "tool_use", name: "Read", input: { file_path: path.join(link, "SKILL.md") } }],
        },
      }),
    );
  }

  const projDir = path.join(home, ".claude", "projects", "checkup");
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, "checkup.jsonl"), lines.join("\n") + "\n", "utf8");

  const inv = discoverInventory({ homeDir: home });
  const { usageByRealDir } = scanUsage(inv.skills, {
    homeDir: home,
    cutoffMs: Date.parse("2026-11-14T00:00:00.000Z"),
  });

  assert.ok(inv.skills.every((s) => usageByRealDir.get(s.realDir).lastUsedMs === null));
});

test("selectCandidates flags skills unused for more than unusedDays and keeps recently used or newly installed skills", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const nowMs = Date.parse("2026-12-14T00:00:00.000Z");
  const oldDate = new Date("2026-09-01T00:00:00.000Z");
  const freshDate = new Date("2026-12-10T00:00:00.000Z");

  const staleDir = path.join(home, ".agents", "skills", "stale-skill");
  const activeDir = path.join(home, ".agents", "skills", "active-skill");
  const freshDir = path.join(home, ".agents", "skills", "fresh-skill");
  const staleFile = writeSkill(staleDir, { name: "stale-skill" });
  const activeFile = writeSkill(activeDir, { name: "active-skill" });
  const freshFile = writeSkill(freshDir, { name: "fresh-skill" });

  fs.utimesSync(staleFile, oldDate, oldDate);
  fs.utimesSync(staleDir, oldDate, oldDate);
  fs.utimesSync(activeFile, oldDate, oldDate);
  fs.utimesSync(activeDir, oldDate, oldDate);
  fs.utimesSync(freshFile, freshDate, freshDate);
  fs.utimesSync(freshDir, freshDate, freshDate);

  const inv = discoverInventory({ homeDir: home });
  const activeSkill = inv.skills.find((s) => s.name === "active-skill");
  const usageByRealDir = new Map(
    inv.skills.map((s) => [
      s.realDir,
      s.realDir === activeSkill.realDir
        ? { lastUsedMs: Date.parse("2026-12-12T00:00:00.000Z"), count: 2, sources: ["claude"] }
        : { lastUsedMs: null, count: 0, sources: [] },
    ]),
  );

  const { candidates, kept } = selectCandidates(inv, usageByRealDir, {
    unusedDays: 30,
    duplicates: false,
    broken: true,
    longDescChars: null,
    namePatterns: [],
    keepPatterns: [],
    nowMs,
  });

  assert.deepEqual(
    candidates.map((c) => c.name),
    ["stale-skill"],
  );
  assert.ok(candidates[0].reasons.some((r) => r.includes("unused")));
  assert.deepEqual(
    kept.map((k) => k.name).sort(),
    ["active-skill", "fresh-skill"],
  );
});

test("selectCandidates --duplicates picks redundant standalone copies and keeps canonical copy", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const canon = path.join(home, ".agents", "skills", "foo");
  writeSkill(canon, { name: "foo", body: "Canonical body content" });
  linkSkill(path.join(home, ".claude", "skills", "foo"), canon);
  linkSkill(path.join(home, ".codex", "skills", "foo"), canon);

  // Standalone duplicate copy in cursor
  const standaloneDup = path.join(home, ".cursor", "skills", "foo");
  writeSkill(standaloneDup, { name: "foo", body: "Canonical body content" });

  // Distinct name but identical body hash
  const aliasDup = path.join(home, ".gemini", "skills", "foo-copy");
  writeSkill(aliasDup, { name: "foo-copy", body: "Canonical body content" });

  const inv = discoverInventory({ homeDir: home });
  const usageByRealDir = new Map(
    inv.skills.map((s) => [s.realDir, { lastUsedMs: null, count: 0, sources: [] }]),
  );

  const { candidates, kept } = selectCandidates(inv, usageByRealDir, {
    unusedDays: 0,
    duplicates: true,
    broken: false,
    longDescChars: null,
    namePatterns: [],
    keepPatterns: [],
  });

  assert.equal(kept.length, 1);
  assert.equal(kept[0].scope, "canonical");
  assert.equal(candidates.length, 2);
  assert.deepEqual(
    candidates.map((c) => c.skill.realDir).sort(),
    [fs.realpathSync(standaloneDup), fs.realpathSync(aliasDup)].sort(),
  );
  assert.ok(candidates.every((c) => c.reasons.some((r) => r.includes("duplicate"))));
});

test("selectCandidates respects --keep, --name, --broken, and --long-desc", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const nowMs = Date.parse("2026-12-14T00:00:00.000Z");
  const oldDate = new Date("2026-08-01T00:00:00.000Z");

  const codeDir = path.join(home, ".agents", "skills", "code-review");
  const mktDir = path.join(home, ".agents", "skills", "marketing-ideas");
  const f1 = writeSkill(codeDir, { name: "code-review", description: "Short." });
  const f2 = writeSkill(mktDir, { name: "marketing-ideas", description: "A".repeat(250) });
  fs.utimesSync(f1, oldDate, oldDate);
  fs.utimesSync(codeDir, oldDate, oldDate);
  fs.utimesSync(f2, oldDate, oldDate);
  fs.utimesSync(mktDir, oldDate, oldDate);

  const deadLink = path.join(home, ".claude", "skills", "marketing-dead");
  fs.mkdirSync(path.dirname(deadLink), { recursive: true });
  fs.symlinkSync("../../.agents/skills/nope", deadLink, "dir");

  const inv = discoverInventory({ homeDir: home });
  const usageByRealDir = new Map(
    inv.skills.map((s) => [s.realDir, { lastUsedMs: null, count: 0, sources: [] }]),
  );

  assert.equal(globToRegExp("code-*").test("code-review"), true);
  assert.equal(globToRegExp("code-*").test("marketing-ideas"), false);

  const { candidates } = selectCandidates(inv, usageByRealDir, {
    unusedDays: 30,
    duplicates: false,
    broken: true,
    longDescChars: 200,
    namePatterns: ["marketing-*"],
    keepPatterns: ["code-*"],
    nowMs,
  });

  assert.deepEqual(
    candidates.map((c) => `${c.kind}:${c.name}`).sort(),
    ["broken-link:marketing-dead", "skill:marketing-ideas"],
  );
  const mkt = candidates.find((c) => c.name === "marketing-ideas");
  assert.ok(mkt.reasons.some((r) => r.includes("unused")));
  assert.ok(mkt.reasons.some((r) => r.includes("long-desc")));
});

test("selectCandidates with explicit --broken alone does not include unused skills", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const oldDate = new Date("2026-01-01T00:00:00.000Z");
  const staleDir = path.join(home, ".agents", "skills", "stale");
  const f = writeSkill(staleDir, { name: "stale" });
  fs.utimesSync(f, oldDate, oldDate);
  fs.utimesSync(staleDir, oldDate, oldDate);

  const deadLink = path.join(home, ".claude", "skills", "dead");
  fs.mkdirSync(path.dirname(deadLink), { recursive: true });
  fs.symlinkSync("../../.agents/skills/nope", deadLink, "dir");

  const inv = discoverInventory({ homeDir: home });
  const usageByRealDir = new Map(
    inv.skills.map((s) => [s.realDir, { lastUsedMs: null, count: 0, sources: [] }]),
  );

  const { candidates } = selectCandidates(inv, usageByRealDir, {
    unusedDays: 0,
    duplicates: false,
    broken: true,
    longDescChars: null,
    namePatterns: [],
    keepPatterns: [],
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].kind, "broken-link");
  assert.equal(candidates[0].name, "dead");
});

test("pruneCandidates removes all symlinks, canonical folder, and .skill-lock.json entry", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  const beta = path.join(home, ".agents", "skills", "beta");
  writeSkill(alpha, { name: "alpha" });
  writeSkill(beta, { name: "beta" });
  const claudeAlpha = path.join(home, ".claude", "skills", "alpha");
  const codexAlpha = path.join(home, ".codex", "skills", "alpha");
  const claudeBeta = path.join(home, ".claude", "skills", "beta");
  linkSkill(claudeAlpha, alpha);
  linkSkill(codexAlpha, alpha);
  linkSkill(claudeBeta, beta);

  const lockPath = path.join(home, ".agents", ".skill-lock.json");
  fs.writeFileSync(
    lockPath,
    JSON.stringify({
      version: 3,
      skills: {
        alpha: { installedAt: "2026-01-01T00:00:00.000Z" },
        beta: { installedAt: "2026-01-01T00:00:00.000Z" },
      },
    }),
    "utf8",
  );

  const inv = discoverInventory({ homeDir: home });
  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: false,
    namePatterns: ["alpha"],
  });

  const res = pruneCandidates(candidates, { lockfilePath: inv.lockfilePath });

  assert.equal(fs.existsSync(alpha), false);
  assert.equal(fs.existsSync(claudeAlpha), false);
  assert.equal(fs.existsSync(codexAlpha), false);
  assert.equal(fs.existsSync(beta), true);
  assert.equal(fs.existsSync(claudeBeta), true);
  assert.equal(res.removedLinks.length, 2);
  assert.equal(res.removedDirs.length, 1);
  assert.deepEqual(res.removedLockKeys, ["alpha"]);

  const updatedLock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  assert.equal("alpha" in updatedLock.skills, false);
  assert.equal("beta" in updatedLock.skills, true);
});

test("pruneCandidates with agentFilter unlinks only that agent and keeps canonical dir shared with other agents", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  writeSkill(alpha, { name: "alpha" });
  const claudeAlpha = path.join(home, ".claude", "skills", "alpha");
  const codexAlpha = path.join(home, ".codex", "skills", "alpha");
  linkSkill(claudeAlpha, alpha);
  linkSkill(codexAlpha, alpha);

  const inv = discoverInventory({ homeDir: home, agentFilter: ["claude"] });
  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: false,
    namePatterns: ["alpha"],
  });

  const res = pruneCandidates(candidates, { lockfilePath: inv.lockfilePath, agentFilter: ["claude"] });

  assert.equal(fs.existsSync(claudeAlpha), false);
  assert.equal(fs.existsSync(codexAlpha), true);
  assert.equal(fs.existsSync(alpha), true);
  assert.equal(res.removedLinks.length, 1);
  assert.equal(res.removedDirs.length, 0);
});

test("pruneCandidates removes broken symlinks without touching sibling skills", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const keepDir = path.join(home, ".agents", "skills", "keep-me");
  writeSkill(keepDir, { name: "keep-me" });
  const keepLink = path.join(home, ".claude", "skills", "keep-me");
  linkSkill(keepLink, keepDir);

  const deadLink = path.join(home, ".claude", "skills", "dead");
  fs.symlinkSync("../../.agents/skills/missing", deadLink, "dir");

  const inv = discoverInventory({ homeDir: home });
  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: true,
  });

  const res = pruneCandidates(candidates, { lockfilePath: inv.lockfilePath });

  assert.throws(() => fs.lstatSync(deadLink));
  assert.equal(fs.existsSync(keepDir), true);
  assert.equal(fs.existsSync(keepLink), true);
  assert.deepEqual(res.removedLinks, [deadLink]);
  assert.equal(res.removedDirs.length, 0);
});

test("pruneCandidates preserves external symlink target outside skill roots", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const externalDir = path.join(home, "Projects", "myrepo", "skills", "ext");
  const externalSkill = writeSkill(externalDir, { name: "ext" });
  const linkPath = path.join(home, ".claude", "skills", "ext");
  linkSkill(linkPath, externalDir);

  const inv = discoverInventory({ homeDir: home });
  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: false,
    namePatterns: ["ext"],
  });

  const res = pruneCandidates(candidates, { lockfilePath: inv.lockfilePath });

  assert.throws(() => fs.lstatSync(linkPath));
  assert.equal(fs.existsSync(externalSkill), true);
  assert.equal(res.removedLinks.length, 1);
  assert.equal(res.removedDirs.length, 0);
  assert.deepEqual(res.preservedExternalTargets, [fs.realpathSync(externalDir)]);
});

test("pruneCandidates uses trashFn when trash: true instead of deleting canonical dir", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  writeSkill(alpha, { name: "alpha" });
  const expectedRealAlpha = fs.realpathSync(alpha);
  const linkPath = path.join(home, ".claude", "skills", "alpha");
  linkSkill(linkPath, alpha);

  const inv = discoverInventory({ homeDir: home });
  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: false,
    namePatterns: ["alpha"],
  });

  const trashed = [];
  const res = pruneCandidates(candidates, {
    lockfilePath: inv.lockfilePath,
    trash: true,
    trashFn: (p) => {
      trashed.push(p);
      fs.rmSync(p, { recursive: true, force: true });
    },
  });

  assert.equal(typeof moveToTrash, "function");
  assert.deepEqual(trashed, [expectedRealAlpha]);
  assert.equal(res.removedLinks.length, 1);
  assert.equal(res.removedDirs.length, 1);
});

test("pruneCandidates handles missing or malformed .skill-lock.json gracefully", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const alpha = path.join(home, ".agents", "skills", "alpha");
  writeSkill(alpha, { name: "alpha" });
  const lockPath = path.join(home, ".agents", ".skill-lock.json");
  fs.writeFileSync(lockPath, "{broken json", "utf8");

  const inv = discoverInventory({ homeDir: home });
  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: false,
    namePatterns: ["alpha"],
  });

  const res = pruneCandidates(candidates, { lockfilePath: inv.lockfilePath });

  assert.equal(fs.existsSync(alpha), false);
  assert.equal(fs.readFileSync(lockPath, "utf8"), "{broken json");
  assert.ok(res.warnings.some((w) => w.includes(".skill-lock.json")));
});

test("CLI dry-run lists candidates without deleting anything", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const oldDate = new Date("2026-01-10T00:00:00.000Z");
  const stale = path.join(home, ".agents", "skills", "stale-one");
  const sf = writeSkill(stale, { name: "stale-one" });
  fs.utimesSync(sf, oldDate, oldDate);
  fs.utimesSync(stale, oldDate, oldDate);
  const linkPath = path.join(home, ".claude", "skills", "stale-one");
  linkSkill(linkPath, stale);

  const cmd = process.platform === "win32" ? process.execPath : CLI_SH;
  const args = process.platform === "win32" ? [CLI_MJS, "--no-logs"] : ["--no-logs"];
  const stdout = execFileSync(cmd, args, {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
  });

  assert.match(stdout, /dry-run/i);
  assert.match(stdout, /stale-one/);
  assert.equal(fs.existsSync(stale), true);
  assert.equal(fs.existsSync(linkPath), true);
});

test("CLI --json outputs valid JSON with candidates and summary", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const oldDate = new Date("2026-01-10T00:00:00.000Z");
  const stale = path.join(home, ".agents", "skills", "stale-json");
  const sf = writeSkill(stale, { name: "stale-json" });
  fs.utimesSync(sf, oldDate, oldDate);
  fs.utimesSync(stale, oldDate, oldDate);

  const stdout = execFileSync(process.execPath, [CLI_MJS, "--json", "--no-logs"], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
  });

  const payload = JSON.parse(stdout);
  assert.equal(payload.mode, "dry-run");
  assert.equal(payload.summary.candidateCount, 1);
  assert.equal(payload.candidates[0].name, "stale-json");
});

test("CLI --delete --yes removes matched candidates across all agent folders", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const oldDate = new Date("2026-01-10T00:00:00.000Z");
  const stale = path.join(home, ".agents", "skills", "stale-del");
  const sf = writeSkill(stale, { name: "stale-del" });
  fs.utimesSync(sf, oldDate, oldDate);
  fs.utimesSync(stale, oldDate, oldDate);
  const claudeLink = path.join(home, ".claude", "skills", "stale-del");
  const piLink = path.join(home, ".pi", "agent", "skills", "stale-del");
  linkSkill(claudeLink, stale);
  linkSkill(piLink, stale);

  const stdout = execFileSync(
    process.execPath,
    [CLI_MJS, "--delete", "--yes", "--no-logs", "--unused", "30"],
    {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: "utf8",
    },
  );

  assert.match(stdout, /removed/i);
  assert.equal(fs.existsSync(stale), false);
  assert.throws(() => fs.lstatSync(claudeLink));
  assert.throws(() => fs.lstatSync(piLink));
});

test("CLI --help exits 0 and prints usage", () => {
  const stdout = execFileSync(process.execPath, [CLI_MJS, "--help"], {
    encoding: "utf8",
  });
  assert.match(stdout, /skills-cleaner/i);
  assert.match(stdout, /--unused/);
  assert.match(stdout, /--duplicates/);
  assert.match(stdout, /--broken/);
  assert.match(stdout, /--delete/);
  assert.match(stdout, /--trash/);
});

test("runCli interactive picker and confirmation guard prevent accidental deletion", async (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const oldDate = new Date("2026-01-10T00:00:00.000Z");
  const aDir = path.join(home, ".agents", "skills", "pick-a");
  const bDir = path.join(home, ".agents", "skills", "pick-b");
  const af = writeSkill(aDir, { name: "pick-a" });
  const bf = writeSkill(bDir, { name: "pick-b" });
  fs.utimesSync(af, oldDate, oldDate);
  fs.utimesSync(aDir, oldDate, oldDate);
  fs.utimesSync(bf, oldDate, oldDate);
  fs.utimesSync(bDir, oldDate, oldDate);

  // Declining confirmation leaves both untouched.
  const out1 = [];
  const code1 = await runCli(["--delete", "--no-logs"], {
    homeDir: home,
    stdout: (s) => out1.push(s),
    stderr: () => {},
    confirm: async () => false,
  });
  assert.equal(code1, 0);
  assert.equal(fs.existsSync(aDir), true);
  assert.equal(fs.existsSync(bDir), true);

  // Interactive picker removes only chosen item.
  const out2 = [];
  const code2 = await runCli(["--delete", "--interactive", "--no-logs"], {
    homeDir: home,
    stdout: (s) => out2.push(s),
    stderr: () => {},
    pickInteractive: async (list) => list.filter((c) => c.name === "pick-a"),
    confirm: async () => true,
  });
  assert.equal(code2, 0);
  assert.equal(fs.existsSync(aDir), false);
  assert.equal(fs.existsSync(bDir), true);
  assert.equal(typeof parseArgs, "function");
  assert.equal(typeof formatTable, "function");

  // Table output includes LOCATION column distinguishing standalone agent folders.
  const dupHome = makeTempHome();
  t.after(() => fs.rmSync(dupHome, { recursive: true, force: true }));
  writeSkill(path.join(dupHome, ".claude", "skills", "same"), { name: "same" });
  writeSkill(path.join(dupHome, ".cursor", "skills", "same"), { name: "same" });
  const dupInv = discoverInventory({ homeDir: dupHome });
  const { candidates: dupCands, kept: dupKept } = selectCandidates(dupInv, new Map(), {
    unusedDays: 0,
    duplicates: true,
    broken: false,
  });
  const table = formatTable({
    mode: "dry-run",
    inventory: dupInv,
    logFilesScanned: 0,
    candidates: dupCands,
    kept: dupKept,
    usageByRealDir: new Map(),
    opts: parseArgs(["--duplicates"]),
  });
  assert.match(table, /LOCATION/);
  assert.match(table, /cursor/);
});

test("discoverInventory assigns standalone ownerAgent from containing root even when symlinked from an earlier agent", (t) => {
  const home = makeTempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const codexStandalone = path.join(home, ".codex", "skills", "shared-standalone");
  writeSkill(codexStandalone, { name: "shared-standalone" });
  const claudeLink = path.join(home, ".claude", "skills", "shared-standalone");
  linkSkill(claudeLink, codexStandalone);

  const inv = discoverInventory({ homeDir: home, agentFilter: ["claude"] });
  assert.equal(inv.skills.length, 1);
  assert.equal(inv.skills[0].ownerAgent, "codex");

  const { candidates } = selectCandidates(inv, new Map(), {
    unusedDays: 0,
    duplicates: false,
    broken: false,
    namePatterns: ["shared-standalone"],
  });
  pruneCandidates(candidates, { lockfilePath: inv.lockfilePath, agentFilter: ["claude"] });

  assert.throws(() => fs.lstatSync(claudeLink));
  assert.equal(fs.existsSync(codexStandalone), true);
});

test("skills-cleaner.sh works when invoked via a symlink in another directory", (t) => {
  if (process.platform === "win32") return;
  const tmp = makeTempHome();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const sym = path.join(tmp, "skills-cleaner-link");
  fs.symlinkSync(CLI_SH, sym);

  const stdout = execFileSync(sym, ["--version"], { encoding: "utf8" }).trim();
  assert.equal(stdout, "0.1.0");
});
