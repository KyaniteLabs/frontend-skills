import TasteCheck.Gate
import TasteCheck.Color
import TasteCheck.Geometry
import TasteCheck.Latch
import TasteCheck.EvalIntegrity

/-!
# Policy vector export

Builds `policy-vectors.json` from the *same* definitions the theorems are about, so every
exported verdict is produced by kernel-checked code paths. The output is deterministic:
fixed key order, no timestamps, integers too large for IEEE doubles emitted as strings.
-/
namespace TasteCheck.ExportPolicy

/-! ## Minimal deterministic JSON -/

inductive J where
  | null
  | bool (b : Bool)
  | int (n : Int)
  | str (s : String)
  | arr (xs : List J)
  | obj (kvs : List (String × J))

def escape (s : String) : String :=
  s.foldl (fun acc c =>
    if c == '"' then acc ++ "\\\""
    else if c == '\\' then acc ++ "\\\\"
    else if c == '\n' then acc ++ "\\n"
    else acc.push c) ""

def quote (s : String) : String := "\"" ++ escape s ++ "\""

mutual
def render (ind : Nat) : J → String
  | .null => "null"
  | .bool b => if b then "true" else "false"
  | .int n => toString n
  | .str s => quote s
  | .arr [] => "[]"
  | .arr xs => "[\n" ++ renderArr (ind + 2) xs ++ "\n" ++ "".pushn ' ' ind ++ "]"
  | .obj [] => "{}"
  | .obj kvs => "{\n" ++ renderObj (ind + 2) kvs ++ "\n" ++ "".pushn ' ' ind ++ "}"
def renderArr (ind : Nat) : List J → String
  | [] => ""
  | [x] => "".pushn ' ' ind ++ render ind x
  | x :: xs => "".pushn ' ' ind ++ render ind x ++ ",\n" ++ renderArr ind xs
def renderObj (ind : Nat) : List (String × J) → String
  | [] => ""
  | [(k, v)] => "".pushn ' ' ind ++ quote k ++ ": " ++ render ind v
  | (k, v) :: kvs => "".pushn ' ' ind ++ quote k ++ ": " ++ render ind v ++ ",\n" ++ renderObj ind kvs
end

def nat (n : Nat) : J := .int n
def big (n : Nat) : J := .str (toString n)
def bools (b : Bool) : J := .bool b

def padLeft (s : String) (n : Nat) : String := "".pushn '0' (n - s.length) ++ s

/-- Exact decimal of `n / d` to 12 places, rounded down (`up = false`) or up. -/
def dec (n d : Nat) (up : Bool) : String :=
  let scale := 10 ^ 12
  let q := if up then (n * scale + d - 1) / d else n * scale / d
  toString (q / scale) ++ "." ++ padLeft (toString (q % scale)) 12

def hexDigit (n : Nat) : Char := "0123456789abcdef".toList.getD n '0'
def hex2 (n : Nat) : String := String.singleton (hexDigit (n / 16)) ++ String.singleton (hexDigit (n % 16))

/-! ## Colour -/

open TasteCheck.Color in
def rgbHex (c : RGB) : String := "#" ++ hex2 c.r ++ hex2 c.g ++ hex2 c.b

open TasteCheck.Color in
def levelName : Level → String
  | .aaBody => "aa_body" | .aaLarge => "aa_large" | .nonText => "non_text"
  | .aaaBody => "aaa_body" | .aaaLarge => "aaa_large"

open TasteCheck.Color in
def levels : List Level := [.aaBody, .aaLarge, .nonText, .aaaBody, .aaaLarge]

open TasteCheck.Color in
def v3 : Verdict3 → String
  | .pass => "pass" | .fail => "fail" | .unknown => "unknown"

open TasteCheck.Color in
def transferVectors : J :=
  .arr ((List.range 256).map fun c =>
    .obj [("code", nat c), ("branch", .str (if isLinearBranch c then "linear" else "power")),
          ("legacy_0_03928_branch", .str (if isLinearBranchLegacy c then "linear" else "power")),
          ("lo", big (linLo c)), ("hi", big (linHi c)), ("exact", bools (linExact c))])

