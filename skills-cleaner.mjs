#!/usr/bin/env node
// skills-cleaner — Betim Drenica — CTO & Co-founder, Sent.dm (https://x.com/betimdrenica) — MIT License
import { execFileSync } from "node:child_process";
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

function normPath(p) {
  return p.replace(/\\/g, "/").toLowerCase();
}

function collectRecentJsonl(rootDir, cutoffMs, maxDepth = 6) {
  const results = [];
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const stat = safeStat(full);
      if (!stat) continue;
      if (entry.isDirectory()) {
        if (depth > 0 && cutoffMs > 0 && stat.mtimeMs < cutoffMs) continue;
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        if (cutoffMs > 0 && stat.mtimeMs < cutoffMs) continue;
        results.push({ path: full, mtimeMs: stat.mtimeMs, size: stat.size });
      }
    }
  }
  if (safeStat(rootDir)?.isDirectory()) walk(rootDir, 0);
  return results;
}

function extractRecordTimestampMs(rec, fallbackMs) {
  if (typeof rec.timestamp === "number" && Number.isFinite(rec.timestamp)) {
    return rec.timestamp < 1e12 ? rec.timestamp * 1000 : rec.timestamp;
  }
  if (typeof rec.timestamp === "string") {
    const ms = Date.parse(rec.timestamp);
    if (Number.isFinite(ms)) return ms;
  }
  if (typeof rec.ts === "number" && Number.isFinite(rec.ts)) {
    return rec.ts < 1e12 ? rec.ts * 1000 : rec.ts;
  }
  return fallbackMs;
}

function extractStrings(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) extractStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) extractStrings(item, out);
  }
  return out;
}

