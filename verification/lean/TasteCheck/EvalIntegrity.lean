/-!
# Evaluation integrity: blinding, protocol admission, paired lift

* Blinded randomisation (`mask`/`unmask`) is a bijection per slot and over a schedule;
  a swap bit derived from public identifiers lets the judge unmask exactly
  (ported from `audit-reports/astra-tastecheck-models.lean` §3).
* Synthesis and public claims are bound to the admitted protocol digest.
* Paired lift (`tools/evals/evaluators/paired-lift.mjs`, `synthesizePairedJudgments`):
  exact thresholds (mean ≥ 0.60, per-dimension mean < −0.25, ≥ 2 of 3 preferences),
  hard-regression veto, label-swap antisymmetry and abstention neutrality.
-/
namespace TasteCheck.EvalIntegrity

/-! ## Blinded randomisation -/

/-- Arm order shown to a judge; `swap = true` shows the candidate first. -/
def mask {α : Type} (base cand : α) (swap : Bool) : α × α := if swap then (cand, base) else (base, cand)
def unmask {α : Type} (p : α × α) (swap : Bool) : α × α := if swap then (p.2, p.1) else p

theorem unmask_mask {α : Type} (b c : α) (s : Bool) : unmask (mask b c s) s = (b, c) := by
  cases s <;> rfl

theorem mask_unmask {α : Type} (p : α × α) (s : Bool) : mask (unmask p s).1 (unmask p s).2 s = p := by
  cases s <;> rfl

theorem mask_injective {α : Type} (b c b' c' : α) (s : Bool) (h : mask b c s = mask b' c' s) :
    b = b' ∧ c = c' := by
  have := congrArg (unmask · s) h
  simp only [unmask_mask, Prod.mk.injEq] at this
  exact this

/-- If the swap bit is any function of identifiers the judge can see, the judge recovers
    arm identity exactly (the full19 public-order defect). -/
theorem public_order_unmasks {α : Type} (f : Nat → Bool) (pubId : Nat) (b c : α) :
    unmask (mask b c (f pubId)) (f pubId) = (b, c) := unmask_mask b c (f pubId)

def maskAll {α : Type} : List (α × α) → List Bool → List (α × α)
  | (b, c) :: ps, s :: ss => mask b c s :: maskAll ps ss
  | _, _ => []

def unmaskAll {α : Type} : List (α × α) → List Bool → List (α × α)
  | p :: ps, s :: ss => unmask p s :: unmaskAll ps ss
  | _, _ => []

/-- A whole blinded schedule is recovered exactly by its private key. -/
theorem schedule_bijection {α : Type} (ps : List (α × α)) (ss : List Bool) (h : ps.length = ss.length) :
    unmaskAll (maskAll ps ss) ss = ps := by
  induction ps generalizing ss with
  | nil => cases ss <;> rfl
  | cons p ps ih =>
    cases ss with
    | nil => simp at h
    | cons s ss =>
      obtain ⟨b, c⟩ := p
      simp only [maskAll, unmaskAll, unmask_mask]
      rw [ih ss (by simpa using h)]

/-! ## Protocol-digest admission -/

/-- Synthesis guarded by the admitted protocol digest (fixed). -/
def synthFixed (digest : Nat → Nat) (admitted p : Nat) : Option Nat :=
  if digest p = admitted then some p else none

/-- As shipped (`synthesis.mjs`): any protocol object is scored. -/
def synthCurrent (_digest : Nat → Nat) (_admitted p : Nat) : Option Nat := some p

theorem fixed_rejects_foreign (d : Nat → Nat) (a p : Nat) (h : d p ≠ a) : synthFixed d a p = none := by
  simp [synthFixed, h]

theorem current_accepts_foreign : ∃ d a p, d p ≠ a ∧ synthCurrent d a p ≠ none :=
  ⟨id, 0, 1, by decide, by simp [synthCurrent]⟩

theorem synth_fixed_iff (d : Nat → Nat) (a p q : Nat) : synthFixed d a p = some q ↔ d p = a ∧ q = p := by
  unfold synthFixed
  split <;> simp_all [eq_comm]

/-- A public claim is a projection of an admitted synthesis only. -/
def publicClaim (d : Nat → Nat) (a p : Nat) (score : Nat → Int) : Option Int :=
  (synthFixed d a p).map score

theorem claim_requires_admission (d : Nat → Nat) (a p : Nat) (score : Nat → Int) (v : Int)
    (h : publicClaim d a p score = some v) : d p = a ∧ v = score p := by
  unfold publicClaim at h
  cases hs : synthFixed d a p with
  | none => simp [hs] at h
  | some q =>
    obtain ⟨hd, rfl⟩ := (synth_fixed_iff d a p q).1 hs
    simp [hs] at h
    exact ⟨hd, h.symm⟩

/-! ## Paired lift -/

inductive Label | A | B
  deriving DecidableEq, Repr

def Label.other : Label → Label
  | .A => .B
  | .B => .A

inductive Pref | A | B | tie
  deriving DecidableEq, Repr

def Label.toPref : Label → Pref
  | .A => .A
  | .B => .B

structure Judgment where
  scoresA : List Int
  scoresB : List Int
  pref : Pref
  /-- candidates carrying a safety / accessibility / contract regression flag -/
  hardFlags : List Label
  deriving DecidableEq, Repr

def Judgment.scores (j : Judgment) : Label → List Int
  | .A => j.scoresA
  | .B => j.scoresB

def dimDelta (j : Judgment) (up : Label) (d : Nat) : Int :=
  (j.scores up).getD d 0 - (j.scores up.other).getD d 0

def sumInt : List Int → Int
  | [] => 0
  | x :: xs => x + sumInt xs