open TasteCheck.Color in
def contrastCases : List (String × Nat × Nat × String) :=
  [ ("white-black", 0xffffff, 0x000000, "maximum ratio, exactly 21"),
    ("equal-colours", 0x777777, 0x777777, "equal luminance, exactly 1"),
    ("rounding-trap-4.50", 0x6d6d6d, 0xefefef, "exact 4.49995 prints as 4.50; must fail AA body"),
    ("just-above-4.50", 0x282828, 0x8e8e8e, "exact 4.50017 passes AA body"),
    ("ratio-4.49", 0x333333, 0x9a9a9a, "exact 4.49003 fails AA body"),
    ("ratio-4.51", 0x636363, 0xdfdfdf, "exact 4.50822 passes AA body"),
    ("rounding-trap-3.00", 0x1b1b1b, 0x666666, "exact 2.99980 prints as 3.00; must fail 3:1"),
    ("just-above-3.00", 0x242424, 0x6d6d6d, "exact 3.0000043 passes 3:1"),
    ("ratio-2.99", 0x030303, 0x5a5a5a, "exact 2.99038 fails 3:1"),
    ("gray-767676-on-white", 0x767676, 0xffffff, "classic lightest AA gray on white"),
    ("gray-777777-on-white", 0x777777, 0xffffff, "classic just-failing gray on white"),
    ("srgb-0.04045-code-10-on-black", 0x0a0a0a, 0x000000, "last linear-branch code"),
    ("srgb-0.04045-code-11-on-black", 0x0b0b0b, 0x000000, "first power-branch code"),
    ("srgb-0.04045-code-10-on-white", 0x0a0a0a, 0xffffff, "last linear-branch code"),
    ("srgb-0.04045-code-11-on-white", 0x0b0b0b, 0xffffff, "first power-branch code"),
    ("pure-red-on-white", 0xff0000, 0xffffff, "saturated primary"),
    ("pure-green-on-black", 0x00ff00, 0x000000, "saturated primary"),
    ("pure-blue-on-white", 0x0000ff, 0xffffff, "saturated primary"),
    ("theme-light-text", 0x1a1714, 0xfaf7f0, "theme-starter light --color-text on --color-bg"),
    ("theme-light-muted", 0x5b5650, 0xfaf7f0, "theme-starter light --color-text-muted on --color-bg"),
    ("theme-dark-text", 0xececec, 0x121212, "theme-starter dark --color-text on --color-bg"),
    ("theme-dark-muted", 0xa0a0a6, 0x121212, "theme-starter dark --color-text-muted on --color-bg") ]

open TasteCheck.Color in
def contrastVector (c : String × Nat × Nat × String) : J :=
  let (id, f, b, note) := c
  let fg := hex f
  let bg := hex b
  let aLo := lumLo fg
  let aHi := lumHi fg
  let bLo := lumLo bg
  let bHi := lumHi bg
  let rLoN := max aLo bLo + off
  let rLoD := min aHi bHi + off
  let rHiN := max aHi bHi + off
  let rHiD := min aLo bLo + off
  .obj [("id", .str id), ("fg", .str (rgbHex fg)), ("bg", .str (rgbHex bg)), ("note", .str note),
        ("fg_lum_lo", big aLo), ("fg_lum_hi", big aHi), ("bg_lum_lo", big bLo), ("bg_lum_hi", big bHi),
        ("ratio_lo", .str (dec rLoN rLoD false)), ("ratio_hi", .str (dec rHiN rHiD true)),
        ("verdicts", .obj (levels.map fun l => (levelName l, .str (v3 (verdict l fg bg)))))]

