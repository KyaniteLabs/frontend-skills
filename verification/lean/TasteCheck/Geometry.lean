/-!
# Design-system and layout geometry invariants

Lengths are integers in Chromium `LayoutUnit`s (1/64 CSS px) unless stated otherwise, so
every comparison is exact.
-/
namespace TasteCheck.Geometry

/-- One CSS px in LayoutUnits. -/
def px : Int := 64

/-! ## Concentric border radius -/

/-- Inner radius that keeps nested corners concentric: `max 0 (rOuter - pad)`. -/
def concentricRadius (rOuter pad : Int) : Int := max 0 (rOuter - pad)

theorem concentric_nonneg (r p : Int) : 0 ≤ concentricRadius r p := by
  unfold concentricRadius; omega

theorem concentric_le_outer (r p : Int) (hr : 0 ≤ r) (hp : 0 ≤ p) : concentricRadius r p ≤ r := by
  unfold concentricRadius; omega

/-- When the padding fits inside the corner, inner radius + padding = outer radius
    (the two arcs share a centre). -/
theorem concentric_exact (r p : Int) (h : p ≤ r) : concentricRadius r p + p = r := by
  unfold concentricRadius; omega

theorem concentric_square_when_pad_exceeds (r p : Int) (h : r ≤ p) : concentricRadius r p = 0 := by
  unfold concentricRadius; omega

theorem concentric_antitone_pad (r p1 p2 : Int) (h : p1 ≤ p2) :
    concentricRadius r p2 ≤ concentricRadius r p1 := by
  unfold concentricRadius; omega

theorem concentric_monotone_outer (r1 r2 p : Int) (h : r1 ≤ r2) :
    concentricRadius r1 p ≤ concentricRadius r2 p := by
  unfold concentricRadius; omega

/-- Nesting twice equals nesting once with the summed padding. -/
theorem concentric_compose (r p1 p2 : Int) (h2 : 0 ≤ p2) :
    concentricRadius (concentricRadius r p1) p2 = concentricRadius r (p1 + p2) := by
  unfold concentricRadius; omega

/-- The classic defect: a child reusing the parent's radius inside positive padding is
    never concentric (it pinches). -/
theorem same_radius_pinches (r p : Int) (hr : 0 < r) (hp : 0 < p) : concentricRadius r p ≠ r := by
  unfold concentricRadius; omega

structure Nest where
  outerRadius : Int
  border : Int
  pad : Int
  outerWidth : Int
  outerHeight : Int
  childRadius : Int
  childIsPill : Bool
  deriving DecidableEq, Repr

def Nest.innerWidth (n : Nest) : Int := n.outerWidth - 2 * n.border - 2 * n.pad
def Nest.innerHeight (n : Nest) : Int := n.outerHeight - 2 * n.border - 2 * n.pad

/-- The parent's inner border edge has radius `outer - border` (CSS Backgrounds §5.2). -/
def Nest.expectedChildRadius (n : Nest) : Int := concentricRadius (n.outerRadius - n.border) n.pad

def nestOk (n : Nest) : Bool :=
  0 ≤ n.border && 0 ≤ n.pad && 0 < n.innerWidth && 0 < n.innerHeight &&
    (n.childIsPill || n.childRadius == n.expectedChildRadius)

/-- **Non-pinching invariant.** An accepted nest has positive inner box and either a pill
    child, or a child corner whose arc shares the parent's centre, or a square child when
    the padding swallows the corner. -/
theorem nest_non_pinching (n : Nest) (h : nestOk n = true) :
    0 < n.innerWidth ∧ 0 < n.innerHeight ∧
      (n.childIsPill = true ∨ n.childRadius + n.pad + n.border = n.outerRadius ∨
        (n.outerRadius ≤ n.pad + n.border ∧ n.childRadius = 0)) := by
  simp only [nestOk, Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq, beq_iff_eq,
    Nest.expectedChildRadius, concentricRadius] at h
  obtain ⟨⟨⟨⟨_, _⟩, hw⟩, hh⟩, hc⟩ := h
  refine ⟨hw, hh, ?_⟩
  rcases hc with hc | hc
  · exact Or.inl hc
  · right; omega

/-! ## Spacing scale -/

def chainLt : List Nat → Bool
  | a :: b :: rest => decide (a < b) && chainLt (b :: rest)
  | _ => true

/-- Proximity separation: each step is at least 3/2 of the previous one. -/
def separated : List Nat → Bool
  | a :: b :: rest => decide (3 * a ≤ 2 * b) && separated (b :: rest)
  | _ => true

def onGrid (unit : Nat) (l : List Nat) : Bool := l.all (fun x => x % unit == 0)

