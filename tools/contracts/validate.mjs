export const CANONICAL_EVIDENCE = ["status", "reason", "remediation", "evidence", "provenance"];
const REQUIRED = ["schema_version", "skill", "class", "trigger", "exclusions", "inputs", "outputs", "stop_conditions", "handoff", "self_check_shape", "required_evidence_fields"];
const CLASSES = new Set(["generative", "repair", "gate"]);
const SELF_CHECKS = new Set(["checklist_with_evidence", "table_with_evidence", "ledger_with_verdict"]);

function nonemptyStrings(value, label, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${label} must be a nonempty array`);
    return;
  }
  if (value.some((item) => typeof item !== "string" || !item.trim())) errors.push(`${label} must contain nonempty strings`);
}

/* Mirrors contracts/v1/skill-contract.schema.json exactly (additionalProperties: false at
   every level, string-only array items), and only own properties count: a required field
   inherited from a prototype is missing. */
const own = (value, key) => value !== null && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, key);
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ALLOWED = {
  "": new Set([...REQUIRED, "context_budget", "notes", "resources"]),
  resources: new Set(["required", "optional"]),
  context_budget: new Set(["skill_md_max_tokens", "resource_max_tokens"]),
  trigger: new Set(["positive", "negative", "adjacent_skills"]),
  inputs: new Set(["required", "optional"]),
  outputs: new Set(["primary", "artifacts", "handoff_fields"]),
  handoff: new Set(["receives_from", "sends_to"]),
};
function unknownKeys(value, path, errors) {
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) if (!ALLOWED[path].has(key)) errors.push(`${path ? `${path}.` : ""}${key} is not an allowed property`);
}
function stringArray(value, label, errors) {
  if (!Array.isArray(value)) { errors.push(`${label} must be an array`); return; }
  if (value.some((item) => typeof item !== "string")) errors.push(`${label} must contain only strings`);
}

export function validateSkillContract(contract, { knownSkills = new Set() } = {}) {
  const errors = [];
  if (!isPlainObject(contract)) return ["contract must be an object"];
  for (const key of REQUIRED) if (!own(contract, key)) errors.push(`missing required property ${key}`);
  unknownKeys(contract, "", errors);
  for (const key of ["trigger", "inputs", "outputs", "handoff", "context_budget", "resources"]) if (own(contract, key)) unknownKeys(contract[key], key, errors);
  if (own(contract, "resources")) {
    if (!isPlainObject(contract.resources) || !own(contract.resources, "required") || !own(contract.resources, "optional")) errors.push("resources.required and resources.optional are required");
    else for (const key of ["required", "optional"]) { stringArray(contract.resources[key], `resources.${key}`, errors); if (Array.isArray(contract.resources[key]) && contract.resources[key].some((x) => typeof x === "string" && (!x || x.split("/").includes("..")))) errors.push(`resources.${key} entries must be non-empty skill-relative paths`); }
  }
  if (own(contract, "notes") && typeof contract.notes !== "string") errors.push("notes must be a string");
  if (own(contract, "context_budget")) {
    if (!isPlainObject(contract.context_budget)) errors.push("context_budget must be an object");
    else for (const key of ["skill_md_max_tokens", "resource_max_tokens"]) if (own(contract.context_budget, key) && !Number.isInteger(contract.context_budget[key])) errors.push(`context_budget.${key} must be an integer`);
  }
  if (isPlainObject(contract.trigger) && own(contract.trigger, "adjacent_skills")) stringArray(contract.trigger.adjacent_skills, "trigger.adjacent_skills", errors);
  if (isPlainObject(contract.inputs)) { if (own(contract.inputs, "required")) stringArray(contract.inputs.required, "inputs.required", errors); if (own(contract.inputs, "optional")) stringArray(contract.inputs.optional, "inputs.optional", errors); }
  if (isPlainObject(contract.outputs)) for (const key of ["artifacts", "handoff_fields"]) if (own(contract.outputs, key)) stringArray(contract.outputs[key], `outputs.${key}`, errors);
  if (isPlainObject(contract.handoff)) for (const key of ["receives_from", "sends_to"]) if (own(contract.handoff, key)) stringArray(contract.handoff[key], `handoff.${key}`, errors);
  if (contract.schema_version !== 1) errors.push("schema_version must be 1");
  if (typeof contract.skill !== "string" || !contract.skill.trim()) errors.push("skill must be a nonempty string");
  if (knownSkills.size && !knownSkills.has(contract.skill)) errors.push(`skill is not in the known skill inventory: ${contract.skill}`);
  if (!CLASSES.has(contract.class)) errors.push(`class must be one of ${[...CLASSES].join(", ")}`);
  if (!isPlainObject(contract.trigger)) errors.push("trigger must be an object");
  else {
    nonemptyStrings(contract.trigger.positive, "trigger.positive", errors);
    nonemptyStrings(contract.trigger.negative, "trigger.negative", errors);
  }
  nonemptyStrings(contract.exclusions, "exclusions", errors);
  nonemptyStrings(contract.stop_conditions, "stop_conditions", errors);
  if (!isPlainObject(contract.inputs) || !own(contract.inputs, "required") || !own(contract.inputs, "optional") || !Array.isArray(contract.inputs.required) || !Array.isArray(contract.inputs.optional)) errors.push("inputs.required and inputs.optional must be arrays");
  if (!isPlainObject(contract.outputs) || !own(contract.outputs, "primary") || typeof contract.outputs.primary !== "string" || !contract.outputs.primary.trim()) errors.push("outputs.primary must be a nonempty string");
  if (!isPlainObject(contract.handoff) || !own(contract.handoff, "receives_from") || !own(contract.handoff, "sends_to") || !Array.isArray(contract.handoff.receives_from) || !Array.isArray(contract.handoff.sends_to)) errors.push("handoff.receives_from and handoff.sends_to must be arrays");
  if (!SELF_CHECKS.has(contract.self_check_shape)) errors.push(`self_check_shape must be one of ${[...SELF_CHECKS].join(", ")}`);
  if (JSON.stringify(contract.required_evidence_fields) !== JSON.stringify(CANONICAL_EVIDENCE)) errors.push(`required_evidence_fields must be exactly ${CANONICAL_EVIDENCE.join(", ")}`);
  return errors;
}
