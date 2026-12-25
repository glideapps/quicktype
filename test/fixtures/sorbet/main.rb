require './TopLevel.rb'

# The generated code is inside of modules if there is a namespace.
scope = defined?(Quick::Type) ? Quick::Type : Object
json = File.read(ARGV.fetch(0))

if scope.const_defined?(:TopLevelConverter, false)
  converter = scope.const_get(:TopLevelConverter)
  puts converter.to_json(converter.from_json!(json))
else
  puts scope.const_get(:TopLevel).from_json!(json).to_json
end