theorem chainLt_head {a : Nat} {l : List Nat} (h : chainLt (a :: l) = true) : ∀ y ∈ l, a < y := by
  induction l generalizing a with
  | nil => intro y hy; cases hy
  | cons b rest ih =>
    simp only [chainLt, Bool.and_eq_true, decide_eq_true_eq] at h
    intro y hy
    rcases List.mem_cons.1 hy with rfl | hy
    · exact h.1
    · exact Nat.lt_trans h.1 (ih h.2 y hy)

/-- Adjacent strictness implies strict monotonicity: `∀ i < j, scale[i] < scale[j]`. -/
theorem chainLt_pairwise (l : List Nat) (h : chainLt l = true) : l.Pairwise (· < ·) := by
  induction l with
  | nil => exact List.Pairwise.nil
  | cons a rest ih =>
    refine List.Pairwise.cons (chainLt_head h) (ih ?_)
    cases rest with
    | nil => rfl
    | cons b rest' =>
      simp only [chainLt, Bool.and_eq_true] at h; exact h.2

/-- A positive, proximity-separated scale is strictly monotone. -/
theorem separated_strict (l : List Nat) (hpos : ∀ x ∈ l, 0 < x) (h : separated l = true) :
    chainLt l = true := by
  induction l with
  | nil => rfl
  | cons a rest ih =>
    cases rest with
    | nil => rfl
    | cons b rest' =>
      simp only [separated, Bool.and_eq_true, decide_eq_true_eq] at h
      have ha := hpos a (List.mem_cons_self ..)
      simp only [chainLt, Bool.and_eq_true, decide_eq_true_eq]
      exact ⟨by omega, ih (fun x hx => hpos x (List.mem_cons_of_mem _ hx)) h.2⟩

/-- Semantic hierarchy attachment < control < task < group < region < chapter (CSS px). -/
def hierarchyPx : List Nat := [4, 8, 12, 24, 48, 96]

theorem hierarchy_separated : separated hierarchyPx = true ∧ onGrid 2 hierarchyPx = true := by decide
theorem hierarchy_strict : hierarchyPx.Pairwise (· < ·) :=
  chainLt_pairwise _ (separated_strict _ (by decide) (by decide))

/-- A linear 4px ladder collapses proximity: 16/12 < 3/2. -/
theorem linear_ladder_not_separated : separated [4, 8, 12, 16, 20, 24] = false := by decide

/-! ## Fluid `clamp()` type: WCAG 1.4.4 resize safety and non-inversion -/

/-- `clamp(min, base + slope·vw, max)`; lengths in centi-px, `slope` in centi-vw. -/
structure ClampSpec where
  minC : Nat
  baseC : Nat
  slope : Nat
  maxC : Nat
  deriving DecidableEq, Repr

/-- Rendered size in device micro-px at page zoom `Z` percent and device viewport width `W`
    (CSS px at 100%). Zoom scales rem/px terms; the CSS viewport shrinks by the same
    factor, so the vw term is zoom-invariant in device px. -/
def evalU (s : ClampSpec) (Z W : Nat) : Nat :=
  max (Z * s.minC * 100) (min (Z * s.baseC * 100 + s.slope * W * 100) (Z * s.maxC * 100))

/-- Sufficient condition for SC 1.4.4: `max ≤ 2.5 · min` guarantees 200% text size is
    reachable at the 500% browser zoom ceiling, at every viewport width. -/
theorem zoom_reaches_200 (s : ClampSpec) (W : Nat) (h : 2 * s.maxC ≤ 5 * s.minC) :
    2 * evalU s 100 W ≤ evalU s 500 W := by
  unfold evalU; omega

/-- A pure-vw size (`font-size: k vw`) never grows with zoom: SC 1.4.4 fails. -/
theorem pure_vw_never_scales (s : ClampSpec) (Z W : Nat) (h0 : s.minC = 0) (hb : s.baseC = 0)
    (hZ : 100 ≤ Z) (hcap : s.slope * W ≤ 100 * s.maxC) : evalU s Z W = s.slope * W * 100 := by
  unfold evalU
  have : 100 * s.maxC * 100 ≤ Z * s.maxC * 100 :=
    Nat.mul_le_mul_right 100 (Nat.mul_le_mul_right s.maxC hZ)
  rw [h0, hb]; simp only [Nat.mul_zero, Nat.zero_mul, Nat.zero_add]; omega

theorem pure_vw_fails_200 (s : ClampSpec) (W : Nat) (h0 : s.minC = 0) (hb : s.baseC = 0)
    (hpos : 0 < s.slope * W) (hcap : s.slope * W ≤ 100 * s.maxC) :
    evalU s 200 W < 2 * evalU s 100 W := by
  rw [pure_vw_never_scales s 200 W h0 hb (by decide) hcap,
      pure_vw_never_scales s 100 W h0 hb (by decide) hcap]
  omega

