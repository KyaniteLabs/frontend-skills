#!/usr/bin/env node
/**
 * Correctness/invariant gate for deterministic tastecheck-pass scenarios.
 *
 * This lane does not ask a deterministic gate to beat its baseline. It checks
 * that every run preserves the canonical verdict and ledger while allowing the
 * readable presentation architecture to vary.
 */

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
}

function signature(evidence) {
  return JSON.stringify(stable({
    verdict: evidence?.verdict,
    ledger_ids: [...(evidence?.ledger_ids ?? [])].sort(),
    canonical_facts: evidence?.canonical_facts ?? null,
  }));
}

export function evaluateTastecheckGate(attempts, contract) {
  const errors = [];
  if (!Array.isArray(attempts) || attempts.length !== 3) errors.push("deterministic gate requires exactly three current runs");
  if (!contract || typeof contract !== "object") errors.push("deterministic gate contract is required");
  const expectedVerdict = contract?.expected_verdict;
  const expectedLedger = Array.isArray(contract?.required_ledger_ids) ? [...contract.required_ledger_ids].sort() : [];
  const requiredEvidence = Array.isArray(contract?.required_evidence_fields) ? contract.required_evidence_fields : [];
  const preferenceLiftRequired = contract?.preference_lift_required;
  if (typeof expectedVerdict !== "string" || !expectedVerdict) errors.push("deterministic gate expected_verdict is required");
  if (expectedLedger.length === 0) errors.push("deterministic gate required_ledger_ids must be non-empty");
  if (requiredEvidence.length === 0) errors.push("deterministic gate required_evidence_fields must be non-empty");
  if (typeof preferenceLiftRequired !== "boolean") errors.push("deterministic gate preference_lift_required must be an explicit boolean");
  const list = Array.isArray(attempts) ? attempts : [];
  // P1-13: three runs means three DIFFERENT scheduled runs; a repeated receipt is one run.
  const runKeys = list.map((attempt) => attempt?.run_id ?? null);
  const seedKeys = list.map((attempt) => attempt?.seed ?? attempt?.requested_seed ?? null);
  if (runKeys.some((key) => key !== null)) {
    if (runKeys.some((key) => typeof key !== "string" || !key)) errors.push("every deterministic gate run needs a non-empty run_id when any run has one");
    else if (new Set(runKeys).size !== runKeys.length) errors.push("deterministic gate runs must have distinct run_id values");
  }
  if (seedKeys.some((key) => key === null || key === undefined || key === "")) errors.push("every deterministic gate run needs a seed");
  else if (new Set(seedKeys.map(String)).size !== seedKeys.length) errors.push("deterministic gate runs must have distinct seeds");
  const requiredAssertions = Array.isArray(contract?.required_assertion_ids) ? [...contract.required_assertion_ids].sort() : null;
  if (contract && contract.required_assertion_ids !== undefined && (!requiredAssertions || requiredAssertions.length === 0)) errors.push("deterministic gate required_assertion_ids must be a non-empty array when present");
  const checked = list.map((attempt, index) => {
    const evidence = attempt?.gate_evidence;
    if (!evidence || evidence.verdict !== expectedVerdict) errors.push(`seed${attempt?.seed ?? index}: canonical verdict mismatch`);
    if (!evidence?.canonical_facts || typeof evidence.canonical_facts !== "object" || Array.isArray(evidence.canonical_facts)) errors.push(`seed${attempt?.seed ?? index}: canonical facts are required`);
    const ledgerRaw = evidence?.ledger_ids;
    if (ledgerRaw !== undefined && !Array.isArray(ledgerRaw)) errors.push(`seed${attempt?.seed ?? index}: ledger_ids must be an array`);
    const ledger = (Array.isArray(ledgerRaw) ? [...ledgerRaw] : []).sort();
    if (JSON.stringify(ledger) !== JSON.stringify(expectedLedger)) errors.push(`seed${attempt?.seed ?? index}: canonical ledger IDs mismatch`);
    const assertions = attempt?.assertions_result;
    if (!Array.isArray(assertions) || assertions.length === 0 || assertions.some((item) => !item || typeof item !== "object" || item.met !== true)) errors.push(`seed${attempt?.seed ?? index}: assertions are not all met`);
    else if (requiredAssertions) {
      const ids = assertions.map((item) => item.id);
      if (ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length || JSON.stringify([...ids].sort()) !== JSON.stringify(requiredAssertions)) errors.push(`seed${attempt?.seed ?? index}: assertion ids must be exactly ${requiredAssertions.join(", ")}`);
    }
    const present = attempt?.evidence_fields_present;
    if (present !== undefined && (present === null || typeof present !== "object" || Array.isArray(present))) errors.push(`seed${attempt?.seed ?? index}: evidence_fields_present must be an object`);
    for (const field of requiredEvidence) if (present?.[field] !== true) errors.push(`seed${attempt?.seed ?? index}: missing evidence field ${field}`);
    return { run_id: attempt?.run_id ?? null, seed: attempt?.seed ?? attempt?.requested_seed ?? null, signature: signature(evidence), presentation_architecture: evidence?.presentation_architecture ?? null };
  });
  const signatures = new Set(checked.map((item) => item.signature));
  if (signatures.size > 1) errors.push("canonical verdict, ledger, or facts changed across runs");
  if (contract?.canonical_facts !== undefined) {
    const pinned = JSON.stringify(stable(contract.canonical_facts));
    for (const [index, attempt] of list.entries()) if (JSON.stringify(stable(attempt?.gate_evidence?.canonical_facts ?? null)) !== pinned) errors.push(`seed${attempt?.seed ?? index}: canonical facts differ from the pinned contract facts`);
  }
  const pass = errors.length === 0;
  return {
    schema_version: 1,
    evaluator: "tastecheck-deterministic-gate",
    expected_verdict: expectedVerdict,
    required_ledger_ids: expectedLedger,
    runs: checked,
    canonical_invariants_preserved: pass,
    preference_lift_required: preferenceLiftRequired,
    diversity_required: false,
    release_eligible: pass,
    verdict: pass ? "correct-and-invariant" : "blocked",
    errors,
    notes: pass ? "Presentation architecture may vary; canonical gate facts remain invariant." : "Deterministic gate failed closed on correctness or invariant preservation.",
  };
}