export function scanUsage(
  skills,
  {
    homeDir = os.homedir(),
    cutoffMs = 0,
    maxLogBytes = 300 * 1024 * 1024,
    noLogs = false,
  } = {},
) {
  const usageByRealDir = new Map();
  const sourcesByRealDir = new Map();
  for (const skill of skills) {
    usageByRealDir.set(skill.realDir, { lastUsedMs: null, count: 0, sources: [] });
    sourcesByRealDir.set(skill.realDir, new Set());
  }

  if (noLogs || skills.length === 0) {
    return { usageByRealDir, logFilesScanned: 0 };
  }

  // Build path & alias lookup indexes.
  const skillFileMatches = [];
  const aliasIndex = new Map();
  const addAlias = (alias, realDir) => {
    const key = alias.toLowerCase();
    if (!aliasIndex.has(key)) aliasIndex.set(key, new Set());
    aliasIndex.get(key).add(realDir);
  };

  for (const skill of skills) {
    const candidateFiles = new Set([
      normPath(skill.skillFile),
      normPath(path.join(skill.realDir, "SKILL.md")),
    ]);
    for (const link of skill.links) {
      candidateFiles.add(normPath(path.join(link.path, "SKILL.md")));
    }
    skillFileMatches.push({ realDir: skill.realDir, files: [...candidateFiles] });
    addAlias(skill.name, skill.realDir);
    addAlias(skill.dirName, skill.realDir);
  }

  function recordHit(realDir, tsMs, source) {
    const entry = usageByRealDir.get(realDir);
    if (!entry) return;
    entry.count += 1;
    if (entry.lastUsedMs === null || tsMs > entry.lastUsedMs) {
      entry.lastUsedMs = tsMs;
    }
    sourcesByRealDir.get(realDir).add(source);
  }

  function matchPathsInText(text, tsMs, source) {
    if (!text || !text.includes("SKILL.md")) return;
    const normalized = normPath(text);
    const matched = new Set();
    for (const item of skillFileMatches) {
      for (const fileKey of item.files) {
        if (normalized.includes(fileKey)) {
          matched.add(item.realDir);
          break;
        }
      }
    }
    // Also check extracted SKILL.md paths via realpath in case of alternate symlinks
    for (const match of text.matchAll(/(?:^|[\s"'`=])((?:[A-Za-z]:)?(?:\/|\\)[^\s"'`]*?(?:\/|\\)SKILL\.md)\b/g)) {
      const candidate = match[1];
      if (!candidate) continue;
      const real = safeRealpath(candidate);
      if (real) {
        const realDir = path.dirname(real);
        if (usageByRealDir.has(realDir)) matched.add(realDir);
      }
    }
    for (const realDir of matched) {
      recordHit(realDir, tsMs, source);
    }
  }

  function matchAlias(rawName, tsMs, source) {
    if (!rawName) return;
    const clean = rawName.trim().toLowerCase();
    const candidates = [clean];
    if (clean.includes(":")) candidates.push(clean.split(":").at(-1));
    const hitDirs = new Set();
    for (const c of candidates) {
      const dirs = aliasIndex.get(c);
      if (dirs) {
        for (const d of dirs) hitDirs.add(d);
      }
    }
    for (const realDir of hitDirs) {
      recordHit(realDir, tsMs, source);
    }
  }

  function matchUserMentions(text, tsMs, source, { allowLeadingSlash = false } = {}) {
    if (!text) return;
    for (const m of text.matchAll(/\$([A-Za-z][A-Za-z0-9_.:-]{1,80})/g)) {
      matchAlias(m[1], tsMs, source);
    }
    for (const m of text.matchAll(/\/skill:([A-Za-z][A-Za-z0-9_.:-]{1,80})/gi)) {
      matchAlias(m[1], tsMs, source);
    }
    for (const m of text.matchAll(/\b(?:use|using|load|invoke)\s+`?\$?([A-Za-z][A-Za-z0-9_.:-]{1,80})`?\s+skill\b/gi)) {
      matchAlias(m[1], tsMs, source);
    }
    if (allowLeadingSlash) {
      const slash = /^\s*\/([A-Za-z][A-Za-z0-9_.:-]{1,80})(?:\s|$)/.exec(text);
      if (slash) matchAlias(slash[1], tsMs, source);
    }
  }

  const logEntries = [];
  const addSingleFile = (filePath, source) => {
    const stat = safeStat(filePath);
    if (!stat?.isFile()) return;
    if (cutoffMs > 0 && stat.mtimeMs < cutoffMs) return;
    logEntries.push({ path: filePath, mtimeMs: stat.mtimeMs, size: stat.size, source });
  };

  for (const f of collectRecentJsonl(path.join(homeDir, ".codex", "sessions"), cutoffMs)) {
    logEntries.push({ ...f, source: "codex" });
  }
  addSingleFile(path.join(homeDir, ".codex", "history.jsonl"), "codex");

  for (const f of collectRecentJsonl(path.join(homeDir, ".claude", "projects"), cutoffMs)) {
    logEntries.push({ ...f, source: "claude" });
  }
  addSingleFile(path.join(homeDir, ".claude", "history.jsonl"), "claude");

  for (const f of collectRecentJsonl(path.join(homeDir, ".pi", "agent", "sessions"), cutoffMs)) {
    logEntries.push({ ...f, source: "pi" });
  }

  // Scan newest log files first within maxLogBytes cap.
  logEntries.sort((a, b) => b.mtimeMs - a.mtimeMs);

  let consumedBytes = 0;
  let logFilesScanned = 0;

  for (const logFile of logEntries) {
    if (logFile.size > 100 * 1024 * 1024) continue;
    if (consumedBytes + logFile.size > maxLogBytes) break;
    let raw;
    try {
      raw = fs.readFileSync(logFile.path, "utf8");
    } catch {
      continue;
    }
    consumedBytes += logFile.size;
    logFilesScanned += 1;

    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line) continue;
      // Cheap pre-filter before JSON.parse to keep scanning fast on large JSONL files.
      if (
        !line.includes("SKILL.md") &&
        !line.includes('"Skill"') &&
        !line.includes("/skill:") &&
        !line.includes("$") &&
        !(logFile.source === "claude" && line.includes('"/')) &&
        !line.includes("skill")
      ) {
        continue;
      }

      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (!rec || typeof rec !== "object") continue;

      const tsMs = extractRecordTimestampMs(rec, logFile.mtimeMs);

      if (logFile.source === "codex") {
        // ~/.codex/history.jsonl
        if (typeof rec.session_id === "string" && typeof rec.text === "string" && typeof rec.ts === "number") {
          matchUserMentions(rec.text, tsMs, "codex");
          continue;
        }
        const payload = rec.payload;
        if (!payload || typeof payload !== "object") continue;
        if (rec.type === "response_item" && payload.type === "function_call") {
          const argText = typeof payload.arguments === "string" ? payload.arguments : JSON.stringify(payload.arguments ?? "");
          matchPathsInText(argText, tsMs, "codex");
        } else if (
          (rec.type === "event_msg" && payload.type === "user_message") ||
          (rec.type === "response_item" && payload.type === "message" && payload.role === "user")
        ) {
          matchUserMentions(extractStrings(payload).join("\n"), tsMs, "codex");
        }
      } else if (logFile.source === "claude") {
        // ~/.claude/history.jsonl
        if (typeof rec.display === "string" && typeof rec.timestamp === "number") {
          matchUserMentions(rec.display, tsMs, "claude", { allowLeadingSlash: true });
          continue;
        }
        if (rec.type === "system") continue;
        const msg = rec.message;
        if (!msg || typeof msg !== "object" || msg.role === "system") continue;
        const content = msg.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            if (block.type === "tool_use") {
              const inp = block.input ?? {};
              if (block.name === "Skill") {
                matchAlias(inp.skill, tsMs, "claude");
              } else if (block.name === "Read" || block.name === "Bash" || block.name === "read" || block.name === "bash") {
                const text = [inp.file_path, inp.path, inp.command].filter((v) => typeof v === "string").join("\n");
                matchPathsInText(text, tsMs, "claude");
              }
            } else if (msg.role === "user" && block.type === "text" && typeof block.text === "string") {
              matchUserMentions(block.text, tsMs, "claude", { allowLeadingSlash: true });
            }
          }
        } else if (msg.role === "user" && typeof content === "string") {
          matchUserMentions(content, tsMs, "claude", { allowLeadingSlash: true });
        }
      } else if (logFile.source === "pi") {
        if (rec.type !== "message") continue;
        const msg = rec.message;
        if (!msg || typeof msg !== "object" || msg.role === "system") continue;
        const content = msg.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            if (block.type === "toolCall") {
              const args = block.arguments ?? {};
              if (block.name === "read" || block.name === "bash") {
                const text = [args.path, args.command].filter((v) => typeof v === "string").join("\n");
                matchPathsInText(text, tsMs, "pi");
              }
            } else if (msg.role === "user" && block.type === "text" && typeof block.text === "string") {
              matchUserMentions(block.text, tsMs, "pi");
            }
          }
        } else if (msg.role === "user" && typeof content === "string") {
          matchUserMentions(content, tsMs, "pi");
        }
      }
    }
  }

  for (const [realDir, sources] of sourcesByRealDir) {
    usageByRealDir.get(realDir).sources = [...sources].sort();
  }

  return { usageByRealDir, logFilesScanned };
}

