#!/usr/bin/env bash
# tastecheck installer — symlinks the skills into detected agent skill dirs.
# Re-runnable (idempotent). No sudo, no network. Links point back into this repo, so
# `git pull` updates every agent at once.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILLS_SRC="$REPO/skills"
FORCE=0
COMMANDS=ask

usage() {
  cat <<'USAGE'
Usage: ./install.sh [--force] [--yes|--no-commands] [--uninstall]

  --force        Move pre-existing real skill dirs/files aside before linking.
  --yes          Link Claude Code slash commands without prompting.
  --no-commands  Do not link Claude Code slash commands.
  --uninstall    Remove every symlink this installer created (links that point
                 into this repo) from all agent homes, then exit.

Notes on agent homes: skills are always linked into the canonical ~/.agents/skills/.
They are also mirrored into ~/.claude, ~/.codex, ~/.gemini, ~/.cursor, ~/.kilocode and
~/.kimi when those directories already exist — but whether an agent AUTO-LOADS from
its directory varies by agent and version. If yours doesn't, point it at the SKILL.md
files in ~/.agents/skills/ directly.
USAGE
}

UNINSTALL=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --force) FORCE=1 ;;
    --yes)
      if [ "$COMMANDS" = no ]; then echo "ERROR: --yes and --no-commands are mutually exclusive" >&2; usage >&2; exit 2; fi
      COMMANDS=yes ;;
    --no-commands)
      if [ "$COMMANDS" = yes ]; then echo "ERROR: --yes and --no-commands are mutually exclusive" >&2; usage >&2; exit 2; fi
      COMMANDS=no ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

SKILLS=()
while IFS= read -r skill_dir; do
  SKILLS+=("$(basename "$skill_dir")")
done < <(find "$SKILLS_SRC" -mindepth 1 -maxdepth 1 -type d -name '*' | sort)