/-- Pointwise-dominating clamp specs never invert, at any zoom and any width. -/
theorem clamp_noninversion (body heading : ClampSpec) (Z W : Nat)
    (h1 : body.minC ≤ heading.minC) (h2 : body.baseC ≤ heading.baseC)
    (h3 : body.slope ≤ heading.slope) (h4 : body.maxC ≤ heading.maxC) :
    evalU body Z W ≤ evalU heading Z W := by
  unfold evalU
  have a := Nat.mul_le_mul_right 100 (Nat.mul_le_mul_left Z h1)
  have b := Nat.mul_le_mul_right 100 (Nat.mul_le_mul_left Z h2)
  have c := Nat.mul_le_mul_right (W * 100) h3
  have d := Nat.mul_le_mul_right 100 (Nat.mul_le_mul_left Z h4)
  simp only [Nat.mul_assoc] at *
  omega

/-- Strict separation: if the heading floor exceeds the body ceiling, the heading is
    strictly larger at every width and every non-zero zoom. -/
theorem clamp_strict_separation (body heading : ClampSpec) (Z W : Nat) (hZ : 0 < Z)
    (hb : body.minC ≤ body.maxC) (h : body.maxC < heading.minC) :
    evalU body Z W < evalU heading Z W := by
  unfold evalU
  have a := Nat.mul_le_mul_right 100 (Nat.mul_le_mul_left Z hb)
  have b := Nat.mul_lt_mul_of_pos_right (Nat.mul_lt_mul_of_pos_left h hZ) (by decide : 0 < 100)
  simp only [Nat.mul_assoc] at *
  omega

/-- Viewport band checked by the exporter. -/
def widths : List Nat := [320, 390, 768, 1280, 1920]

/-! ## Proportional linear axis ticks -/

/-- Affine axis mapping domain `[d0, d1]` to screen `[r0, r1]` with a tolerance (LU). -/
structure Axis where
  d0 : Int
  d1 : Int
  r0 : Int
  r1 : Int
  tol : Int
  deriving DecidableEq, Repr

structure Tick where
  value : Int
  screen : Int
  deriving DecidableEq, Repr

def Axis.span (a : Axis) : Int := a.d1 - a.d0

/-- `span · (screen − map value)`, exact (no division). -/
def tickErr (a : Axis) (t : Tick) : Int :=
  t.screen * a.span - (a.r0 * a.span + (t.value - a.d0) * (a.r1 - a.r0))

def tickOk (a : Axis) (t : Tick) : Bool :=
  decide (-(a.tol * a.span) ≤ tickErr a t) && decide (tickErr a t ≤ a.tol * a.span)

def ticksPass (a : Axis) (ts : List Tick) : Bool :=
  decide (a.d0 < a.d1) && decide (0 ≤ a.tol) && ts.all (tickOk a)

/-- **Tick soundness**: every tick lies within tolerance of the exact affine position
    (`|screen − map value| ≤ tol`, multiplied through by the positive span). -/
theorem affine_ticks_sound (a : Axis) (ts : List Tick) (h : ticksPass a ts = true) :
    0 < a.span ∧ ∀ t ∈ ts, -(a.tol * a.span) ≤ tickErr a t ∧ tickErr a t ≤ a.tol * a.span := by
  simp only [ticksPass, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true, tickOk] at h
  refine ⟨by unfold Axis.span; omega, fun t ht => h.2 t ht⟩

def Axis.shift (a : Axis) (c : Int) : Axis := { a with r0 := a.r0 + c, r1 := a.r1 + c }
def Tick.shift (t : Tick) (c : Int) : Tick := { t with screen := t.screen + c }

theorem tickErr_translation (a : Axis) (t : Tick) (c : Int) :
    tickErr (a.shift c) (t.shift c) = tickErr a t := by
  simp only [tickErr, Axis.shift, Tick.shift, Axis.span]
  grind

/-- Translating the plot and all ticks together never changes the verdict. -/
theorem ticks_translation_invariant (a : Axis) (ts : List Tick) (c : Int) :
    ticksPass (a.shift c) (ts.map (·.shift c)) = ticksPass a ts := by
  simp only [ticksPass, List.all_map, Function.comp_def, tickOk, tickErr_translation]
  rfl

/-! ## Clip chains and intersections -/

structure Rect where
  x0 : Int
  y0 : Int
  x1 : Int
  y1 : Int
  deriving DecidableEq, Repr

def Rect.w (r : Rect) : Nat := (r.x1 - r.x0).toNat
def Rect.h (r : Rect) : Nat := (r.y1 - r.y0).toNat
def Rect.area (r : Rect) : Nat := r.w * r.h

