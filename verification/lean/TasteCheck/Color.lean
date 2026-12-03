/-!
# WCAG 2.2 relative luminance and contrast, in exact integer arithmetic

Models the colour math of `release-gate.mjs` (`luminance`, `computedRatio`) and of
`cdp-qa.mjs` (`lum`, `ratio`, `over`).

* The sRGB transfer `((c/255 + 0.055)/1.055)^2.4` is irrational, so every 8-bit code
  carries a fixed-point **enclosure** `[linLo c, linHi c]` at scale `S = 10^12`. The
  table is untrusted data; `lin_table_certified` makes the kernel check, for each of the
  256 codes, the defining inequality of the floor of the exact value
  (`lo^5 * D^12 ≤ S^5 * N^12 ≤ hi^5 * D^12` on the power branch, since
  `x^2.4 = (x^12)^(1/5)`; `lo * 32946 ≤ S * 10 * c ≤ hi * 32946` on the linear branch).
* Luminance is `2126 R + 7152 G + 722 B` (coefficients scaled by 10^4), so luminance
  lives in `[0, 10000 * S]` and the WCAG flare term 0.05 is exactly `off = 500 * S`.
* Threshold verdicts compare by integer cross-multiplication (`q * num ≥ p * den`),
  so nothing is ever rounded up across 4.5:1, 3:1 or 7:1. A verdict is `pass` / `fail`
  only if it holds for every exact value inside the enclosures; otherwise `unknown`.
-/
namespace TasteCheck.Color

/-- Fixed-point scale of linear channel values. -/
def S : Nat := 1000000000000

/-- WCAG flare offset 0.05 in luminance units (luminance scale is `10000 * S`). -/
def off : Nat := 500 * S

/-- Maximum luminance (white). -/
def lumMax : Nat := 10000 * S

/-- `c / 255 ≤ 0.04045`, decided exactly. -/
def isLinearBranch (c : Nat) : Bool := 100000 * c ≤ 4045 * 255

/-- The legacy WCAG 2.0 threshold 0.03928 used by `cdp-qa.mjs`. -/
def isLinearBranchLegacy (c : Nat) : Bool := 100000 * c ≤ 3928 * 255

/-- Power-branch base `(c/255 + 0.055) / 1.055 = powN c / powD`. -/
def powN (c : Nat) : Nat := 1000 * c + 14025
def powD : Nat := 269025