# Validate the complete source payload before touching any agent home. This keeps a
# partially restored skill from being advertised as installable and makes a failed
# install side-effect free with respect to destination links.
validate_skill_payload() {
  local skill_dir="$1"
  local skill_name
  local skill_file
  local contract_file
  local ref
  local valid=0

  skill_name="$(basename "$skill_dir")"
  skill_file="$skill_dir/SKILL.md"
  contract_file="$skill_dir/contract.json"

  if [ ! -s "$skill_file" ]; then
    echo "ERROR: $skill_name is missing a non-empty SKILL.md" >&2
    valid=1
  elif [ "$(awk 'NR==1 && $0!="---" {exit} NR>1 && $0=="---" {exit} NR>1 && /^name:/ {sub(/^name:[ \t]*/, ""); sub(/[ \t\r]+$/, ""); print; exit}' "$skill_file")" != "$skill_name" ]; then
    echo "ERROR: $skill_name SKILL.md frontmatter name does not match the directory" >&2
    valid=1
  fi

  if [ ! -s "$contract_file" ]; then
    echo "ERROR: $skill_name is missing a non-empty contract.json" >&2
    valid=1
  elif ! node --input-type=module -e 'import { readFileSync } from "node:fs"; import { pathToFileURL } from "node:url"; const [repo, path, expected] = process.argv.slice(1); const { validateSkillContract } = await import(pathToFileURL(`${repo}/tools/contracts/validate.mjs`)); const manifest = JSON.parse(readFileSync(`${repo}/skills.json`, "utf8")); const contract = JSON.parse(readFileSync(path, "utf8")); const knownSkills = new Set(manifest.skills.map(({ name }) => name)); const errors = validateSkillContract(contract, { knownSkills }); if (contract.skill !== expected || errors.length) process.exit(1);' "$REPO" "$contract_file" "$skill_name" >/dev/null 2>&1; then
    echo "ERROR: $skill_name contract.json is invalid, incomplete, or names a different skill" >&2
    valid=1
  fi

  while IFS= read -r ref; do
    [ -n "$ref" ] || continue
    case "/$ref/" in
      */../*) echo "ERROR: $skill_name SKILL.md reference escapes the skill directory: $ref" >&2; valid=1; continue ;;
    esac
    if [ ! -f "$skill_dir/$ref" ]; then
      echo "ERROR: $skill_name SKILL.md references missing $ref" >&2
      valid=1
    fi
  done < <(grep -oE '(assets|references)/[A-Za-z0-9._/-]+' "$skill_file" | sort -u || true)

  return "$valid"
}

preflight_sources() {
  local skill_dir
  local failures=0

  if [ "${#SKILLS[@]}" -eq 0 ]; then
    echo "ERROR: no skill directories found under $SKILLS_SRC" >&2
    return 1
  fi

  for skill_dir in "$SKILLS_SRC"/*; do
    [ -d "$skill_dir" ] || continue
    if ! validate_skill_payload "$skill_dir"; then
      failures=1
    fi
  done

  # Exact inventory: skills.json must list every skill directory and nothing else.
  if ! node --input-type=module -e 'import { readFileSync, readdirSync } from "node:fs"; const [repo] = process.argv.slice(1); let m; try { m = JSON.parse(readFileSync(`${repo}/skills.json`, "utf8")); } catch (e) { console.error(`ERROR: skills.json is missing or not valid JSON`); process.exit(1); } const listed = Array.isArray(m.skills) ? m.skills.map((x) => x && x.name) : []; const dirs = readdirSync(`${repo}/skills`, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); let bad = !listed.length || new Set(listed).size !== listed.length; for (const n of listed) if (!dirs.includes(n)) { console.error(`ERROR: skills.json lists ${n} but skills/${n}/ is missing`); bad = true; } for (const d of dirs) if (!listed.includes(d)) { console.error(`ERROR: skills/${d}/ is not listed in skills.json`); bad = true; } process.exit(bad ? 1 : 0);' "$REPO"; then
    failures=1
  fi
  if ! compgen -G "$REPO/commands/*.md" >/dev/null; then
    echo "ERROR: commands/ has no slash-command .md files" >&2
    failures=1
  fi

  if [ "$failures" -ne 0 ]; then
    echo "ERROR: source preflight failed; no skill links were changed" >&2
    return 1
  fi
}

# Agent homes that use a ~/<home>/skills/ convention.
# ~/.agents is canonical because the slash commands load from that path.
HOMES=(.claude .codex .gemini .cursor .kilocode .kimi)

uninstall_all() {
  local removed=0
  for h in .agents "${HOMES[@]}"; do
    local sk="$HOME/$h/skills"
    [ -d "$sk" ] || continue
    for link in "$sk"/*; do
      [ -L "$link" ] || continue
      case "$(readlink "$link")" in
        "$SKILLS_SRC"/*) rm "$link"; removed=$((removed+1)) ;;
      esac
    done
  done
  local cmds="$HOME/.claude/commands"
  if [ -d "$cmds" ]; then
    for link in "$cmds"/*.md; do
      [ -L "$link" ] || continue
      case "$(readlink "$link")" in
        "$REPO/commands/"*) rm "$link"; removed=$((removed+1)) ;;
      esac
    done
  fi
  echo "Removed $removed tastecheck symlinks."
}

if [ "$UNINSTALL" = 1 ]; then
  uninstall_all
  exit 0
fi

preflight_sources

# Decide the slash-command question before anything changes, so the full plan is known.
if [ -d "$HOME/.claude" ] && [ "$COMMANDS" = ask ]; then
  read -r -p $'\nLink slash commands into ~/.claude/commands/ (Claude Code)? [y/N] ' ans || ans=n
  [[ "${ans:-n}" =~ ^[Yy]$ ]] && COMMANDS=yes || COMMANDS=no
fi

INSTALL_HOMES=(.agents)
for h in "${HOMES[@]}"; do
  [ -d "$HOME/$h" ] && INSTALL_HOMES+=("$h")
done
COMMAND_FILES=()
if [ -d "$HOME/.claude" ] && [ "$COMMANDS" = yes ]; then
  for cmd in "$REPO/commands/"*.md; do
    [ -f "$cmd" ] && COMMAND_FILES+=("$cmd")
  done
fi

# Plan: classify every destination before touching any of them. A real file/dir, or a symlink
# that points somewhere this installer did not create, is a conflict unless --force.
plan_conflict() {
  local src="$1" dest="$2" root="$3" target
  if [ -L "$dest" ]; then
    target="$(readlink "$dest")"
    [ "$target" = "$src" ] && [ -e "$dest" ] && return 0
    case "$target" in "$root"/*) return 0 ;; esac
    [ -e "$dest" ] || return 0   # dangling: nobody's
    [ "$FORCE" = 1 ] && return 0
    printf 'ERROR: %s is a symlink to %s, which this installer did not create.\n       Move it aside, or rerun with --force to create a timestamped backup.\n' "$dest" "$target" >&2
    return 1
  fi
  if [ -e "$dest" ] && [ "$FORCE" != 1 ]; then
    cat >&2 <<ERROR
ERROR: $dest already exists and is not a symlink.
       Move it aside, or rerun with --force to create a timestamped backup.
ERROR
    return 1
  fi
  return 0
}
for h in "${INSTALL_HOMES[@]}"; do
  for s in "${SKILLS[@]}"; do
    plan_conflict "$SKILLS_SRC/$s" "$HOME/$h/skills/$s" "$SKILLS_SRC" || exit 1
  done
done
for cmd in "${COMMAND_FILES[@]}"; do
  plan_conflict "$cmd" "$HOME/.claude/commands/$(basename "$cmd")" "$REPO/commands" || exit 1
done

echo "tastecheck installer"
echo "repo: $REPO"
echo

backup_name() {
  local base="$1.backup.$(date +%Y%m%d%H%M%S)" n i=1
  n="$base"
  while [ -e "$n" ] || [ -L "$n" ]; do n="$base.$i"; i=$((i+1)); done
  printf '%s' "$n"
}

link_skill() {
  local src="$1"
  local dest="$2"
  local root="$3"
  local backup target

  if [ -L "$dest" ]; then
    target="$(readlink "$dest")"
    if [ "$target" = "$src" ] && [ -e "$dest" ]; then return 0; fi
    case "$target" in
      "$root"/*) rm "$dest" ;;
      *)
        if [ -e "$dest" ]; then
          backup="$(backup_name "$dest")"
          mv "$dest" "$backup"
          echo "    moved existing $(basename "$dest") to $backup"
        else
          rm "$dest"
        fi ;;
    esac
  elif [ -e "$dest" ]; then
    backup="$(backup_name "$dest")"
    mv "$dest" "$backup"
    echo "    moved existing $(basename "$dest") to $backup"
  fi

  ln -s "$src" "$dest"

  if [ ! -L "$dest" ] || [ "$(readlink "$dest")" != "$src" ]; then
    echo "ERROR: failed to link $dest -> $src" >&2
    return 1
  fi
}

install_home() {
  local h="$1"
  local home="$HOME/$h"
  mkdir -p "$home/skills"

  for s in "${SKILLS[@]}"; do
    link_skill "$SKILLS_SRC/$s" "$home/skills/$s" "$SKILLS_SRC"
  done

  echo "  linked ${#SKILLS[@]} skills into ~/$h/skills/"
}

for h in "${INSTALL_HOMES[@]}"; do
  install_home "$h"
done

if [ "${#INSTALL_HOMES[@]}" = 1 ]; then
  echo "  No detected agent-specific home found (.claude/.codex/.gemini/.cursor/.kilocode/.kimi)."
  echo "  Canonical skills are available at ~/.agents/skills/."
fi

# Optional: Claude Code slash commands (decided above)
if [ "${#COMMAND_FILES[@]}" -gt 0 ]; then
  mkdir -p "$HOME/.claude/commands"
  for cmd in "${COMMAND_FILES[@]}"; do
    link_skill "$cmd" "$HOME/.claude/commands/$(basename "$cmd")" "$REPO/commands"
  done
  echo "  linked ${#COMMAND_FILES[@]} Claude Code slash commands into ~/.claude/commands/ (git pull updates them)"
fi

echo
echo "Done. Canonical skills: ~/.agents/skills/"
echo "Verify: test -L ~/.agents/skills/theming && test -L ~/.agents/skills/web-typography"
