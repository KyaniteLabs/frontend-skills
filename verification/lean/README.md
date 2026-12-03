# TasteCheck formal verification (Lean 4)

Pure Lean 4.36.0 core: no Mathlib and no other dependencies. A clean `lake build` takes about 25 s.

| Module | What it proves |
| --- | --- |
| `TasteCheck/Gate.lean` | Fail-closed release gate. Covers `ship_iff`, missing, duplicate, unknown-status and stray rows leading to HOLD, `optional_na_sound`, `add_blocker_holds`, `degrade_no_promotion` and `profile_cannot_change_objective`. |
| `TasteCheck/Color.lean` | Kernel-certified sRGB transfer enclosures for all 256 codes. Covers contrast bounds 1..21, symmetry, white/black = 21, pass/fail soundness with no upward rounding, compositing bounds and the theme contrast matrix. |
| `TasteCheck/Geometry.lean` | Concentric radius and the non-pinching invariant, spacing monotonicity and 3/2 separation, `clamp()` 200%-zoom safety and non-inversion, affine tick soundness, clip-chain antitonicity and WCAG 2.5.8 target size. |
| `TasteCheck/Latch.lean` | Hermes outcome FSM, a counterexample to the shipped ERROR latch bug, and the fixed latch, which only SHIP or HOLD can clear. |
| `TasteCheck/EvalIntegrity.lean` | Blinding bijection, protocol-digest admission binding, paired-lift label-swap antisymmetry, the hard-regression veto and the exact 0.60 / -0.25 thresholds. |

`lake exe exportPolicy` writes `policy-vectors.json`, the kernel-backed boundary vectors. `tools/test/test-lean-conformance.mjs` checks the shipped JavaScript against those vectors.

```sh
bash verification/lean/verify.sh            # build, escape scan, axiom audit, freshness, JS conformance
bash verification/lean/verify.sh --update   # regenerate policy-vectors.json after a model change
```

`verify.sh` fails in any of these cases:

* the build emits any warning
* a source contains `sorry`, `admit`, `native_decide`, `axiom` or a similar escape
* a theorem is missing from `TasteCheck/AxiomAudit.lean`
* a theorem depends on an axiom other than `propext`, `Quot.sound` or `Classical.choice`
* `policy-vectors.json` is stale or non-deterministic
* the JavaScript disagrees with the vectors outside the pinned divergences

The theorems are about the models. The models correspond to the JS and Python sources by inspection, and the differential test checks that correspondence.
