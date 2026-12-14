import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  discoverInventory,
  parseFrontmatter,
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