def dimDeltaSum (js : List Judgment) (up : Label) (d : Nat) : Int := sumInt (js.map (dimDelta · up d))

def totalDelta (js : List Judgment) (up : Label) (nD : Nat) : Int :=
  sumInt ((List.range nD).map (dimDeltaSum js up))

def prefCount (js : List Judgment) (up : Label) : Nat := (js.filter (fun j => j.pref == up.toPref)).length

def hardRegression (js : List Judgment) (up : Label) : Bool := js.any (fun j => j.hardFlags.contains up)

/-- Mean delta ≥ 0.60 exactly: `total / (n · nD) ≥ 3/5`. -/
def meetsLift (js : List Judgment) (up : Label) (nD : Nat) : Bool :=
  decide (3 * ((js.length * nD : Nat) : Int) ≤ 5 * totalDelta js up nD)

/-- Some dimension has mean delta < −0.25 exactly. -/
def mandatoryRegression (js : List Judgment) (up : Label) (nD : Nat) : Bool :=
  (List.range nD).any (fun d => decide (4 * dimDeltaSum js up d < -(js.length : Int)))

def improved (js : List Judgment) (up : Label) (nD : Nat) : Bool :=
  js.length == 3 && meetsLift js up nD && decide (2 ≤ prefCount js up) &&
    !mandatoryRegression js up nD && !hardRegression js up

inductive LiftVerdict | improved | regressed | noMaterialLift
  deriving DecidableEq, Repr

def liftVerdict (js : List Judgment) (up : Label) (nD : Nat) : LiftVerdict :=
  if improved js up nD then .improved
  else if mandatoryRegression js up nD || hardRegression js up then .regressed
  else .noMaterialLift

theorem sumInt_neg (xs : List Int) : sumInt (xs.map (fun x => -x)) = - sumInt xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih => simp only [List.map, sumInt, ih]; omega

theorem dimDelta_swap (j : Judgment) (up : Label) (d : Nat) : dimDelta j up.other d = - dimDelta j up d := by
  cases up <;> simp only [dimDelta, Label.other] <;> omega

/-- **Label-swap antisymmetry:** relabelling the arms negates every per-dimension delta. -/
theorem paired_label_swap (js : List Judgment) (up : Label) (d : Nat) :
    dimDeltaSum js up.other d = - dimDeltaSum js up d := by
  unfold dimDeltaSum
  rw [← sumInt_neg, List.map_map]
  congr 1
  apply List.map_congr_left
  intro j _
  simp [dimDelta_swap]

theorem total_label_swap (js : List Judgment) (up : Label) (nD : Nat) :
    totalDelta js up.other nD = - totalDelta js up nD := by
  unfold totalDelta
  rw [← sumInt_neg, List.map_map]
  congr 1
  apply List.map_congr_left
  intro d _
  simp [paired_label_swap]

/-- **Hard-regression veto.** -/
theorem hard_regression_veto (js : List Judgment) (up : Label) (nD : Nat)
    (h : hardRegression js up = true) : liftVerdict js up nD = .regressed := by
  have hi : improved js up nD = false := by simp [improved, h]
  simp [liftVerdict, hi, h]

theorem mandatory_regression_veto (js : List Judgment) (up : Label) (nD : Nat)
    (h : mandatoryRegression js up nD = true) : liftVerdict js up nD = .regressed := by
  have hi : improved js up nD = false := by simp [improved, h]
  simp [liftVerdict, hi, h]

theorem improved_requires_quorum (js : List Judgment) (up : Label) (nD : Nat)
    (h : liftVerdict js up nD = .improved) :
    js.length = 3 ∧ 2 ≤ prefCount js up ∧ meetsLift js up nD = true ∧ hardRegression js up = false := by
  unfold liftVerdict at h
  split at h
  · rename_i hi
    simp only [improved, Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq, Bool.not_eq_true'] at hi
    exact ⟨hi.1.1.1.1, hi.1.1.2, hi.1.1.1.2, hi.2⟩
  · split at h <;> simp at h

/-- Abstentions (ties) never change either arm's preference count. -/
theorem abstentions_not_decisive (js ts : List Judgment) (up : Label)
    (h : ∀ t ∈ ts, t.pref = .tie) : prefCount (js ++ ts) up = prefCount js up := by
  unfold prefCount
  rw [List.filter_append, List.length_append]
  have : ts.filter (fun j => j.pref == up.toPref) = [] := by
    rw [List.filter_eq_nil_iff]
    intro t ht
    rw [h t ht]
    cases up <;> decide
  rw [this]; rfl

/-! ### Kernel-checked boundary cases -/

def mkJ (deltas : List Int) : Judgment :=
  ⟨deltas.map (· + 3), deltas.map (fun _ => 3), .A, []⟩

/-- Exact mean 0.60 (total 9 over 3 judges × 5 dimensions) is a lift. The float pipeline
    in `paired-lift.mjs` rejects this particular arrangement (see conformance test). -/
theorem exact_060_is_improved :
    liftVerdict [mkJ [1, 0, 0, 0, 0], mkJ [0, 2, 2, 2, 1], mkJ [0, 0, 0, 0, 1]] .A 5 = .improved := by
  decide

theorem below_060_not_improved :
    liftVerdict [mkJ [1, 0, 0, 0, 0], mkJ [0, 2, 2, 2, 0], mkJ [0, 0, 0, 0, 1]] .A 5 = .noMaterialLift := by
  decide

theorem swap_of_improved_regresses_or_not_improved :
    liftVerdict [mkJ [1, 0, 0, 0, 0], mkJ [0, 2, 2, 2, 1], mkJ [0, 0, 0, 0, 1]] .B 5 ≠ .improved := by
  decide

end TasteCheck.EvalIntegrity