open TasteCheck.Color in
def themeStarter : Theme :=
  { modes := ["light", "dark", "high-contrast-light", "high-contrast-dark"]
    pairs := [⟨"text", "bg", .aaBody⟩, ⟨"text-muted", "bg", .aaBody⟩]
    palette :=
      [ (("light", "bg"), hex 0xfaf7f0), (("light", "text"), hex 0x1a1714), (("light", "text-muted"), hex 0x5b5650),
        (("dark", "bg"), hex 0x121212), (("dark", "text"), hex 0xececec), (("dark", "text-muted"), hex 0xa0a0a6),
        (("high-contrast-light", "bg"), hex 0xffffff), (("high-contrast-light", "text"), hex 0x000000),
        (("high-contrast-light", "text-muted"), hex 0x1a1a1a),
        (("high-contrast-dark", "bg"), hex 0x000000), (("high-contrast-dark", "text"), hex 0xffffff),
        (("high-contrast-dark", "text-muted"), hex 0xe6e6e6) ] }

open TasteCheck.Color in
def themeWeakMuted : Theme :=
  { themeStarter with
    palette := themeStarter.palette.map fun e => if e.1 == ("light", "text-muted") then (e.1, hex 0x8a8a8a) else e }

open TasteCheck.Color in
def themeMissingDark : Theme :=
  { themeStarter with palette := themeStarter.palette.filter (fun e => e.1 != ("dark", "text-muted")) }

open TasteCheck.Color in
def themeVector (id : String) (t : Theme) : J :=
  .obj [("id", .str id), ("modes", .arr (t.modes.map .str)),
        ("pairs", .arr (t.pairs.map fun p => .obj [("fg", .str p.fg), ("bg", .str p.bg), ("level", .str (levelName p.level))])),
        ("palette", .arr (t.palette.map fun e => .obj [("mode", .str e.1.1), ("token", .str e.1.2), ("color", .str (rgbHex e.2))])),
        ("cells", .arr (t.modes.flatMap fun m => t.pairs.map fun p =>
            .obj [("mode", .str m), ("fg", .str p.fg), ("bg", .str p.bg), ("verdict", .str (v3 (pairVerdict t m p)))])),
        ("matrix_pass", bools (themeMatrixPass t))]

open TasteCheck.Color in
def compositingVectors : J :=
  .arr (([0, 64, 128, 191, 255].flatMap fun a => [(0, 255), (255, 0), (100, 200), (255, 255)].map fun (t, b) => (a, t, b)).map
    fun (a, t, b) => .obj [("alpha_255", nat a), ("top", nat t), ("bottom", nat b),
                           ("scaled_by_255", nat (overScaled 255 a t b))])

open TasteCheck.Color in
def colorSection : J :=
  .obj [("scale", big S), ("luminance_scale", big lumMax), ("offset", big off),
        ("coefficients_1e4", .arr [nat 2126, nat 7152, nat 722]),
        ("levels", .obj (levels.map fun l => (levelName l, .arr [nat l.p, nat l.q]))),
        ("transfer", transferVectors),
        ("pairs", .arr (contrastCases.map contrastVector)),
        ("theme_matrix", .arr [themeVector "theme-starter-hex-tokens" themeStarter,
                               themeVector "weak-muted-light" themeWeakMuted,
                               themeVector "missing-dark-token" themeMissingDark]),
        ("compositing", compositingVectors)]

/-! ## Gate -/

open TasteCheck.Gate in
def rowVectors : List J := Id.run do
  let mut out : List J := []
  for st in ["pass", "fail", "n/a", "unknown", "PASS", ""] do
    for req in [true, false] do
      for na in [true, false] do
        for ver in [true, false] do
          for abs in [true, false] do
            for dup in [0, 1, 2] do
              let c : Check := ⟨1, req, na⟩
              let raw : RawRow := ⟨1, st, ver, abs⟩
              let x : RawCandidate := ⟨true, true, true, [c], List.replicate dup raw⟩
              out := out ++ [.obj [("status", .str st), ("required", bools req), ("na_policy", bools na),
                ("verified", bools ver), ("absence_proven", bools abs), ("row_count", nat dup),
                ("check_ok", bools (checkOk x.parse c)),
                ("verdict", .str (if parseAndEvaluate x == .ship then "SHIP" else "HOLD"))]]
  return out

