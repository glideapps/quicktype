using JSON

include("TopLevel.jl")

# The generated code is in a module if there is a namespace.
generated = @isdefined(QuickType) ? QuickType : Main
TopLevelType = generated.TopLevel

text = read(ARGS[1], String)
output = JSON.json(generated.from_json(TopLevelType, JSON.parse(text)))

# Structs also work with JSON's own function.
if isdefined(generated, :JSONObject) && TopLevelType <: generated.JSONObject
    JSON.json(JSON.parse(text, TopLevelType)) == output || error("JSON.parse has another result")
end

println(output)