/-- `floor (S * lin c)` for every 8-bit code (generated, then kernel-certified below). -/
def linTable : Array Nat := #[
  0, 303526983, 607053967, 910580950, 1214107934, 1517634917, 1821161901, 2124688884,
  2428215868, 2731742851, 3035269835, 3346535763, 3676507324, 4024717018, 4391442037, 4776953480,
  5181516702, 5605391624, 6048833022, 6512090792, 6995410187, 7499032043, 8023192985, 8568125618,
  9134058702, 9721217320, 10329823029, 10960094006, 11612245179, 12286488356, 12983032342, 13702083047,
  14443843596, 15208514422, 15996293365, 16807375752, 17641954488, 18500220128, 19382360956, 20288563056,
  21219010376, 22173884793, 23153366178, 24157632448, 25186859627, 26241221894, 27320891639, 28426039504,
  29556834437, 30713443732, 31896033073, 33104766570, 34339806808, 35601314875, 36889450401, 38204371595,
  39546235276, 40915196906, 42311410620, 43735029256, 45186204385, 46665086336, 48171824226, 49706565984,
  51269458374, 52860647023, 54480276442, 56128490049, 57805430191, 59511238162, 61246054231, 63010017653,
  64803266692, 66625938643, 68478169844, 70360095696, 72271850682, 74213568380, 76185381481, 78187421805,
  80219820314, 82282707129, 84376211544, 86500462036, 88655586285, 90841711183, 93058962846, 95307466630,
  97587347141, 99898728247, 102241733088, 104616484091, 107023102978, 109461710778, 111932427836, 114435373826,
  116970667758, 119538427988, 122138772229, 124771817560, 127437680435, 130136476690, 132868321553, 135633329655,
  138431615032, 141263291140, 144128470858, 147027266497, 149959789810, 152926151996, 155926463707, 158960835060,
  162029375639, 165132194501, 168269400189, 171441100732, 174647403655, 177888415983, 181164244249, 184474994500,
  187820772300, 191201682740, 194617830441, 198069319559, 201556253794, 205078736390, 208636870145, 212230757414,
  215860500113, 219526199729, 223227957316, 226965873510, 230740048524, 234550582161, 238397573812, 242281122465,
  246201326707, 250158284729, 254152094330, 258182852921, 262250657529, 266355604802, 270497791013, 274677312060,
  278894263476, 283148740429, 287440837726, 291770649817, 296138270798, 300543794415, 304987314069, 309468922817,
  313988713375, 318546778125, 323143209112, 327778098056, 332451536346, 337163615048, 341914424908, 346704056355,
  351532599500, 356400144145, 361306779783, 366252595598, 371237680474, 376262122990, 381326011432, 386429433787,
  391572477749, 396755230725, 401977779832, 407240211901, 412542613483, 417885070848, 423267669986, 428690496613,
  434153636174, 439657173840, 445201194516, 450785782838, 456411023180, 462076999654, 467783796112, 473531496148,
  479320183100, 485149940056, 491020849847, 496932995060, 502886458032, 508881320854, 514917665376, 520995573204,
  527115125705, 533276404010, 539479489012, 545724461370, 552011401511, 558340389634, 564711505704, 571124829464,
  577580440429, 584078417891, 590618840919, 597201788363, 603827338855, 610495570807, 617206562419, 623960391675,
  630757136346, 637596873994, 644479681970, 651405637419, 658374817279, 665387298282, 672443156957, 679542469633,
  686685312435, 693871761291, 701101891932, 708375779891, 715693500506, 723055128921, 730460740090, 737910408772,
  745404209540, 752942216776, 760524504675, 768151147247, 775822218317, 783537791526, 791297940332, 799102738014,
  806952257669, 814846572216, 822785754396, 830769876774, 838799011740, 846873231509, 854992608124, 863157213454,
  871367119198, 879622396887, 887923117881, 896269353374, 904661174391, 913098651793, 921581856277, 930110858375,
  938685728457, 947306536733, 955973353249, 964686247894, 973445290398, 982250550333, 991102097113, 1000000000000]

def linLo (c : Nat) : Nat := linTable.getD c 0

/-- The enclosure is a point exactly when the floor is the exact value. -/
def linExact (c : Nat) : Bool :=
  if isLinearBranch c then linLo c * 32946 == S * 10 * c
  else linLo c ^ 5 * powD ^ 12 == S ^ 5 * powN c ^ 12

def linHi (c : Nat) : Nat := if linExact c then linLo c else linLo c + 1

/-- Certificate that `[linLo c, linHi c]` encloses `S * lin c`. -/
def linCertified (c : Nat) : Bool :=
  if isLinearBranch c then
    linLo c * 32946 ≤ S * 10 * c && S * 10 * c ≤ linHi c * 32946
  else
    linLo c ^ 5 * powD ^ 12 ≤ S ^ 5 * powN c ^ 12 && S ^ 5 * powN c ^ 12 ≤ linHi c ^ 5 * powD ^ 12

theorem lin_table_size : linTable.size = 256 := by decide +kernel

theorem lin_table_certified : (List.range 256).all linCertified = true := by decide +kernel

/-- Enclosures are strictly increasing and disjoint across consecutive codes. -/
theorem lin_table_monotone :
    (List.range 255).all (fun c => linHi c < linLo (c + 1)) = true := by decide +kernel

theorem lin_black : linLo 0 = 0 ∧ linHi 0 = 0 := by decide +kernel
theorem lin_white : linLo 255 = S ∧ linHi 255 = S := by decide +kernel

theorem lin_le_one : (List.range 256).all (fun c => linHi c ≤ S) = true := by decide +kernel

/-- The 0.04045 threshold splits the 8-bit codes between 10 and 11. -/
theorem linear_branch_boundary :
    isLinearBranch 10 = true ∧ isLinearBranch 11 = false := by decide

/-- On 8-bit inputs the legacy 0.03928 threshold (cdp-qa.mjs) selects the same branch as
    0.04045 for every code, so the threshold difference is unobservable at 8 bits. -/