open TasteCheck.Gate in
def gateCandidates : List (String × RawCandidate) :=
  let cat : List Check := [⟨1, true, false⟩, ⟨2, true, false⟩, ⟨3, false, true⟩]
  let ok : List RawRow := [⟨1, "pass", true, false⟩, ⟨2, "pass", true, false⟩, ⟨3, "pass", true, false⟩]
  [ ("all-pass", ⟨true, true, true, cat, ok⟩),
    ("optional-na-proven", ⟨true, true, true, cat, [⟨1, "pass", true, false⟩, ⟨2, "pass", true, false⟩, ⟨3, "n/a", true, true⟩]⟩),
    ("optional-na-unproven", ⟨true, true, true, cat, [⟨1, "pass", true, false⟩, ⟨2, "pass", true, false⟩, ⟨3, "n/a", true, false⟩]⟩),
    ("required-na", ⟨true, true, true, cat, [⟨1, "n/a", true, true⟩, ⟨2, "pass", true, false⟩, ⟨3, "pass", true, false⟩]⟩),
    ("required-missing", ⟨true, true, true, cat, [⟨2, "pass", true, false⟩, ⟨3, "pass", true, false⟩]⟩),
    ("optional-missing", ⟨true, true, true, cat, [⟨1, "pass", true, false⟩, ⟨2, "pass", true, false⟩]⟩),
    ("duplicate-row", ⟨true, true, true, cat, ok ++ [⟨2, "pass", true, false⟩]⟩),
    ("unknown-status", ⟨true, true, true, cat, [⟨1, "pass", true, false⟩, ⟨2, "passed", true, false⟩, ⟨3, "pass", true, false⟩]⟩),
    ("optional-fail", ⟨true, true, true, cat, [⟨1, "pass", true, false⟩, ⟨2, "pass", true, false⟩, ⟨3, "fail", true, false⟩]⟩),
    ("unverified-pass", ⟨true, true, true, cat, [⟨1, "pass", false, false⟩, ⟨2, "pass", true, false⟩, ⟨3, "pass", true, false⟩]⟩),
    ("stray-row", ⟨true, true, true, cat, ok ++ [⟨9, "pass", true, false⟩]⟩),
    ("policy-invalid", ⟨false, true, true, cat, ok⟩),
    ("stale-source", ⟨true, false, true, cat, ok⟩),
    ("evidence-incomplete", ⟨true, true, false, cat, ok⟩),
    ("duplicate-catalog-id", ⟨true, true, true, cat ++ [⟨1, false, true⟩], ok⟩) ]

open TasteCheck.Gate in
def gateCandidateVector (c : String × RawCandidate) : J :=
  let (id, x) := c
  .obj [("id", .str id), ("policy_valid", bools x.policyValid), ("source_current", bools x.sourceCurrent),
        ("evidence_complete", bools x.evidenceComplete),
        ("catalog", .arr (x.catalog.map fun k => .obj [("id", nat k.id), ("required", bools k.required), ("na_policy", bools k.naPolicy)])),
        ("rows", .arr (x.rows.map fun r => .obj [("check_id", nat r.checkId), ("status", .str r.status),
            ("verified", bools r.verified), ("absence_proven", bools r.absenceProven)])),
        ("verdict", .str (if parseAndEvaluate x == .ship then "SHIP" else "HOLD"))]

def gateSection : J :=
  .obj [("row_vectors", .arr rowVectors), ("candidates", .arr (gateCandidates.map gateCandidateVector))]

/-! ## Geometry -/

open TasteCheck.Geometry in
def concentricVectors : J :=
  .arr (([0, 4, 8, 12, 16, 24, 9999].flatMap fun r => [0, 4, 8, 12, 16, 24].map fun p => (r, p)).map
    fun (r, p) => .obj [("outer_px", .int r), ("pad_px", .int p),
                        ("outer_lu", .int (r * px)), ("pad_lu", .int (p * px)),
                        ("inner_lu", .int (concentricRadius (r * px) (p * px)))])

