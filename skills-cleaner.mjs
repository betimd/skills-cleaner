#!/usr/bin/env node
// skills-cleaner — Betim Drenica — CTO & Co-founder, Sent.dm (https://x.com/betimdrenica) — MIT License
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CANONICAL_STORE_RELS = [
  ".agents/skills",
  ".harnesses-shared/skills",
];

export const AGENT_SKILL_ROOTS = [
  { agent: "agents", rel: ".config/agents/skills" },
  { agent: "claude", rel: ".claude/skills" },
  { agent: "codex", rel: ".codex/skills" },
  { agent: "pi", rel: ".pi/agent/skills" },
  { agent: "pi", rel: ".pi/skills" },
  { agent: "cursor", rel: ".cursor/skills" },
  { agent: "gemini", rel: ".gemini/skills" },
  { agent: "antigravity", rel: ".gemini/antigravity/skills" },
  { agent: "antigravity", rel: ".gemini/antigravity/global_skills" },
  { agent: "copilot", rel: ".copilot/skills" },
  { agent: "windsurf", rel: ".codeium/windsurf/skills" },
  { agent: "opencode", rel: ".config/opencode/skills" },
  { agent: "goose", rel: ".config/goose/skills" },
  { agent: "crush", rel: ".config/crush/skills" },
  { agent: "roo", rel: ".roo/skills" },
  { agent: "cline", rel: ".cline/skills" },
  { agent: "kilocode", rel: ".kilocode/skills" },
  { agent: "kiro", rel: ".kiro/skills" },
  { agent: "continue", rel: ".continue/skills" },
  { agent: "trae", rel: ".trae/skills" },
  { agent: "qwen", rel: ".qwen/skills" },
  { agent: "qoder", rel: ".qoder/skills" },
  { agent: "openhands", rel: ".openhands/skills" },
  { agent: "factory", rel: ".factory/skills" },
  { agent: "commandcode", rel: ".commandcode/skills" },
  { agent: "zencoder", rel: ".zencoder/skills" },
  { agent: "clawdbot", rel: ".clawdbot/skills" },
  { agent: "neovate", rel: ".neovate/skills" },
  { agent: "mcpjam", rel: ".mcpjam/skills" },
  { agent: "manus", rel: ".manus/skills" },
  { agent: "grok", rel: ".grok/skills" },
  { agent: "snipe", rel: ".snipe/skills" },
  { agent: "codebuddy", rel: ".codebuddy/skills" },
  { agent: "amp", rel: ".config/amp/skills" },
  { agent: "droid", rel: ".droid/skills" },
  { agent: "kimi", rel: ".kimi/skills" },
  { agent: "warp", rel: ".warp/skills" },
  { agent: "zed", rel: ".config/zed/skills" },
];

export function expandHome(input, homeDir = os.homedir()) {
  if (!input) return input;
  if (input === "~") return homeDir;
  if (input.startsWith("~/") || input.startsWith("~\\")) {
    return path.join(homeDir, input.slice(2));
  }
  return input;
}

function safeLstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

