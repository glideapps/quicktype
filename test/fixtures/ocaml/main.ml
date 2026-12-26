let () =
  In_channel.with_open_bin Sys.argv.(1) In_channel.input_all
  |> TopLevel.top_level_of_string |> TopLevel.top_level_to_string
  |> print_endline
