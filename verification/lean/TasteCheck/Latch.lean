/-!
# Hermes audit outcome FSM, ledger, latch and completion gate

Polished port of `audit-reports/astra-tastecheck-models.lean` §1–2, modelling
`plugins/tastecheck-hermes/__init__.py` (`_OUTCOME_MOVES`, `_OUTCOME_FIELDS`, the ledger
append path, the write-failure latch and the completion gate). Correspondence to the
Python source is by inspection; these theorems are about the model.
-/
namespace TasteCheck.Latch

/-! ## 1. Outcome FSM -/

inductive Outcome | ship | hold | error
  deriving DecidableEq, Repr

/-- Legal moves: first outcome is free; the only later move is SHIP → ERROR. -/
def legal : Option Outcome → Outcome → Bool
  | none, _ => true
  | some .ship, .error => true
  | _, _ => false

def callerVerdict : Outcome → Outcome
  | .ship => .ship
  | _ => .hold

theorem never_back_to_ship (o : Outcome) : legal (some o) .ship = false := by
  cases o <;> rfl

theorem hold_terminal (t : Outcome) : legal (some .hold) t = false := by
  cases t <;> rfl

theorem error_terminal (t : Outcome) : legal (some .error) t = false := by
  cases t <;> rfl

theorem caller_hold_unless_ship (o : Outcome) (h : o ≠ .ship) : callerVerdict o = .hold := by
  cases o <;> simp_all [callerVerdict]

/-- Replay a sequence of moves; `none` if any move is illegal. -/
def run : Option Outcome → List Outcome → Option (Option Outcome)
  | s, [] => some s
  | s, t :: ts => if legal s t then run (some t) ts else none

theorem decided_run_ship (o : Outcome) (r : List Outcome)
    (h : run (some o) r = some (some .ship)) : o = .ship ∧ r = [] := by
  match r with
  | [] => simp [run] at h; exact ⟨h, rfl⟩
  | [x] => cases o <;> cases x <;> simp [run, legal] at h
  | x :: y :: ys => cases o <;> cases x <;> cases y <;> simp [run, legal] at h

/-- The only legal history that ends in SHIP is the single move `[ship]`. -/
theorem ship_only_by_single_move (ts : List Outcome) (h : run none ts = some (some .ship)) :
    ts = [.ship] := by
  match ts with
  | [] => simp [run] at h
  | t :: rest =>
    simp [run, legal] at h
    obtain ⟨ht, hr⟩ := decided_run_ship t rest h
    subst ht; subst hr; rfl

/-! ## 2. Ledger, latch and completion gate -/

structure Entry where
  target : Nat
  verdict : Outcome
  deriving DecidableEq, Repr

/-- Gate rows: the target's non-ERROR entries. -/
def gateRows (t : Nat) (l : List Entry) : List Entry :=
  l.filter (fun e => e.target == t && e.verdict != .error)

def latestGate (t : Nat) (l : List Entry) : Option Outcome :=
  (gateRows t l).getLast?.map (·.verdict)

structure St where
  ledger : List Entry
  latched : List Nat
  deriving DecidableEq, Repr

def eligible (s : St) (t : Nat) : Bool :=
  !(s.latched.contains t) && latestGate t s.ledger == some .ship

/-- As shipped: every successful append, ERROR included, clears the latch. -/
def recordCurrent (s : St) (e : Entry) : St :=
  ⟨s.ledger ++ [e], s.latched.erase e.target⟩

/-- A failed ledger write latches the target. -/
def failWrite (s : St) (t : Nat) : St := ⟨s.ledger, t :: s.latched⟩

/-- **Old latch bug, machine-checked counterexample:** SHIP, a lost HOLD (latched), then an
    ERROR append re-opens the completion gate on the stale SHIP. -/
theorem current_error_reopens_stale_ship :
    let s1 := recordCurrent ⟨[], []⟩ ⟨1, .ship⟩
    let s2 := failWrite s1 1
    let s3 := recordCurrent s2 ⟨1, .error⟩
    eligible s1 1 = true ∧ eligible s2 1 = false ∧ eligible s3 1 = true := by
  decide

/-- Fixed rule: only a gate verdict (SHIP/HOLD) for the target clears its latch. -/
def recordFixed (s : St) (e : Entry) : St :=
  ⟨s.ledger ++ [e], if e.verdict == .error then s.latched else s.latched.erase e.target⟩

theorem error_never_moves_gate (t : Nat) (l : List Entry) (u : Nat) :
    latestGate t (l ++ [⟨u, .error⟩]) = latestGate t l := by
  simp [latestGate, gateRows, List.filter_append]

theorem fixed_error_keeps_latch (s : St) (t : Nat) :
    eligible (recordFixed (failWrite s t) ⟨t, .error⟩) t = false := by
  simp [eligible, recordFixed, failWrite]

theorem hold_closes_gate (s : St) (t : Nat) :
    eligible (recordFixed s ⟨t, .hold⟩) t = false := by
  simp [eligible, recordFixed, latestGate, gateRows, List.filter_append]

theorem latch_blocks (s : St) (t : Nat) (h : s.latched.contains t = true) :
    eligible s t = false := by
  unfold eligible; rw [h]; rfl

/-- The same history as the counterexample stays closed under the fixed rule. -/
theorem fixed_error_cannot_reopen_stale_ship :
    let s1 := recordFixed ⟨[], []⟩ ⟨1, .ship⟩
    let s2 := failWrite s1 1
    let s3 := recordFixed s2 ⟨1, .error⟩
    eligible s1 1 = true ∧ eligible s2 1 = false ∧ eligible s3 1 = false := by
  decide

/-- **Fixed latch:** a latch on `t` is cleared only by a SHIP or HOLD entry for `t`. -/
theorem fixed_latch_cleared_only_by_gate_verdict (s : St) (e : Entry) (t : Nat)
    (hin : t ∈ s.latched) (hout : t ∉ (recordFixed s e).latched) :
    e.target = t ∧ (e.verdict = .ship ∨ e.verdict = .hold) := by
  simp only [recordFixed] at hout
  split at hout
  · exact absurd hin hout
  · rename_i hv
    have ht : e.target = t := by
      false_or_by_contra
      rename_i hne
      exact hout ((List.mem_erase_of_ne (Ne.symm hne)).2 hin)
    refine ⟨ht, ?_⟩
    cases hcase : e.verdict
    · exact Or.inl rfl
    · exact Or.inr rfl
    · simp [hcase] at hv

/-- An ERROR entry leaves the latched set unchanged under the fixed rule. -/
theorem fixed_error_preserves_latches (s : St) (t : Nat) :
    (recordFixed s ⟨t, .error⟩).latched = s.latched := by
  simp [recordFixed]

end TasteCheck.Latch