function safeStat(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

function isInsideRoot(targetPath, rootPath) {
  const rel = path.relative(rootPath, targetPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function sanitizeSingleLine(value) {
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

function parseYamlScalar(raw) {
  const value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function fnv1a(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function normalizeBody(text) {
  return text
    .toLowerCase()
    .replace(/[`"'’().,;:!?/\\[\]{}_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseFrontmatter(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  const lines = text.split(/\r?\n/);
  let name = path.basename(path.dirname(filePath));
  let description = "";
  let bodyLines = lines;

  if (lines[0]?.trim() === "---") {
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]?.trim() === "---") {
        end = i;
        break;
      }
    }
    if (end > 0) {
      const fm = lines.slice(1, end);
      bodyLines = lines.slice(end + 1);
      for (let i = 0; i < fm.length; i++) {
        const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(fm[i] ?? "");
        if (!match) continue;
        const key = match[1];
        const raw = match[2] ?? "";
        if (key === "name") {
          const parsed = sanitizeSingleLine(parseYamlScalar(raw));
          if (parsed) name = parsed;
        } else if (key === "description") {
          const trimmed = raw.trim();
          if (trimmed === "|" || trimmed === ">" || trimmed === "|-" || trimmed === ">-") {
            const block = [];
            for (let j = i + 1; j < fm.length; j++) {
              const nextLine = fm[j] ?? "";
              if (/^[A-Za-z0-9_-]+:\s*/.test(nextLine)) break;
              block.push(nextLine.trim());
            }
            description = sanitizeSingleLine(block.join(" "));
          } else {
            description = sanitizeSingleLine(parseYamlScalar(raw));
          }
        }
      }
    }
  }

  return {
    name,
    description,
    bodyHash: fnv1a(normalizeBody(bodyLines.join("\n"))),
  };
}

function dirSizeBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    const lstat = safeLstat(full);
    if (!lstat || lstat.isSymbolicLink()) continue;
    if (lstat.isDirectory()) {
      total += dirSizeBytes(full);
    } else if (lstat.isFile()) {
      total += lstat.size;
    }
  }
  return total;
}

function loadSkillLock(homeDir) {
  const lockPath = path.join(homeDir, ".agents", ".skill-lock.json");
  if (!safeStat(lockPath)?.isFile()) {
    return { lockfilePath: null, lockEntries: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    const skills = parsed && typeof parsed.skills === "object" && parsed.skills ? parsed.skills : {};
    return { lockfilePath: lockPath, lockEntries: skills };
  } catch {
    return { lockfilePath: lockPath, lockEntries: {} };
  }
}

function parseTimestampMs(value) {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function discoverInventory({
  homeDir = os.homedir(),
  extraRoots = [],
  agentFilter = [],
} = {}) {
  const normalizedFilter = new Set(agentFilter.map((a) => a.toLowerCase()));
  const { lockfilePath, lockEntries } = loadSkillLock(homeDir);

  const canonicalRoots = CANONICAL_STORE_RELS
    .map((rel) => ({ agent: "canonical", kind: "canonical", path: path.join(homeDir, ...rel.split("/")) }))
    .filter((r) => safeStat(r.path)?.isDirectory())
    .map((r) => ({ ...r, realPath: safeRealpath(r.path) ?? r.path }));

  const agentRoots = AGENT_SKILL_ROOTS
    .map((entry) => ({
      agent: entry.agent,
      kind: "agent",
      path: path.join(homeDir, ...entry.rel.split("/")),
    }))
    .filter((r) => safeStat(r.path)?.isDirectory())
    .map((r) => ({ ...r, realPath: safeRealpath(r.path) ?? r.path }));

  const extraRootRecords = extraRoots
    .map((r) => path.resolve(expandHome(r, homeDir)))
    .filter((p) => safeStat(p)?.isDirectory())
    .map((p) => ({ agent: "extra", kind: "extra", path: p, realPath: safeRealpath(p) ?? p }));

  const canonicalRealRoots = canonicalRoots.map((r) => r.realPath);
  const allRoots = [...canonicalRoots, ...agentRoots, ...extraRootRecords];
  const skillsByRealDir = new Map();
  const brokenLinks = [];

  function classifyScope(realDir) {
    if (canonicalRealRoots.some((r) => isInsideRoot(realDir, r))) return { scope: "canonical", externalTarget: false };
    if (agentRoots.some((r) => isInsideRoot(realDir, r.realPath))) return { scope: "standalone", externalTarget: false };
    if (extraRootRecords.some((r) => isInsideRoot(realDir, r.realPath))) return { scope: "extra", externalTarget: false };
    return { scope: "external", externalTarget: true };
  }

  function registerSkill(realDir, linkInfo, ownerAgent) {
    const skillFile = path.join(realDir, "SKILL.md");
    const skillStat = safeStat(skillFile);
    if (!skillStat?.isFile()) return;

    let record = skillsByRealDir.get(realDir);
    if (!record) {
      const fm = parseFrontmatter(skillFile);
      if (!fm) return;
      const dirName = path.basename(realDir);
      const { scope, externalTarget } = classifyScope(realDir);
      const lockEntry = lockEntries[dirName] ?? lockEntries[fm.name];
      const installedAtMs = parseTimestampMs(lockEntry?.updatedAt) ?? parseTimestampMs(lockEntry?.installedAt);
      const dirStat = safeStat(realDir);
      const mtimeMs = Math.max(skillStat.mtimeMs, dirStat?.mtimeMs ?? 0);

      record = {
        id: realDir,
        name: fm.name,
        dirName,
        description: fm.description,
        descChars: [...fm.description].length,
        bodyHash: fm.bodyHash,
        realDir,
        skillFile,
        scope,
        ownerAgent: scope === "standalone" ? ownerAgent : null,
        links: [],
        sizeBytes: dirSizeBytes(realDir),
        mtimeMs,
        installedAtMs,
        externalTarget,
      };
      skillsByRealDir.set(realDir, record);
    }

    if (linkInfo) {
      if (!record.links.some((l) => l.path === linkInfo.path)) {
        record.links.push(linkInfo);
      }
    }
  }

  for (const root of allRoots) {
    let entries;
    try {
      entries = fs.readdirSync(root.path);
    } catch {
      continue;
    }
    for (const entryName of entries) {
      // Skip dot-prefixed protected/internal folders like .system, .git, .DS_Store
      if (entryName.startsWith(".")) continue;
      const entryPath = path.join(root.path, entryName);
      const lstat = safeLstat(entryPath);
      if (!lstat) continue;

      if (lstat.isSymbolicLink()) {
        const realTarget = safeRealpath(entryPath);
        if (!realTarget || !safeStat(realTarget)?.isDirectory()) {
          let rawTarget = "";
          try {
            rawTarget = fs.readlinkSync(entryPath);
          } catch {}
          brokenLinks.push({
            name: entryName,
            agent: root.agent,
            path: entryPath,
            root: root.path,
            target: rawTarget,
          });
          continue;
        }
        registerSkill(
          realTarget,
          { agent: root.agent, path: entryPath, root: root.path },
          root.agent,
        );
      } else if (lstat.isDirectory()) {
        const realDir = safeRealpath(entryPath);
        if (!realDir) continue;
        registerSkill(realDir, null, root.agent);
      }
    }
  }

  let skills = [...skillsByRealDir.values()];
  let filteredBroken = brokenLinks;

  if (normalizedFilter.size > 0) {
    skills = skills.filter(
      (s) =>
        (s.ownerAgent && normalizedFilter.has(s.ownerAgent.toLowerCase())) ||
        s.links.some((l) => normalizedFilter.has(l.agent.toLowerCase())),
    );
    filteredBroken = brokenLinks.filter((b) => normalizedFilter.has(b.agent.toLowerCase()));
  }

  skills.sort((a, b) => a.name.localeCompare(b.name) || a.realDir.localeCompare(b.realDir));
  filteredBroken.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));

  return {
    skills,
    brokenLinks: filteredBroken,
    roots: allRoots,
    lockfilePath,
    lockEntries,
  };
}
