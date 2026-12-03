/-!
# Fail-closed release gate soundness

Abstract model of the row/blocker aggregation in
`skills/tastecheck-pass/assets/release-gate.mjs` (`evaluateReleaseGate`, blockers filter
and `releaseEligible`) and of the CDP gate's SHIP/HOLD projection.

* Every catalog check must have **exactly one** ledger row (missing or duplicate → HOLD).
* A row is accepted only if it is verified (hashes, provenance, no validation errors) and
  either `pass`, or `n/a` on an *optional* check whose catalog `na_policy` is
  `subject_absence` with a proven subject absence.
* Unknown status strings parse to `unknown`, which is never accepted.
* Rows naming a check outside the catalog block the release.
-/
namespace TasteCheck.Gate

inductive Status | pass | fail | na | unknown
  deriving DecidableEq, Repr

/-- Status strings are case-sensitive; anything unrecognised is `unknown`. -/
def parseStatus : String → Status
  | "pass" => .pass
  | "fail" => .fail
  | "n/a" => .na
  | _ => .unknown

structure Check where
  id : Nat
  required : Bool
  /-- catalog `na_policy = "subject_absence"` -/
  naPolicy : Bool
  deriving DecidableEq, Repr

structure Row where
  checkId : Nat
  status : Status
  /-- evidence + provenance hashes verified and no validation errors -/
  verified : Bool
  /-- `subject_absent = true` against an empty frozen inventory -/
  absenceProven : Bool
  deriving DecidableEq, Repr

structure Candidate where
  policyValid : Bool
  sourceCurrent : Bool
  evidenceComplete : Bool
  catalog : List Check
  rows : List Row
  deriving Repr

inductive Verdict | ship | hold
  deriving DecidableEq, Repr

def rowsFor (x : Candidate) (k : Nat) : List Row := x.rows.filter (fun r => r.checkId == k)

def rowAccepted (c : Check) (r : Row) : Bool :=
  r.verified && (r.status == .pass || (r.status == .na && !c.required && c.naPolicy && r.absenceProven))

def checkOk (x : Candidate) (c : Check) : Bool :=
  match rowsFor x c.id with
  | [r] => rowAccepted c r
  | _ => false

def rowKnown (x : Candidate) (r : Row) : Bool := x.catalog.any (fun c => c.id == r.checkId)

def verdict (x : Candidate) : Verdict :=
  if x.policyValid && decide (x.catalog.map Check.id).Nodup && x.sourceCurrent && x.evidenceComplete
      && x.catalog.all (checkOk x) && x.rows.all (rowKnown x) then .ship else .hold

/-! ## Specification predicates -/

def ValidPolicy (x : Candidate) : Prop := x.policyValid = true ∧ (x.catalog.map Check.id).Nodup
def CurrentSource (x : Candidate) : Prop := x.sourceCurrent = true
def CompleteEvidence (x : Candidate) : Prop :=
  x.evidenceComplete = true ∧ (∀ c ∈ x.catalog, (rowsFor x c.id).length = 1) ∧
    ∀ r ∈ x.rows, ∃ c ∈ x.catalog, c.id = r.checkId
def AllRequiredPass (x : Candidate) : Prop :=
  ∀ c ∈ x.catalog, c.required = true → ∀ r ∈ rowsFor x c.id, r.status = .pass ∧ r.verified = true
def NoBlockers (x : Candidate) : Prop := ∀ c ∈ x.catalog, ∀ r ∈ rowsFor x c.id, rowAccepted c r = true

theorem checkOk_iff (x : Candidate) (c : Check) :
    checkOk x c = true ↔ (rowsFor x c.id).length = 1 ∧ ∀ r ∈ rowsFor x c.id, rowAccepted c r = true := by
  unfold checkOk
  split
  · rename_i r h; simp [h]
  · rename_i h
    constructor
    · intro hf; cases hf
    · rintro ⟨hl, -⟩
      match hx : rowsFor x c.id, hl with
      | [r], _ => exact absurd hx (h r)

theorem required_accepted_is_pass (c : Check) (r : Row) (hreq : c.required = true)
    (h : rowAccepted c r = true) : r.status = .pass ∧ r.verified = true := by
  simp only [rowAccepted, hreq, Bool.and_eq_true, beq_iff_eq,
    Bool.not_true, Bool.false_and, Bool.and_false, Bool.or_false] at h
  exact ⟨h.2, h.1⟩