theorem legacy_threshold_agrees_on_8bit :
    (List.range 256).all (fun c => isLinearBranch c == isLinearBranchLegacy c) = true := by
  decide +kernel

/-! ## Luminance and contrast over exact luminances -/

structure RGB where
  r : Nat
  g : Nat
  b : Nat
  deriving DecidableEq, Repr

def lumLo (c : RGB) : Nat := 2126 * linLo c.r + 7152 * linLo c.g + 722 * linLo c.b
def lumHi (c : RGB) : Nat := 2126 * linHi c.r + 7152 * linHi c.g + 722 * linHi c.b

/-- Contrast ratio of two exact luminances, as numerator / denominator. -/
def ratioNum (a b : Nat) : Nat := max a b + off
def ratioDen (a b : Nat) : Nat := min a b + off

theorem contrast_bounds (a b : Nat) (ha : a ≤ lumMax) (hb : b ≤ lumMax) :
    ratioDen a b ≤ ratioNum a b ∧ ratioNum a b ≤ 21 * ratioDen a b := by
  simp only [ratioNum, ratioDen, off, lumMax, S] at *
  omega

theorem contrast_symmetric (a b : Nat) :
    ratioNum a b = ratioNum b a ∧ ratioDen a b = ratioDen b a := by
  simp only [ratioNum, ratioDen]; omega

theorem equal_luminance_ratio_one (a : Nat) : ratioNum a a = ratioDen a a := by
  simp [ratioNum, ratioDen]

theorem ratio_den_pos (a b : Nat) : 0 < ratioDen a b := by
  simp only [ratioDen, off, S]; omega

def white : RGB := ⟨255, 255, 255⟩
def black : RGB := ⟨0, 0, 0⟩

theorem white_exact : lumLo white = lumMax ∧ lumHi white = lumMax := by decide +kernel
theorem black_exact : lumLo black = 0 ∧ lumHi black = 0 := by decide +kernel

theorem black_white_ratio_21 :
    ratioNum (lumLo white) (lumLo black) = 21 * ratioDen (lumLo white) (lumLo black) := by
  decide +kernel

/-! ## WCAG levels and sound threshold verdicts -/

/-- Requirement levels with exact rational thresholds `p / q`. -/
inductive Level
  | aaBody      -- 4.5 : 1 (SC 1.4.3, normal text)
  | aaLarge     -- 3 : 1   (SC 1.4.3, large / bold-large text)
  | nonText     -- 3 : 1   (SC 1.4.11, UI components, focus, borders)
  | aaaBody     -- 7 : 1   (SC 1.4.6)
  | aaaLarge    -- 4.5 : 1 (SC 1.4.6, large)
  deriving DecidableEq, Repr

def Level.p : Level → Nat
  | .aaBody => 9 | .aaLarge => 3 | .nonText => 3 | .aaaBody => 7 | .aaaLarge => 9
def Level.q : Level → Nat
  | .aaBody => 2 | .aaLarge => 1 | .nonText => 1 | .aaaBody => 1 | .aaaLarge => 2

/-- Exact requirement on exact luminances: `(max + 0.05)/(min + 0.05) ≥ p/q`. -/
def Meets (l : Level) (a b : Nat) : Prop := l.p * ratioDen a b ≤ l.q * ratioNum a b

inductive Verdict3 | pass | fail | unknown
  deriving DecidableEq, Repr

/-- Interval verdict: pass/fail only when every exact value in the enclosures agrees. -/
def verdictOn (l : Level) (aLo aHi bLo bHi : Nat) : Verdict3 :=
  if l.p * (bHi + off) ≤ l.q * (aLo + off) || l.p * (aHi + off) ≤ l.q * (bLo + off) then .pass
  else if l.q * (max aHi bHi + off) < l.p * (min aLo bLo + off) then .fail
  else .unknown

def verdict (l : Level) (fg bg : RGB) : Verdict3 :=
  verdictOn l (lumLo fg) (lumHi fg) (lumLo bg) (lumHi bg)

/-- **No upward rounding.** A `pass` verdict implies the exact requirement for every pair of
    exact luminances inside the enclosures. Exact values are taken on any refinement
    `K` of the fixed-point grid, so the statement holds at arbitrary precision. -/