export function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function keepPriority(skill) {
  const normalized = normPath(skill.realDir);
  if (skill.scope === "canonical" && normalized.includes("/.agents/skills/")) return 0;
  if (skill.scope === "canonical") return 1;
  if (skill.scope === "external") return 2;
  if (skill.scope === "standalone") return 3;
  return 4;
}

function pickCanonicalKeep(list) {
  return [...list].sort((a, b) => {
    const byPrio = keepPriority(a) - keepPriority(b);
    if (byPrio !== 0) return byPrio;
    if (b.links.length !== a.links.length) return b.links.length - a.links.length;
    return a.realDir.length - b.realDir.length || a.realDir.localeCompare(b.realDir);
  })[0];
}

function findDuplicateReasons(skills) {
  const reasons = new Map();
  const addReason = (realDir, reason) => {
    if (!reasons.has(realDir)) reasons.set(realDir, []);
    const list = reasons.get(realDir);
    if (!list.includes(reason)) list.push(reason);
  };

  const byName = new Map();
  const byBody = new Map();
  for (const s of skills) {
    const nameKey = s.name.toLowerCase();
    if (!byName.has(nameKey)) byName.set(nameKey, []);
    byName.get(nameKey).push(s);

    if (s.bodyHash && s.bodyHash !== "811c9dc5") {
      if (!byBody.has(s.bodyHash)) byBody.set(s.bodyHash, []);
      byBody.get(s.bodyHash).push(s);
    }
  }

  for (const list of byName.values()) {
    if (list.length < 2) continue;
    const keep = pickCanonicalKeep(list);
    for (const s of list) {
      if (s.realDir !== keep.realDir) {
        addReason(s.realDir, `duplicate (${list.length} copies, keeping ${keep.scope})`);
      }
    }
  }

  for (const list of byBody.values()) {
    if (list.length < 2) continue;
    const keep = pickCanonicalKeep(list);
    for (const s of list) {
      if (s.realDir !== keep.realDir && !reasons.has(s.realDir)) {
        addReason(s.realDir, `duplicate body (matches ${keep.name})`);
      }
    }
  }

  return reasons;
}