theorem rowKnown_iff (x : Candidate) (r : Row) :
    rowKnown x r = true ↔ ∃ c ∈ x.catalog, c.id = r.checkId := by
  simp [rowKnown]

/-- **Gate soundness and completeness.** -/
theorem ship_iff (x : Candidate) :
    verdict x = .ship ↔
      ValidPolicy x ∧ CurrentSource x ∧ CompleteEvidence x ∧ AllRequiredPass x ∧ NoBlockers x := by
  unfold verdict ValidPolicy CurrentSource CompleteEvidence AllRequiredPass NoBlockers
  constructor
  · intro h
    split at h
    · rename_i hc
      simp only [Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at hc
      obtain ⟨⟨⟨⟨⟨hp, hn⟩, hs⟩, he⟩, hk⟩, hr⟩ := hc
      have hk' := fun c hc => (checkOk_iff x c).1 (hk c hc)
      refine ⟨⟨hp, hn⟩, hs, ⟨he, fun c hc => (hk' c hc).1, fun r hr' => (rowKnown_iff x r).1 (hr r hr')⟩,
        fun c hc hreq r hr' => required_accepted_is_pass c r hreq ((hk' c hc).2 r hr'),
        fun c hc r hr' => (hk' c hc).2 r hr'⟩
    · cases h
  · rintro ⟨⟨hp, hn⟩, hs, ⟨he, hl, hk⟩, -, hb⟩
    split
    · rfl
    · rename_i hc
      exfalso; apply hc
      simp only [Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true]
      exact ⟨⟨⟨⟨⟨hp, hn⟩, hs⟩, he⟩, fun c hc => (checkOk_iff x c).2 ⟨hl c hc, hb c hc⟩⟩,
        fun r hr => (rowKnown_iff x r).2 (hk r hr)⟩

def Measured (x : Candidate) (k : Nat) : Prop := ∃ r ∈ x.rows, r.checkId = k

/-- A catalog check with no measured row can never ship (required or optional). -/
theorem required_missing_holds (x : Candidate) (c : Check) (hc : c ∈ x.catalog)
    (hm : ¬ Measured x c.id) : verdict x ≠ .ship := by
  intro h
  obtain ⟨-, -, ⟨-, hl, -⟩, -, -⟩ := (ship_iff x).1 h
  have h1 := hl c hc
  obtain ⟨r, hr⟩ : ∃ r, r ∈ rowsFor x c.id := by
    match hx : rowsFor x c.id, h1 with
    | [r], _ => exact ⟨r, by simp⟩
  simp only [rowsFor, List.mem_filter, beq_iff_eq] at hr
  exact hm ⟨r, hr.1, hr.2⟩

/-- A duplicated ledger row for a catalog check can never ship. -/
theorem duplicate_row_holds (x : Candidate) (c : Check) (hc : c ∈ x.catalog)
    (hd : 2 ≤ (rowsFor x c.id).length) : verdict x ≠ .ship := by
  intro h
  obtain ⟨-, -, ⟨-, hl, -⟩, -, -⟩ := (ship_iff x).1 h
  have := hl c hc; omega

/-- A verified `fail` row — on a required or an optional check — always blocks. -/
theorem add_blocker_holds (x : Candidate) (c : Check) (r : Row) (hc : c ∈ x.catalog)
    (hr : r ∈ rowsFor x c.id) (hf : r.status = .fail) : verdict x ≠ .ship := by
  intro h
  obtain ⟨-, -, -, -, hb⟩ := (ship_iff x).1 h
  have := hb c hc r hr
  simp [rowAccepted, hf] at this

/-- `n/a` is accepted only on an optional check with admissible, proven subject absence. -/
theorem optional_na_sound (c : Check) (r : Row) (hacc : rowAccepted c r = true)
    (hna : r.status = .na) :
    c.required = false ∧ c.naPolicy = true ∧ r.absenceProven = true ∧ r.verified = true := by
  simp only [rowAccepted, hna, Bool.and_eq_true, Bool.or_eq_true, beq_iff_eq, reduceCtorEq,
    false_or, Bool.not_eq_true'] at hacc
  exact ⟨hacc.2.1.1.2, hacc.2.1.2, hacc.2.2, hacc.1⟩

/-- A row naming a check outside the catalog blocks the release. -/
theorem unknown_check_holds (x : Candidate) (r : Row) (hr : r ∈ x.rows)
    (hk : ∀ c ∈ x.catalog, c.id ≠ r.checkId) : verdict x ≠ .ship := by
  intro h
  obtain ⟨-, -, ⟨-, -, hknown⟩, -, -⟩ := (ship_iff x).1 h
  obtain ⟨c, hc, he⟩ := hknown r hr
  exact hk c hc he

/-- SHIP implies an exact-once correspondence between catalog checks and ledger rows. -/
theorem ship_rows_bijective (x : Candidate) (h : verdict x = .ship) :
    (∀ c ∈ x.catalog, (rowsFor x c.id).length = 1) ∧ ∀ r ∈ x.rows, ∃ c ∈ x.catalog, c.id = r.checkId := by
  obtain ⟨-, -, ⟨-, hl, hk⟩, -, -⟩ := (ship_iff x).1 h
  exact ⟨hl, hk⟩

/-! ## Raw input: unknown status strings fail closed -/

structure RawRow where
  checkId : Nat
  status : String
  verified : Bool
  absenceProven : Bool
  deriving Repr

structure RawCandidate where
  policyValid : Bool
  sourceCurrent : Bool
  evidenceComplete : Bool
  catalog : List Check
  rows : List RawRow
  deriving Repr

def RawRow.parse (r : RawRow) : Row := ⟨r.checkId, parseStatus r.status, r.verified, r.absenceProven⟩

def RawCandidate.parse (x : RawCandidate) : Candidate :=
  ⟨x.policyValid, x.sourceCurrent, x.evidenceComplete, x.catalog, x.rows.map RawRow.parse⟩

def parseAndEvaluate (x : RawCandidate) : Verdict := verdict x.parse

def UnknownStatus (x : RawCandidate) : Prop :=
  ∃ r ∈ x.rows, (∃ c ∈ x.catalog, c.id = r.checkId) ∧ parseStatus r.status = .unknown

theorem unknown_status_holds (x : RawCandidate) (hu : UnknownStatus x) :
    parseAndEvaluate x ≠ .ship := by
  intro h
  obtain ⟨-, -, -, -, hb⟩ := (ship_iff x.parse).1 h
  obtain ⟨r, hr, ⟨c, hc, hid⟩, hs⟩ := hu
  have hmem : r.parse ∈ rowsFor x.parse c.id := by
    simp only [rowsFor, RawCandidate.parse, List.mem_filter, List.mem_map, beq_iff_eq]
    exact ⟨⟨r, hr, rfl⟩, hid.symm⟩
  have := hb c hc r.parse hmem
  simp [rowAccepted, RawRow.parse, hs] at this

theorem parse_status_case_sensitive :
    parseStatus "PASS" = .unknown ∧ parseStatus "passed" = .unknown ∧ parseStatus "" = .unknown ∧
      parseStatus "na" = .unknown ∧ parseStatus "N/A" = .unknown := by decide

/-! ## Degradation never promotes -/

/-- Assurance carried by a row: verified pass > verified proven n/a > anything else. -/
def assurance (r : Row) : Nat :=
  if r.verified then
    match r.status with
    | .pass => 2
    | .na => if r.absenceProven then 1 else 0
    | _ => 0
  else 0

def RowWeaker (r' r : Row) : Prop := r'.checkId = r.checkId ∧ assurance r' ≤ assurance r

/-- Pointwise `RowWeaker` over two ledgers of equal shape (core has no `List.Forall₂`). -/
inductive LedgerWeaker : List Row → List Row → Prop
  | nil : LedgerWeaker [] []
  | cons {r' r : Row} {bs as : List Row} : RowWeaker r' r → LedgerWeaker bs as →
      LedgerWeaker (r' :: bs) (r :: as)

/-- `b` is `a` with weaker evidence: same catalog and row identities, each row's assurance
    no higher, and no global flag gained. -/
def EvidenceWeaker (b a : Candidate) : Prop :=
  b.catalog = a.catalog ∧ LedgerWeaker b.rows a.rows ∧
    (b.policyValid = true → a.policyValid = true) ∧ (b.sourceCurrent = true → a.sourceCurrent = true) ∧
    (b.evidenceComplete = true → a.evidenceComplete = true)

theorem accepted_of_weaker (c : Check) (r' r : Row) (hw : assurance r' ≤ assurance r)
    (h : rowAccepted c r' = true) : rowAccepted c r = true := by
  obtain ⟨_, s', v', p'⟩ := r'
  obtain ⟨_, s, v, p⟩ := r
  obtain ⟨_, req, na⟩ := c
  cases s' <;> cases s <;> cases v' <;> cases v <;> cases p' <;> cases p <;> cases req <;>
    cases na <;> simp_all [rowAccepted, assurance]

theorem forall2_rowsFor {bs as : List Row} (h : LedgerWeaker bs as) (k : Nat) :
    LedgerWeaker (bs.filter (fun r => r.checkId == k)) (as.filter (fun r => r.checkId == k)) := by
  induction h with
  | nil => exact LedgerWeaker.nil
  | @cons b a _ _ hw _ ih =>
    simp only [List.filter_cons, hw.1]
    split
    · exact LedgerWeaker.cons hw ih
    · exact ih

theorem forall2_mem_right {bs as : List Row} (h : LedgerWeaker bs as) :
    ∀ r ∈ as, ∃ r' ∈ bs, r'.checkId = r.checkId := by
  induction h with
  | nil => intro r hr; cases hr
  | @cons b a _ _ hw _ ih =>
    intro r hr
    rcases List.mem_cons.1 hr with rfl | hr
    · exact ⟨b, List.mem_cons_self .., hw.1⟩
    · obtain ⟨r', h1, h2⟩ := ih r hr; exact ⟨r', List.mem_cons_of_mem _ h1, h2⟩

theorem ledgerWeaker_singleton {r' : Row} {l : List Row} (h : LedgerWeaker [r'] l) :
    ∃ r, l = [r] ∧ RowWeaker r' r := by
  cases h with
  | cons hw ht => cases ht; exact ⟨_, rfl, hw⟩

/-- **Degradation cannot promote:** if the weaker evidence ships, the stronger ships. -/
theorem degrade_no_promotion (a b : Candidate) (hw : EvidenceWeaker b a)
    (hb : verdict b = .ship) : verdict a = .ship := by
  obtain ⟨hcat, hrows, hp, hs, he⟩ := hw
  obtain ⟨⟨hbp, hbn⟩, hbs, ⟨hbe, hbl, hbk⟩, -, hbb⟩ := (ship_iff b).1 hb
  have hfil : ∀ k, LedgerWeaker (rowsFor b k) (rowsFor a k) := fun k => forall2_rowsFor hrows k
  have hone : ∀ c ∈ a.catalog, (rowsFor a c.id).length = 1 ∧ ∀ r ∈ rowsFor a c.id, rowAccepted c r = true := by
    intro c hc
    have hc' : c ∈ b.catalog := hcat ▸ hc
    have hl := hbl c hc'
    have hf := hfil c.id
    match hx : rowsFor b c.id, hl with
    | [r'], _ =>
      rw [hx] at hf
      obtain ⟨r, hra, hw⟩ := ledgerWeaker_singleton hf
      rw [hra]
      refine ⟨rfl, ?_⟩
      intro r2 hr2
      simp only [List.mem_singleton] at hr2
      subst hr2
      exact accepted_of_weaker c r' _ hw.2 (hbb c hc' r' (by rw [hx]; simp))
  apply (ship_iff a).2
  refine ⟨⟨hp hbp, hcat ▸ hbn⟩, hs hbs, ⟨he hbe, fun c hc => (hone c hc).1, ?_⟩, ?_, fun c hc => (hone c hc).2⟩
  · intro r hr
    obtain ⟨r', hr', hid⟩ := forall2_mem_right hrows r hr
    obtain ⟨c, hc, hcid⟩ := hbk r' hr'
    exact ⟨c, hcat ▸ hc, hcid.trans hid⟩
  · intro c hc hreq r hr
    exact required_accepted_is_pass c r hreq ((hone c hc).2 r hr)

/-! ## Presentation profiles cannot change the objective decision -/

/-- Advisory, per-operator presentation and taste-weighting profile. -/
structure Profile where
  advisoryWeights : List Nat
  labels : List String
  tasteThreshold : Nat
  deriving Repr

structure Run where
  candidate : Candidate
  profile : Profile

/-- The objective outcome: decision plus the catalog it was decided against. -/
def objective (r : Run) : Verdict × List Nat := (verdict r.candidate, r.candidate.catalog.map Check.id)

def applyProfile (p : Profile) (r : Run) : Run := { r with profile := p }

theorem profile_cannot_change_objective (p : Profile) (r : Run) :
    objective (applyProfile p r) = objective r := rfl

/-- Same canonical facts, same decision (the gate is a function of evidence alone). -/
theorem same_evidence_same_decision (a b : Run) (h : a.candidate = b.candidate) :
    objective a = objective b := by
  simp [objective, h]

end TasteCheck.Gate
