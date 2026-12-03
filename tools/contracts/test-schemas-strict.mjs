#!/usr/bin/env node
// Every JSON Schema under contracts/ must compile under Ajv strict mode with its declared draft,
// with the full offline schema registry (keyed by $id) available for cross-references.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv07 from "ajv";
import Ajv2020 from "ajv/dist/2020.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith(".schema.json")) files.push(p); } };
walk(join(root, "contracts"));
for (const extra of ["skills/tastecheck-pass/assets/release-gate.schema.json", "skills/tastecheck-pass/assets/release-ledger.schema.json", "skills/tastecheck-pass/assets/check-catalog.schema.json"]) files.push(join(root, extra));
const schemas = files.map((f) => ({ f, s: JSON.parse(readFileSync(f, "utf8")) }));
const make = (draft) => {
  const ajv = draft === "2020" ? new Ajv2020({ strict: true, allErrors: true }) : new Ajv07({ strict: true, allErrors: true });
  ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/);
  for (const { s } of schemas) {
    const is2020 = String(s.$schema || "").includes("2020-12");
    if (s.$id && (draft === "2020") === is2020) { try { ajv.addSchema(s); } catch { /* duplicate or invalid: reported below */ } }
  }
  return ajv;
};
const ajvs = { "2020": make("2020"), "07": make("07") };
const failures = [];
for (const { f, s } of schemas) {
  const draft = String(s.$schema || "").includes("2020-12") ? "2020" : "07";
  try { s.$id ? ajvs[draft].getSchema(s.$id) || ajvs[draft].compile(s) : ajvs[draft].compile(s); if (s.$id && !ajvs[draft].getSchema(s.$id)) throw new Error("not registered"); }
  catch (e) { failures.push(`${relative(root, f)}: ${e.message}`); }
}
if (failures.length) { console.error(`strict schema compile FAILED:\n  ${failures.join("\n  ")}`); process.exit(1); }
console.log(`strict schema compile: ${schemas.length} schemas compiled under Ajv strict mode`);
