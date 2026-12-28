import TopLevel
open QuickType

def main (args : List String) : IO Unit := do
  let json ← IO.FS.readFile args.head!
  let value ← IO.ofExcept (TopLevel.ofJsonString json)
  IO.println (TopLevel.toJsonString value)
