import Lean.Elab.Command
import TopLevel
open QuickType

-- The generated theorem must say what it is supposed to.
theorem check (x : TopLevel) : JsonCodec.fromJson (JsonCodec.toJson x) = .ok x :=
  TopLevel.roundTrip x

-- It must have a complete proof that Lean's kernel checked. An unfinished proof
-- uses the axiom `sorryAx`, and `native_decide` has the compiler as an axiom.
run_cmd do
  for axiomName in ← Lean.collectAxioms ``check do
    unless axiomName ∈ [``propext, ``Classical.choice, ``Quot.sound] do
      throwError "The proof depends on the axiom {axiomName}"