open TasteCheck.Geometry in
def nestCases : List (String × Nest) :=
  [ ("concentric-card", ⟨16 * px, 1 * px, 8 * px, 320 * px, 200 * px, 7 * px, false⟩),
    ("pinched-same-radius", ⟨12 * px, 0, 8 * px, 320 * px, 200 * px, 12 * px, false⟩),
    ("pill-child", ⟨12 * px, 0, 8 * px, 320 * px, 200 * px, 9999 * px, true⟩),
    ("pad-swallows-corner", ⟨6 * px, 0, 8 * px, 320 * px, 200 * px, 0, false⟩),
    ("no-inner-room", ⟨12 * px, 2 * px, 40 * px, 80 * px, 200 * px, 0, false⟩) ]

open TasteCheck.Geometry in
def nestVector (c : String × Nest) : J :=
  let (id, n) := c
  .obj [("id", .str id), ("outer_radius_lu", .int n.outerRadius), ("border_lu", .int n.border), ("pad_lu", .int n.pad),
        ("outer_width_lu", .int n.outerWidth), ("outer_height_lu", .int n.outerHeight),
        ("child_radius_lu", .int n.childRadius), ("child_is_pill", bools n.childIsPill),
        ("expected_child_radius_lu", .int n.expectedChildRadius), ("ok", bools (nestOk n))]

open TasteCheck.Geometry in
def spacingVector (id : String) (l : List Nat) : J :=
  .obj [("id", .str id), ("scale_px", .arr (l.map nat)), ("strictly_increasing", bools (chainLt l)),
        ("proximity_separated", bools (separated l)), ("on_2px_grid", bools (onGrid 2 l))]

open TasteCheck.Geometry in
def clampCases : List (String × ClampSpec) :=
  [ ("body-clamp(1rem,0.9rem+0.5vw,1.25rem)", ⟨1600, 1440, 50, 2000⟩),
    ("heading-clamp(1.75rem,1.2rem+2.5vw,3.5rem)", ⟨2800, 1920, 250, 5600⟩),
    ("display-clamp(2rem,8vw,6rem)", ⟨3200, 0, 800, 9600⟩),
    ("pure-vw-4vw", ⟨0, 0, 400, 1000000⟩),
    ("fixed-1rem", ⟨1600, 1600, 0, 1600⟩) ]

open TasteCheck.Geometry in
def clampVector (c : String × ClampSpec) : J :=
  let (id, s) := c
  .obj [("id", .str id), ("min_centipx", nat s.minC), ("base_centipx", nat s.baseC),
        ("slope_centivw", nat s.slope), ("max_centipx", nat s.maxC),
        ("max_le_2_5_min", bools (2 * s.maxC ≤ 5 * s.minC)),
        ("samples", .arr (widths.flatMap fun w => [100, 200, 500].map fun z =>
            .obj [("viewport_px", nat w), ("zoom_pct", nat z), ("size_micropx", nat (evalU s z w))])),
        ("reaches_200_at_500_all_widths", bools (widths.all fun w => 2 * evalU s 100 w ≤ evalU s 500 w)),
        ("doubles_at_200_all_widths", bools (widths.all fun w => 2 * evalU s 100 w ≤ evalU s 200 w))]

open TasteCheck.Geometry in
def clampOrder : J :=
  .arr ((clampCases.flatMap fun a => clampCases.map fun b => (a, b)).filterMap fun (a, b) =>
    if a.1 == b.1 then none else
    some (.obj [("lower", .str a.1), ("upper", .str b.1),
      ("non_inverted_all_samples", bools (widths.all fun w => [100, 200, 500].all fun z => evalU a.2 z w ≤ evalU b.2 z w))]))

open TasteCheck.Geometry in
def tickAxis : Axis := ⟨0, 100, 0, 400 * px, 1 * px⟩

