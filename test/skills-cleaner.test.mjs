import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  discoverInventory,
  parseFrontmatter,
  scanUsage,
} from "../skills-cleaner.mjs";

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
