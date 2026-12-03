#!/usr/bin/env bash
# Formal verification runner for verification/lean.
#
#   bash verification/lean/verify.sh            # verify (CI / maintainer)
#   bash verification/lean/verify.sh --update   # regenerate policy-vectors.json
#   bash verification/lean/verify.sh --no-js    # skip the Node conformance test
#
# Steps: lake build (zero warnings) -> forbidden-escape scan -> theorem/axiom-audit
# coverage -> #print axioms audit -> exportPolicy freshness -> JS conformance.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
cd "$HERE"

UPDATE=0
RUN_JS=1
for arg in "$@"; do
  case "$arg" in
    --update) UPDATE=1 ;;
    --no-js) RUN_JS=0 ;;
    *) echo "verify.sh: unknown argument: $arg" >&2; exit 2 ;;
  esac
done

if [[ -n "${LAKE:-}" ]]; then :;
elif command -v lake >/dev/null 2>&1; then LAKE="$(command -v lake)";
elif [[ -x "$HOME/.elan/bin/lake" ]]; then LAKE="$HOME/.elan/bin/lake";
else echo "verify.sh: lake not found (install elan; toolchain pinned in lean-toolchain)" >&2; exit 2; fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
step() { echo "==> $*"; }

step "toolchain: $(cat lean-toolchain)"
"$LAKE" --version

step "lake build"
if ! "$LAKE" build >"$TMP/build.log" 2>&1; then cat "$TMP/build.log"; fail "lake build failed"; fi
if grep -Eiq "warning|error|sorry" "$TMP/build.log"; then
  cat "$TMP/build.log"; fail "lake build emitted warnings/errors (zero-warning policy)"
fi
tail -n 1 "$TMP/build.log"

step "forbidden proof escapes"
SOURCES=(TasteCheck.lean Main.lean TasteCheck/*.lean)
if grep -nE '\b(sorry|admit|native_decide|implemented_by|unsafe|extern)\b|^[[:space:]]*(axiom|opaque)[[:space:]]|ofReduceBool|debug\.skipKernelTC' "${SOURCES[@]}"; then
  fail "forbidden escape hatch found in Lean sources"
fi
echo "none"

step "theorem coverage of TasteCheck/AxiomAudit.lean"
: >"$TMP/declared"
for mod in Gate Color Geometry Latch EvalIntegrity; do
  ns="$(grep -m1 -E '^namespace ' "TasteCheck/$mod.lean" | awk '{print $2}')"
  grep -E '^theorem ' "TasteCheck/$mod.lean" | awk -v ns="$ns" '{print ns "." $2}' >>"$TMP/declared"
done
sort -o "$TMP/declared" "$TMP/declared"
grep -E '^#print axioms ' TasteCheck/AxiomAudit.lean | awk '{print $3}' | sort >"$TMP/audited"
if ! diff -u "$TMP/declared" "$TMP/audited"; then fail "AxiomAudit.lean does not list exactly the declared theorems"; fi
if [[ -n "$(uniq -d "$TMP/declared")" ]]; then fail "duplicate theorem names"; fi
if grep -nE '^(lemma|instance .* := by|example)' TasteCheck/Gate.lean TasteCheck/Color.lean TasteCheck/Geometry.lean TasteCheck/Latch.lean TasteCheck/EvalIntegrity.lean; then
  fail "unaudited proof declarations (lemma/example) found; declare them as theorem"
fi
THEOREMS="$(wc -l <"$TMP/declared" | tr -d ' ')"
echo "$THEOREMS theorems declared and audited"

step "#print axioms audit"
"$LAKE" env lean TasteCheck/AxiomAudit.lean >"$TMP/axioms.log" 2>&1 || { cat "$TMP/axioms.log"; fail "axiom audit did not compile"; }
AUDITED="$(grep -cE "depends on axioms|does not depend on any axioms" "$TMP/axioms.log" || true)"
[[ "$AUDITED" == "$THEOREMS" ]] || { cat "$TMP/axioms.log"; fail "axiom audit reported $AUDITED of $THEOREMS theorems"; }
BAD="$(grep -E "depends on axioms" "$TMP/axioms.log" | sed -E 's/.*depends on axioms: \[(.*)\].*/\1/' | tr ',' '\n' | sed 's/^ *//;s/ *$//' | grep -vxE 'propext|Quot\.sound|Classical\.choice' || true)"
if [[ -n "$BAD" ]]; then grep -E "depends on axioms" "$TMP/axioms.log" | grep -E "$(echo "$BAD" | sort -u | paste -sd'|' | sed 's/\./\\./g')" >&2 || true; fail "non-standard axioms: $(echo "$BAD" | sort -u | paste -sd' ')"; fi
grep -E "depends on axioms|does not depend" "$TMP/axioms.log" | sed -E "s/^[^']*'[^']*' //" | sort | uniq -c
echo "axioms used: $(grep -E "depends on axioms" "$TMP/axioms.log" | sed -E 's/.*\[(.*)\].*/\1/' | tr ',' '\n' | sed 's/^ *//' | sort -u | paste -sd' ')"

step "exportPolicy freshness"
"$LAKE" exe exportPolicy "$TMP/policy-vectors.json" >/dev/null
"$LAKE" exe exportPolicy "$TMP/policy-vectors.again.json" >/dev/null
cmp -s "$TMP/policy-vectors.json" "$TMP/policy-vectors.again.json" || fail "exportPolicy is not deterministic"
if [[ "$UPDATE" == 1 ]]; then
  cp "$TMP/policy-vectors.json" policy-vectors.json
  echo "updated policy-vectors.json"
elif [[ ! -f policy-vectors.json ]]; then
  fail "policy-vectors.json missing; run verify.sh --update and commit it"
elif ! cmp -s "$TMP/policy-vectors.json" policy-vectors.json; then
  diff -u policy-vectors.json "$TMP/policy-vectors.json" | head -40 >&2 || true
  fail "policy-vectors.json is stale; run verify.sh --update and commit it"
fi
SHA="$(sha256sum policy-vectors.json | awk '{print $1}')"
echo "policy-vectors.json sha256 $SHA (fresh)"

if [[ "$RUN_JS" == 1 ]]; then
  step "JS conformance (tools/test/test-lean-conformance.mjs)"
  if command -v node >/dev/null 2>&1; then
    node "$REPO/tools/test/test-lean-conformance.mjs"
  else
    fail "node not found; pass --no-js to skip the conformance step explicitly"
  fi
fi

echo "OK: $THEOREMS theorems, zero sorry, standard axioms only, policy $SHA"
