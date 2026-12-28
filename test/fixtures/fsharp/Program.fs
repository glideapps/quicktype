module Program

open System.IO
open QuickType

[<EntryPoint>]
let main args =
    File.ReadAllText args[0] |> TopLevel.fromJson |> TopLevel.toJson |> printfn "%s"
    0
