# skills-cleaner

A tiny, zero-dependency, cross-platform CLI to audit and cleanly prune unused, duplicate, or broken AI agent skills across **all** agent skill folders on **macOS, Linux, and Windows**.

Inspired by [@steipete's Codex `skill-cleaner`](https://github.com/steipete/agent-scripts/tree/main/skills/skill-cleaner), generalized to work across every coding agent harness and actually remove stale skills + symlinks cleanly.

## Why

When you install agent skills across Claude Code, Codex, Pi, Cursor, Gemini, Copilot, Windsurf, OpenCode, Roo, Cline, Kiro, and others, canonical copies in `~/.agents/skills` fan out into hundreds of symlinks across dozens of hidden folders — plus stray standalone copies and broken links. Deleting a skill manually leaves dangling symlinks everywhere and stale entries in `~/.agents/.skill-lock.json`.

`skills-cleaner` scans your real agent usage logs, lists what can go (dry-run by default), and cleanly prunes every link + canonical folder + lockfile entry in one command.

## Requirements

- **Node.js >= 18** — zero external npm dependencies, no `npm install`, no build step.

## Quick Start

```bash
git clone https://github.com/betimd/skills-cleaner.git
cd skills-cleaner
```

**macOS / Linux / Git Bash:**
```bash
./skills-cleaner.sh
```

**Windows (CMD / PowerShell):**
```powershell
.\skills-cleaner.cmd
```

**Anywhere (cross-platform):**
```bash
node skills-cleaner.mjs
# or link globally:
npm link && skills-cleaner
```

> **Safe by default:** running without `--delete` is always a read-only dry-run.

## Common Examples

```bash
# Default dry-run: list skills unused for >30 days + broken symlinks
./skills-cleaner.sh

# List skills unused for >60 days AND redundant duplicate copies
./skills-cleaner.sh --unused 60 --duplicates

# Clean only dangling symlinks across every agent folder
./skills-cleaner.sh --broken --delete --yes

# Interactively pick unused skills and move them to OS Trash / Recycle Bin
./skills-cleaner.sh --unused 30 --delete --trash -i

# Protect specific skills while pruning the rest
./skills-cleaner.sh --unused 30 --keep "code-*" --keep "tdd" --delete

# Unlink matching skills from Claude only (keeps shared ~/.agents/skills intact)
./skills-cleaner.sh --agent claude --name "marketing-*" --delete

# Flag bloated skill descriptions wasting prompt context (>200 chars)
./skills-cleaner.sh --long-desc 200

# Machine-readable JSON output
./skills-cleaner.sh --json
```

## Options

| Flag | Description |
| --- | --- |
| `--unused <days>` | Flag skills unused for more than `N` days (`0` disables age filter; default `30` when no other criterion is given) |
| `--duplicates` | Flag redundant copies sharing a skill name or identical body hash (keeps canonical copy) |
| `--broken` | Flag dangling symlinks / Windows directory junctions across all agent folders |
| `--long-desc [chars]` | Flag descriptions longer than `N` chars (default `200`) |
| `--name <glob>` | Only include skills matching glob (repeatable) |
| `--keep <glob>` | Never flag or delete skills matching glob (repeatable) |
| `--agent <name>` | Scope to specific agent(s), comma-separated or repeatable (e.g. `claude,codex,pi`) |
| `--root <dir>` | Include an extra custom or repo skill folder (repeatable) |
| `--no-logs` | Skip session log scanning and rely on `.skill-lock.json` / file timestamps |
| `--max-log-mb <mb>` | Max volume of recent session logs to scan (default `300`) |
| `--all` | Also display kept skills |
| `--delete` | Remove matched candidates (prompts for confirmation unless `--yes`) |
| `--trash` | With `--delete`, move deleted folders to macOS Trash / Windows Recycle Bin / Linux Trash |
| `-i`, `--interactive` | With `--delete`, pick numbered items (e.g. `1,3-5` or `all`) |
| `-y`, `--yes` | Skip confirmation prompt with `--delete` |
| `--json` | Emit JSON summary and candidates |

## How Usage Detection Works

`skills-cleaner` inspects recent session logs from:
- **Claude Code:** `~/.claude/projects/**/*.jsonl` (`Skill` and `Read`/`Bash` tool calls) + `~/.claude/history.jsonl` (`/skill` invocations)
- **Codex:** `~/.codex/sessions/**/*.jsonl` (`function_call` reads of `SKILL.md` & user messages) + `~/.codex/history.jsonl` (`$skill` mentions)
- **Pi:** `~/.pi/agent/sessions/**/*.jsonl` (`read`/`bash` tool calls on `SKILL.md` & `/skill:<name>` user messages)

System prompts (such as `<available_skills>` catalogs) are explicitly ignored so unused skills are never falsely counted as active. Newly installed skills without log hits fall back to `~/.agents/.skill-lock.json` `installedAt` / file mtime so freshly installed skills are not flagged as stale.

## Supported Agent Folders

Automatically discovers canonical stores (`~/.agents/skills`, `~/.harnesses-shared/skills`) and symlinks/folders across 30+ agent directories including Claude Code, Codex, Pi, Cursor, Gemini / Antigravity, GitHub Copilot, Windsurf, OpenCode, Goose, Crush, Roo, Cline, KiloCode, Kiro, Continue, Trae, Qwen, Qoder, OpenHands, Factory, CommandCode, Zencoder, ClawdBot, Neovate, MCPJam, Manus, Grok, Snipe, CodeBuddy, Amp, Droid, Kimi, Warp, and Zed.

## Safety Guarantees

- **Dry-run by default** — never modifies disk without `--delete` (plus confirmation unless `--yes`).
- **Protected built-ins** — skips dot-prefixed folders such as `~/.codex/skills/.system` and `.git`.
- **External repo protection** — if an agent symlink points outside canonical/agent skill folders (e.g. into `~/Projects/my-app/skills/...`), pruning removes only the symlink and preserves the external directory.
- **Scoped `--agent` pruning** — passing `--agent claude --delete` only unlinks from Claude and keeps shared canonical copies in `~/.agents/skills` untouched.
- **Lockfile safety** — removes pruned canonical skill keys from `~/.agents/.skill-lock.json` and leaves malformed/missing lockfiles untouched.

## Testing

```bash
npm test
```

## Author & Credits

- **Author:** **Betim Drenica** — CTO & Co-founder, [Sent.dm](https://sent.dm) · [@betimdrenica](https://x.com/betimdrenica)
- **Inspiration:** [steipete/agent-scripts `skill-cleaner`](https://github.com/steipete/agent-scripts/tree/main/skills/skill-cleaner)

## License

MIT — see [LICENSE](./LICENSE).