theorem aa_pass_sound (l : Level) (aLo aHi bLo bHi K a b : Nat)
    (hv : verdictOn l aLo aHi bLo bHi = .pass)
    (ha : aLo * K ≤ a ∧ a ≤ aHi * K) (hb : bLo * K ≤ b ∧ b ≤ bHi * K) :
    l.p * (min a b + off * K) ≤ l.q * (max a b + off * K) := by
  unfold verdictOn at hv
  split at hv
  · rename_i h
    simp only [Bool.or_eq_true, decide_eq_true_eq] at h
    rcases h with h | h
    · have := Nat.mul_le_mul_right K h
      simp only [Nat.add_mul, Nat.mul_assoc] at this
      cases l <;> simp only [Level.p, Level.q] at * <;> omega
    · have := Nat.mul_le_mul_right K h
      simp only [Nat.add_mul, Nat.mul_assoc] at this
      cases l <;> simp only [Level.p, Level.q] at * <;> omega
  · split at hv <;> simp at hv

/-- A `fail` verdict implies the exact requirement fails for every enclosed pair. -/
theorem aa_fail_sound (l : Level) (aLo aHi bLo bHi K a b : Nat)
    (hv : verdictOn l aLo aHi bLo bHi = .fail)
    (ha : aLo * K ≤ a ∧ a ≤ aHi * K) (hb : bLo * K ≤ b ∧ b ≤ bHi * K) :
    l.q * (max a b + off * K) < l.p * (min a b + off * K) ∨ K = 0 := by
  unfold verdictOn at hv
  split at hv
  · simp at hv
  · split at hv
    · rename_i _ h
      rcases Nat.eq_zero_or_pos K with hK | hK
      · exact Or.inr hK
      left
      have := Nat.mul_lt_mul_of_pos_right h hK
      simp only [Nat.add_mul, Nat.mul_assoc] at this
      have h1 : max aHi bHi * K = max (aHi * K) (bHi * K) := (Nat.mul_max_mul_right ..).symm
      have h2 : min aLo bLo * K = min (aLo * K) (bLo * K) := (Nat.mul_min_mul_right ..).symm
      cases l <;> simp only [Level.p, Level.q] at * <;> omega
    · simp at hv

/-- Verdicts never disagree with the swap of foreground and background. -/
theorem verdict_symmetric (l : Level) (fg bg : RGB) : verdict l fg bg = verdict l bg fg := by
  unfold verdict verdictOn
  simp only [Bool.or_comm, Nat.max_comm, Nat.min_comm]

/-! ## Alpha compositing (`over` in cdp-qa.mjs) -/

/-- Alpha in `[0, A]`; returns `A * (alpha*top + (1-alpha)*bottom)` exactly. -/
def overScaled (A a top bot : Nat) : Nat := a * top + (A - a) * bot