open TasteCheck.Geometry in
def tickCases : List (String × Axis × List Tick) :=
  [ ("exact", tickAxis, [⟨0, 0⟩, ⟨25, 100 * px⟩, ⟨50, 200 * px⟩, ⟨75, 300 * px⟩, ⟨100, 400 * px⟩]),
    ("half-px-jitter", tickAxis, [⟨0, 32⟩, ⟨25, 100 * px - 32⟩, ⟨50, 200 * px⟩, ⟨100, 400 * px + 32⟩]),
    ("one-px-boundary", tickAxis, [⟨50, 201 * px⟩]),
    ("two-px-drift", tickAxis, [⟨0, 0⟩, ⟨50, 202 * px⟩]),
    ("non-zero-baseline-lie", ⟨20, 100, 0, 400 * px, 1 * px⟩, [⟨60, 200 * px⟩, ⟨40, 160 * px⟩]),
    ("inverted-y-axis", ⟨0, 10, 300 * px, 0, 1 * px⟩, [⟨0, 300 * px⟩, ⟨5, 150 * px⟩, ⟨10, 0⟩]),
    ("empty-domain", ⟨5, 5, 0, 400 * px, 1 * px⟩, [⟨5, 0⟩]) ]

open TasteCheck.Geometry in
def tickVector (c : String × Axis × List Tick) : J :=
  let (id, a, ts) := c
  .obj [("id", .str id), ("d0", .int a.d0), ("d1", .int a.d1), ("r0_lu", .int a.r0), ("r1_lu", .int a.r1),
        ("tol_lu", .int a.tol),
        ("ticks", .arr (ts.map fun t => .obj [("value", .int t.value), ("screen_lu", .int t.screen),
            ("err_scaled", .int (tickErr a t)), ("ok", bools (tickOk a t))])),
        ("pass", bools (ticksPass a ts))]

open TasteCheck.Geometry in
def rectJ (r : Rect) : J := .arr [.int r.x0, .int r.y0, .int r.x1, .int r.y1]

open TasteCheck.Geometry in
def clipCases : List (String × List Rect × Rect) :=
  [ ("no-clip", [], ⟨0, 0, 100, 50⟩),
    ("single-overflow-hidden", [⟨0, 0, 60, 60⟩], ⟨10, 10, 100, 50⟩),
    ("nested-scrollers", [⟨0, 0, 80, 80⟩, ⟨20, 0, 200, 40⟩], ⟨10, 10, 100, 50⟩),
    ("disjoint-clip", [⟨200, 200, 300, 300⟩], ⟨0, 0, 100, 100⟩) ]

open TasteCheck.Geometry in
def clipVector (c : String × List Rect × Rect) : J :=
  let (id, cs, x) := c
  .obj [("id", .str id), ("clips", .arr (cs.map rectJ)), ("subject", rectJ x),
        ("visible", rectJ (clip cs x)), ("visible_area", nat (clip cs x).area), ("subject_area", nat x.area)]

open TasteCheck.Geometry in
def targetCases : List (String × Rect × List Rect) :=
  [ ("24px-square", ⟨0, 0, 24 * px, 24 * px⟩, [⟨24 * px, 0, 48 * px, 24 * px⟩]),
    ("23.98px-square-beside-24px-target", ⟨0, 0, 24 * px - 1, 24 * px - 1⟩, [⟨24 * px, 0, 48 * px, 24 * px⟩]),
    ("20px-centres-24px-apart", ⟨0, 0, 20 * px, 20 * px⟩, [⟨24 * px, 0, 44 * px, 20 * px⟩]),
    ("20px-centres-22px-apart", ⟨0, 0, 20 * px, 20 * px⟩, [⟨22 * px, 0, 42 * px, 20 * px⟩]),
    ("20px-near-large-target", ⟨0, 0, 20 * px, 20 * px⟩, [⟨21 * px, 0, 121 * px, 48 * px⟩]),
    ("16px-isolated", ⟨0, 0, 16 * px, 16 * px⟩, []) ]

open TasteCheck.Geometry in
def targetVector (c : String × Rect × List Rect) : J :=
  let (id, t, os) := c
  .obj [("id", .str id), ("target", rectJ t), ("others", .arr (os.map rectJ)), ("pass", bools (targetPass t os))]