export function selectCandidates(
  inventory,
  usageByRealDir,
  {
    unusedDays = 30,
    duplicates = false,
    broken = true,
    longDescChars = null,
    namePatterns = [],
    keepPatterns = [],
    nowMs = Date.now(),
  } = {},
) {
  const nameRegexes = namePatterns.map(globToRegExp);
  const keepRegexes = keepPatterns.map(globToRegExp);
  const matchesName = (name, dirName = name) =>
    nameRegexes.length === 0 || nameRegexes.some((re) => re.test(name) || re.test(dirName));
  const isKeptByPattern = (name, dirName = name) =>
    keepRegexes.some((re) => re.test(name) || re.test(dirName));

  const cutoffMs = unusedDays > 0 ? nowMs - unusedDays * 24 * 60 * 60 * 1000 : null;
  const dupReasons = duplicates ? findDuplicateReasons(inventory.skills) : new Map();
  const hasCriterion =
    unusedDays > 0 || duplicates || (longDescChars !== null && longDescChars > 0);

  const candidates = [];
  const kept = [];

  for (const skill of inventory.skills) {
    const usage = usageByRealDir.get(skill.realDir) ?? { lastUsedMs: null, count: 0, sources: [] };
    const lastUsedSource = usage.sources.length > 0 ? usage.sources.join(",") : null;

    if (isKeptByPattern(skill.name, skill.dirName) || !matchesName(skill.name, skill.dirName)) {
      kept.push(skill);
      continue;
    }

    const reasons = [];
    if (cutoffMs !== null) {
      const effectiveMs = usage.lastUsedMs ?? skill.installedAtMs ?? skill.mtimeMs;
      if (effectiveMs < cutoffMs) {
        reasons.push(`unused (>${unusedDays}d)`);
      }
    }
    if (duplicates && dupReasons.has(skill.realDir)) {
      reasons.push(...dupReasons.get(skill.realDir));
    }
    if (longDescChars !== null && longDescChars > 0 && skill.descChars > longDescChars) {
      reasons.push(`long-desc (${skill.descChars} chars)`);
    }
    if (!hasCriterion && nameRegexes.length > 0) {
      reasons.push("matched --name");
    }

    if (reasons.length > 0) {
      candidates.push({
        kind: "skill",
        name: skill.name,
        reasons,
        lastUsedMs: usage.lastUsedMs,
        lastUsedSource,
        linkCount: skill.links.length,
        sizeBytes: skill.sizeBytes,
        skill,
      });
    } else {
      kept.push(skill);
    }
  }

  if (broken) {
    for (const bl of inventory.brokenLinks) {
      if (isKeptByPattern(bl.name) || !matchesName(bl.name)) continue;
      candidates.push({
        kind: "broken-link",
        name: bl.name,
        reasons: [`broken symlink (${bl.agent})`],
        lastUsedMs: null,
        lastUsedSource: null,
        linkCount: 1,
        sizeBytes: 0,
        brokenLink: bl,
      });
    }
  }

  candidates.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
  return { candidates, kept };
}

function removeLinkEntry(linkPath) {
  const lstat = safeLstat(linkPath);
  if (!lstat?.isSymbolicLink()) return false;
  if (process.platform === "win32") {
    fs.rmSync(linkPath, { recursive: true, force: true });
  } else {
    fs.unlinkSync(linkPath);
  }
  return true;
}

