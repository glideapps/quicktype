local quicktype = require("TopLevel")

local file = assert(io.open(arg[1], "r"))
local json = file:read("*a")
file:close()

print(quicktype.top_level_to_json(quicktype.top_level_from_json(json)))