open TasteCheck.Geometry in
def geometrySection : J :=
  .obj [("layout_unit_per_px", .int px),
        ("concentric", concentricVectors), ("nest", .arr (nestCases.map nestVector)),
        ("spacing", .arr [spacingVector "semantic-hierarchy" hierarchyPx,
                          spacingVector "linear-4px-ladder" [4, 8, 12, 16, 20, 24],
                          spacingVector "modular-1.5" [4, 6, 9, 14, 21, 32],
                          spacingVector "inverted" [8, 4, 16],
                          spacingVector "odd-step" [4, 7, 12, 24]]),
        ("clamp", .arr (clampCases.map clampVector)), ("clamp_order", clampOrder),
        ("ticks", .arr (tickCases.map tickVector)), ("clip", .arr (clipCases.map clipVector)),
        ("targets", .arr (targetCases.map targetVector))]

/-! ## Latch -/

open TasteCheck.Latch in
def outcomeName : Outcome → String
  | .ship => "SHIP" | .hold => "HOLD" | .error => "ERROR"

open TasteCheck.Latch in
def allSeqs : Nat → List (List Outcome)
  | 0 => [[]]
  | n + 1 => allSeqs n ++ ((allSeqs n).filter (·.length == n)).flatMap fun s => [.ship, .hold, .error].map (s ++ [·])

open TasteCheck.Latch in
def fsmVectors : J :=
  .arr ((allSeqs 3).map fun s =>
    .obj [("moves", .arr (s.map (.str ∘ outcomeName))),
          ("result", match run none s with
            | none => .str "ILLEGAL"
            | some none => .str "PENDING"
            | some (some o) => .str (outcomeName o))])

open TasteCheck.Latch in
inductive Op | record (t : Nat) (o : Outcome) | lost (t : Nat)

open TasteCheck.Latch in
def stepWith (fixed : Bool) (s : St) : Op → St
  | .record t o => if fixed then recordFixed s ⟨t, o⟩ else recordCurrent s ⟨t, o⟩
  | .lost t => failWrite s t

open TasteCheck.Latch in
def opJ : Op → J
  | .record t o => .obj [("op", .str "record"), ("target", nat t), ("verdict", .str (outcomeName o))]
  | .lost t => .obj [("op", .str "write_failed"), ("target", nat t)]

open TasteCheck.Latch in
def traceVector (id : String) (ops : List Op) : J :=
  let go (fixed : Bool) : List J := Id.run do
    let mut s : St := ⟨[], []⟩
    let mut out : List J := []
    for op in ops do
      s := stepWith fixed s op
      out := out ++ [bools (eligible s 1)]
    return out
  .obj [("id", .str id), ("target", nat 1), ("ops", .arr (ops.map opJ)),
        ("eligible_current", .arr (go false)), ("eligible_fixed", .arr (go true))]

open TasteCheck.Latch in
def latchSection : J :=
  .obj [("fsm_runs", fsmVectors),
        ("ledger_traces", .arr [
          traceVector "stale-ship-error-reopen" [.record 1 .ship, .lost 1, .record 1 .error],
          traceVector "lost-hold-then-hold" [.record 1 .ship, .lost 1, .record 1 .hold],
          traceVector "lost-then-ship" [.record 1 .hold, .lost 1, .record 1 .ship],
          traceVector "other-target-error" [.record 1 .ship, .lost 1, .record 2 .error, .record 2 .ship],
          traceVector "ship-then-error" [.record 1 .ship, .record 1 .error] ])]

/-! ## Evaluation integrity -/

open TasteCheck.EvalIntegrity in
def liftName : LiftVerdict → String
  | .improved => "improved" | .regressed => "regressed" | .noMaterialLift => "no_material_lift"