def inter (a b : Rect) : Rect := ⟨max a.x0 b.x0, max a.y0 b.y0, min a.x1 b.x1, min a.y1 b.y1⟩

/-- Apply clip rectangles innermost-last. -/
def clip : List Rect → Rect → Rect
  | [], x => x
  | c :: cs, x => inter c (clip cs x)

theorem inter_area_le_right (a b : Rect) : (inter a b).area ≤ b.area := by
  unfold Rect.area
  have hw : (inter a b).w ≤ b.w := by simp only [Rect.w, inter]; omega
  have hh : (inter a b).h ≤ b.h := by simp only [Rect.h, inter]; omega
  exact Nat.mul_le_mul hw hh

theorem inter_area_le_left (a b : Rect) : (inter a b).area ≤ a.area := by
  unfold Rect.area
  have hw : (inter a b).w ≤ a.w := by simp only [Rect.w, inter]; omega
  have hh : (inter a b).h ≤ a.h := by simp only [Rect.h, inter]; omega
  exact Nat.mul_le_mul hw hh

theorem intersection_bounded (a b : Rect) : (inter a b).area ≤ min a.area b.area :=
  Nat.le_min.2 ⟨inter_area_le_left a b, inter_area_le_right a b⟩

/-- Adding a clip never increases visible area. -/
theorem clip_chain_antitone (c : Rect) (cs : List Rect) (x : Rect) :
    (clip (c :: cs) x).area ≤ (clip cs x).area := inter_area_le_right _ _

theorem clip_le_subject (cs : List Rect) (x : Rect) : (clip cs x).area ≤ x.area := by
  induction cs with
  | nil => exact Nat.le_refl _
  | cons c cs ih => exact Nat.le_trans (clip_chain_antitone c cs x) ih

/-! ## Target size (WCAG 2.2 SC 2.5.8, minimum) -/

def minTarget : Int := 24 * px

def EffectiveTarget (t : Rect) : Prop := minTarget ≤ t.x1 - t.x0 ∧ minTarget ≤ t.y1 - t.y0

/-- Squared distance between doubled centres (avoids halving). -/
def centreDist2 (a b : Rect) : Int :=
  let dx := (a.x0 + a.x1) - (b.x0 + b.x1)
  let dy := (a.y0 + a.y1) - (b.y0 + b.y1)
  dx * dx + dy * dy

/-- Squared distance from the doubled centre of `t` to the doubled rectangle `o`. -/
def rectDist2 (t o : Rect) : Int :=
  let cx := t.x0 + t.x1
  let cy := t.y0 + t.y1
  let dx := max 0 (max (2 * o.x0 - cx) (cx - 2 * o.x1))
  let dy := max 0 (max (2 * o.y0 - cy) (cy - 2 * o.y1))
  dx * dx + dy * dy

/-- Spacing exception for undersized `t` against target `o`: the 24 px circle centred on
    `t` does not intersect `o`, and if `o` is itself undersized, the two circles do not
    intersect (doubled coordinates: radius 12 px ↦ 24 px, diameter 24 px ↦ 48 px). -/
def spacedFrom (t o : Rect) : Bool :=
  decide (minTarget * minTarget ≤ rectDist2 t o) &&
    ((decide (minTarget ≤ o.x1 - o.x0) && decide (minTarget ≤ o.y1 - o.y0)) ||
      decide ((2 * minTarget) * (2 * minTarget) ≤ centreDist2 t o))

def SpacingException (t : Rect) (others : List Rect) : Prop := ∀ o ∈ others, spacedFrom t o = true

def targetPass (t : Rect) (others : List Rect) : Bool :=
  (decide (minTarget ≤ t.x1 - t.x0) && decide (minTarget ≤ t.y1 - t.y0)) || others.all (spacedFrom t)

theorem passes_target_sound (t : Rect) (others : List Rect) (h : targetPass t others = true) :
    EffectiveTarget t ∨ SpacingException t others := by
  simp only [targetPass, Bool.or_eq_true, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at h
  rcases h with h | h
  · exact Or.inl h
  · exact Or.inr h

/-- A 20 px square button 2 px from a 20 px neighbour (centres 22 px apart) fails. -/
theorem undersized_crowded_fails :
    targetPass ⟨0, 0, 20 * px, 20 * px⟩ [⟨22 * px, 0, 42 * px, 20 * px⟩] = false := by decide

/-- The same 20 px buttons with centres 24 px apart pass by the spacing exception. -/
theorem undersized_spaced_passes :
    targetPass ⟨0, 0, 20 * px, 20 * px⟩ [⟨24 * px, 0, 44 * px, 20 * px⟩, ⟨0, 32 * px, 20 * px, 52 * px⟩] = true := by
  decide

end TasteCheck.Geometry