function moveDirAcrossFs(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
      fs.rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

function uniqueDest(dir, baseName) {
  let dest = path.join(dir, baseName);
  if (safeLstat(dest)) {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    dest = path.join(dir, `${baseName}-${stamp}`);
  }
  return dest;
}

export function moveToTrash(targetPath, platform = process.platform, homeDir = os.homedir()) {
  if (platform === "darwin") {
    const trashDir = path.join(homeDir, ".Trash");
    fs.mkdirSync(trashDir, { recursive: true });
    moveDirAcrossFs(targetPath, uniqueDest(trashDir, path.basename(targetPath)));
    return;
  }
  if (platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:SKILLS_CLEANER_TRASH_TARGET, 'OnlyErrorDialogs', 'SendToRecycleBin')",
      ],
      {
        env: { ...process.env, SKILLS_CLEANER_TRASH_TARGET: targetPath },
        stdio: "ignore",
      },
    );
    return;
  }
  const trashFiles = path.join(homeDir, ".local", "share", "Trash", "files");
  const trashInfo = path.join(homeDir, ".local", "share", "Trash", "info");
  fs.mkdirSync(trashFiles, { recursive: true });
  fs.mkdirSync(trashInfo, { recursive: true });
  const dest = uniqueDest(trashFiles, path.basename(targetPath));
  const destName = path.basename(dest);
  const deletionDate = new Date().toISOString().replace(/\.\d{3}Z$/, "");
  fs.writeFileSync(
    path.join(trashInfo, `${destName}.trashinfo`),
    `[Trash Info]\nPath=${encodeURI(targetPath)}\nDeletionDate=${deletionDate}\n`,
    "utf8",
  );
  moveDirAcrossFs(targetPath, dest);
}

export function pruneCandidates(
  candidates,
  {
    lockfilePath = null,
    agentFilter = [],
    trash = false,
    trashFn = moveToTrash,
  } = {},
) {
  const filterSet = new Set(agentFilter.map((a) => a.toLowerCase()));
  const scopedToAgents = filterSet.size > 0;

  const removedLinks = [];
  const removedDirs = [];
  const preservedExternalTargets = [];
  const removedLockKeys = [];
  const warnings = [];
  const lockKeysToRemove = new Set();

  for (const candidate of candidates) {
    if (candidate.kind === "broken-link" && candidate.brokenLink) {
      const bl = candidate.brokenLink;
      if (scopedToAgents && !filterSet.has(bl.agent.toLowerCase())) continue;
      try {
        if (removeLinkEntry(bl.path)) removedLinks.push(bl.path);
      } catch (err) {
        warnings.push(`Failed to remove broken symlink ${bl.path}: ${err.message}`);
      }
      continue;
    }

    const skill = candidate.skill;
    if (!skill) continue;

    // Remove matching symlinks/junctions first (never follows targets).
    const linksToRemove = scopedToAgents
      ? skill.links.filter((l) => filterSet.has(l.agent.toLowerCase()))
      : skill.links;

    for (const link of linksToRemove) {
      try {
        if (removeLinkEntry(link.path)) removedLinks.push(link.path);
      } catch (err) {
        warnings.push(`Failed to unlink ${link.path}: ${err.message}`);
      }
    }

    if (skill.externalTarget) {
      if (!preservedExternalTargets.includes(skill.realDir)) {
        preservedExternalTargets.push(skill.realDir);
      }
      continue;
    }

    // When scoped to --agent, never delete shared canonical folders; only delete standalone dirs owned by that agent.
    if (scopedToAgents) {
      const ownedByFilteredAgent =
        skill.scope === "standalone" &&
        skill.ownerAgent &&
        filterSet.has(skill.ownerAgent.toLowerCase());
      if (!ownedByFilteredAgent) continue;
    }

    if (safeLstat(skill.realDir)) {
      try {
        if (trash) {
          trashFn(skill.realDir);
        } else {
          fs.rmSync(skill.realDir, { recursive: true, force: true });
        }
        removedDirs.push(skill.realDir);
        if (skill.scope === "canonical") {
          lockKeysToRemove.add(skill.dirName);
          lockKeysToRemove.add(skill.name);
        }
      } catch (err) {
        warnings.push(`Failed to remove ${skill.realDir}: ${err.message}`);
      }
    }
  }

  if (lockfilePath && lockKeysToRemove.size > 0 && safeStat(lockfilePath)?.isFile()) {
    try {
      const parsed = JSON.parse(fs.readFileSync(lockfilePath, "utf8"));
      if (parsed && typeof parsed.skills === "object" && parsed.skills) {
        let changed = false;
        for (const key of lockKeysToRemove) {
          if (Object.prototype.hasOwnProperty.call(parsed.skills, key)) {
            delete parsed.skills[key];
            removedLockKeys.push(key);
            changed = true;
          }
        }
        if (changed) {
          fs.writeFileSync(lockfilePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
        }
      }
    } catch (err) {
      warnings.push(`Skipped updating ${lockfilePath} (invalid JSON): ${err.message}`);
    }
  }

  removedLockKeys.sort();
  return {
    removedLinks,
    removedDirs,
    preservedExternalTargets,
    removedLockKeys,
    warnings,
  };
}
