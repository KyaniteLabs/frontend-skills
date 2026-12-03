import TasteCheck.ExportPolicy

/-- `lake exe exportPolicy [out]` writes the kernel-backed policy vectors (default
    `policy-vectors.json` in the current directory). -/
def main (args : List String) : IO UInt32 := do
  let out := args.headD "policy-vectors.json"
  IO.FS.writeFile out TasteCheck.ExportPolicy.renderDocument
  IO.println s!"wrote {out}"
  return 0