theorem over_bounds (A a top bot : Nat) (ha : a ≤ A) (ht : top ≤ 255) (hb : bot ≤ 255) :
    overScaled A a top bot ≤ 255 * A := by
  unfold overScaled
  have h1 : a * top ≤ a * 255 := Nat.mul_le_mul_left a ht
  have h2 : (A - a) * bot ≤ (A - a) * 255 := Nat.mul_le_mul_left (A - a) hb
  have h3 : a * 255 + (A - a) * 255 = 255 * A := by
    rw [← Nat.add_mul, Nat.add_sub_cancel' ha, Nat.mul_comm]
  omega

/-- Compositing is a convex combination: it stays between the two input channels. -/
theorem over_between (A a top bot : Nat) (ha : a ≤ A) :
    min top bot * A ≤ overScaled A a top bot ∧ overScaled A a top bot ≤ max top bot * A := by
  unfold overScaled
  have e : ∀ m : Nat, a * m + (A - a) * m = m * A := fun m => by
    rw [← Nat.add_mul, Nat.add_sub_cancel' ha, Nat.mul_comm]
  have l1 : a * min top bot ≤ a * top := Nat.mul_le_mul_left a (Nat.min_le_left ..)
  have l2 : (A - a) * min top bot ≤ (A - a) * bot := Nat.mul_le_mul_left _ (Nat.min_le_right ..)
  have u1 : a * top ≤ a * max top bot := Nat.mul_le_mul_left a (Nat.le_max_left ..)
  have u2 : (A - a) * bot ≤ (A - a) * max top bot := Nat.mul_le_mul_left _ (Nat.le_max_right ..)
  have em := e (min top bot)
  have eM := e (max top bot)
  omega

theorem over_opaque (A top bot : Nat) : overScaled A A top bot = A * top := by
  simp [overScaled]

theorem over_transparent (A top bot : Nat) : overScaled A 0 top bot = A * bot := by
  simp [overScaled]

/-! ## Multi-mode theme contrast matrix -/

structure Pair where
  fg : String
  bg : String
  level : Level
  deriving Repr

structure Theme where
  modes : List String
  pairs : List Pair
  /-- `(mode, token) ↦ colour`; a missing entry fails closed. -/
  palette : List ((String × String) × RGB)

def Theme.resolve (t : Theme) (mode tok : String) : Option RGB := t.palette.lookup (mode, tok)

def pairVerdict (t : Theme) (m : String) (p : Pair) : Verdict3 :=
  match t.resolve m p.fg, t.resolve m p.bg with
  | some f, some b => verdict p.level f b
  | _, _ => .fail

/-- Every required pair passes in every supported mode. -/
def themeMatrixPass (t : Theme) : Bool :=
  t.modes.all fun m => t.pairs.all fun p => pairVerdict t m p == .pass

theorem theme_matrix_sound (t : Theme) (h : themeMatrixPass t = true) :
    ∀ m ∈ t.modes, ∀ p ∈ t.pairs, ∃ f b,
      t.resolve m p.fg = some f ∧ t.resolve m p.bg = some b ∧ verdict p.level f b = .pass := by
  intro m hm p hp
  simp only [themeMatrixPass, List.all_eq_true, beq_iff_eq] at h
  have hv := h m hm p hp
  unfold pairVerdict at hv
  split at hv
  · rename_i f b hf hb; exact ⟨f, b, hf, hb, hv⟩
  · simp at hv

/-- A palette entry missing in one mode blocks the matrix (fail closed). -/
theorem theme_missing_token_fails (t : Theme) (m : String) (p : Pair)
    (hm : m ∈ t.modes) (hp : p ∈ t.pairs) (hmiss : t.resolve m p.fg = none) :
    themeMatrixPass t = false := by
  cases hT : themeMatrixPass t
  · rfl
  · obtain ⟨f, _, hf, _⟩ := theme_matrix_sound t hT m hm p hp
    rw [hmiss] at hf; cases hf

/-! ## Boundary vectors certified by the kernel -/

def hex (v : Nat) : RGB := ⟨v / 65536, (v / 256) % 256, v % 256⟩

/-- #6d6d6d on #efefef has exact ratio 4.49995…, which prints as "4.50" at two decimals;
    it must fail AA body text. -/
theorem rounding_trap_4_50_fails : verdict .aaBody (hex 0x6d6d6d) (hex 0xefefef) = .fail := by
  decide +kernel
/-- #282828 on #8e8e8e: exact ratio 4.50017… passes AA body text. -/
theorem just_above_4_50_passes : verdict .aaBody (hex 0x282828) (hex 0x8e8e8e) = .pass := by
  decide +kernel
/-- #1b1b1b on #666666: exact ratio 2.99980… ("3.00" at two decimals) fails 3:1. -/
theorem rounding_trap_3_00_fails : verdict .nonText (hex 0x1b1b1b) (hex 0x666666) = .fail := by
  decide +kernel
/-- #242424 on #6d6d6d: exact ratio 3.0000043 passes 3:1. -/
theorem just_above_3_00_passes : verdict .nonText (hex 0x242424) (hex 0x6d6d6d) = .pass := by
  decide +kernel
theorem gray_767676_on_white_passes : verdict .aaBody (hex 0x767676) white = .pass := by
  decide +kernel
theorem gray_777777_on_white_fails : verdict .aaBody (hex 0x777777) white = .fail := by
  decide +kernel

end TasteCheck.Color