open TasteCheck.EvalIntegrity in
def liftCases : List (String × List (List Int) × List Pref × List (List Label)) :=
  let p3 : List Pref := [.A, .A, .A]
  let nf : List (List Label) := [[], [], []]
  [ ("exact-0.60-arrangement-1", [[1, 0, 0, 0, 0], [0, 2, 2, 2, 1], [0, 0, 0, 0, 1]], p3, nf),
    ("exact-0.60-arrangement-2", [[2, 2, 2, 2, 1], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], p3, nf),
    ("exact-0.60-arrangement-3", [[1, 1, 1, 0, 0], [1, 1, 1, 0, 0], [0, 0, 1, 1, 1]], p3, nf),
    ("exact-0.60-arrangement-4", [[1, 2, 2, 0, 2], [0, 2, -2, -1, -1], [2, 0, 2, 1, -1]], p3, nf),
    ("below-0.60", [[1, 0, 0, 0, 0], [0, 2, 2, 2, 0], [0, 0, 0, 0, 1]], p3, nf),
    ("above-0.60", [[1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [0, 0, 0, 0, 0]], p3, nf),
    ("mandatory-floor-hit", [[2, 2, 2, 2, -1], [2, 2, 2, 2, 0], [2, 2, 2, 2, 0]], p3, nf),
    ("hard-regression-veto", [[2, 2, 2, 2, 2], [2, 2, 2, 2, 2], [2, 2, 2, 2, 2]], p3, [[.A], [], []]),
    ("baseline-flag-not-veto", [[2, 2, 2, 2, 2], [2, 2, 2, 2, 2], [2, 2, 2, 2, 2]], p3, [[.B], [], []]),
    ("one-preference-only", [[2, 2, 2, 2, 2], [2, 2, 2, 2, 2], [2, 2, 2, 2, 2]], [.A, .tie, .B], nf),
    ("two-preferences-one-tie", [[2, 2, 2, 2, 2], [2, 2, 2, 2, 2], [2, 2, 2, 2, 2]], [.A, .tie, .A], nf) ]

open TasteCheck.EvalIntegrity in
def prefName : Pref → String
  | .A => "A" | .B => "B" | .tie => "tie"

open TasteCheck.EvalIntegrity in
def labelName : Label → String
  | .A => "A" | .B => "B"

open TasteCheck.EvalIntegrity in
def buildJs (ds : List (List Int)) (ps : List Pref) (fs : List (List Label)) : List Judgment :=
  (ds.zip (ps.zip fs)).map fun (d, p, f) => ⟨d.map (· + 3), d.map (fun _ => 3), p, f⟩

open TasteCheck.EvalIntegrity in
def liftVector (c : String × List (List Int) × List Pref × List (List Label)) : J :=
  let (id, ds, ps, fs) := c
  let js := buildJs ds ps fs
  .obj [("id", .str id), ("dimensions", nat 5),
        ("judgments", .arr (js.map fun j => .obj [
            ("A", .arr (j.scoresA.map .int)), ("B", .arr (j.scoresB.map .int)),
            ("preference", .str (prefName j.pref)), ("hard_flags", .arr (j.hardFlags.map (.str ∘ labelName)))])),
        ("total_delta_A", .int (totalDelta js .A 5)), ("total_delta_B", .int (totalDelta js .B 5)),
        ("verdict_upgraded_A", .str (liftName (liftVerdict js .A 5))),
        ("verdict_upgraded_B", .str (liftName (liftVerdict js .B 5)))]

open TasteCheck.EvalIntegrity in
def evalSection : J :=
  .obj [("paired_lift", .arr (liftCases.map liftVector)),
        ("thresholds", .obj [("mean_delta", .arr [nat 3, nat 5]), ("mandatory_dimension_floor", .arr [.int (-1), nat 4]),
                             ("upgraded_preference_count", nat 2), ("judgments", nat 3)]),
        ("blinding", .arr ([false, true].map fun s =>
            let m := mask "baseline" "candidate" s
            .obj [("swap", bools s), ("shown", .arr [.str m.1, .str m.2]),
                  ("unmasked", .arr [.str (unmask m s).1, .str (unmask m s).2])]))]

/-! ## Document -/

def document : J :=
  .obj [("schema", .str "tastecheck.lean-policy-vectors/v1"),
        ("generator", .str "lake exe exportPolicy (verification/lean)"),
        ("lean_version", .str Lean.versionString),
        ("modules", .arr (["TasteCheck.Gate", "TasteCheck.Color", "TasteCheck.Geometry", "TasteCheck.Latch",
                            "TasteCheck.EvalIntegrity"].map .str)),
        ("gate", gateSection), ("color", colorSection), ("geometry", geometrySection),
        ("latch", latchSection), ("eval", evalSection)]

def renderDocument : String := render 0 document ++ "\n"

end TasteCheck.ExportPolicy
