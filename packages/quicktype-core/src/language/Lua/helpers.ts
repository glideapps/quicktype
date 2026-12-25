/**
 * The parts of the generated code that check and convert values. Converters
 * are functions that take a value, its path for error messages, and whether
 * we're writing JSON, as opposed to reading it. Each helper comes with the
 * others that it needs, which have to come before it.
 */
interface Helper {
    needs: readonly HelperName[];
    source: string;
}

export type HelperName =
    | "fail"
    | "is_array"
    | "any"
    | "null"
    | "primitive"
    | "integer"
    | "enum"
    | "nullable"
    | "optional"
    | "array"
    | "check_object"
    | "map"
    | "object"
    | "union"
    | "ref"
    | "read"
    | "write";

/** In the order in which they are emitted */
export const helpers: Readonly<Record<HelperName, Helper>> = {
    fail: {
        needs: [],
        source: `local function fail(expected, value, path)
    local actual = value == cjson.null and "null" or type(value)
    error(("Expected %s at %s but got %s"):format(expected, path, actual), 0)
end`,
    },
    is_array: {
        needs: [],
        source: `local function is_array(value)
    return type(value) == "table" and (getmetatable(value) == cjson.array_mt or #value > 0)
end`,
    },
    any: {
        needs: ["fail"],
        source: `local function any(value, path, writing)
    if value ~= nil then return value end
    return writing and cjson.null or fail("any value", value, path)
end`,
    },
    null: {
        needs: ["fail"],
        source: `local function null(value, path, writing)
    if value == cjson.null or (writing and value == nil) then return cjson.null end
    return fail("null", value, path)
end`,
    },
    primitive: {
        needs: ["fail"],
        source: `local function primitive(name)
    return function(value, path)
        if type(value) ~= name then fail(name, value, path) end
        return value
    end
end`,
    },
    integer: {
        needs: ["fail"],
        source: `local function integer(value, path)
    if type(value) ~= "number" or value % 1 ~= 0 then fail("integer", value, path) end
    return math.tointeger and math.tointeger(value) or value
end`,
    },
    enum: {
        needs: ["fail"],
        source: `local function enum(name, cases)
    local is_case = {}
    for _, case in ipairs(cases) do is_case[case] = true end
    return function(value, path)
        if value == nil or not is_case[value] then fail(name, value, path) end
        return value
    end
end`,
    },
    nullable: {
        needs: [],
        source: `local function nullable(convert)
    return function(value, path, writing)
        if value == cjson.null or (writing and value == nil) then return cjson.null end
        return convert(value, path, writing)
    end
end`,
    },
    optional: {
        needs: [],
        source: `local function optional(convert)
    return function(value, path, writing)
        if value == nil then return nil end
        return convert(value, path, writing)
    end
end`,
    },
    array: {
        needs: ["fail", "is_array"],
        source: `local function array(convert)
    return function(value, path, writing)
        local is_empty = writing and type(value) == "table" and next(value) == nil
        if not is_empty and not is_array(value) then fail("array", value, path) end
        local result = setmetatable({}, cjson.array_mt)
        for i = 1, #value do
            result[i] = convert(value[i], path .. "[" .. i .. "]", writing)
        end
        return result
    end
end`,
    },
    check_object: {
        needs: ["fail", "is_array"],
        source: `local function check_object(name, value, path)
    if type(value) ~= "table" or is_array(value) then fail(name, value, path) end
end`,
    },
    map: {
        needs: ["check_object"],
        source: `local function map(convert)
    return function(value, path, writing)
        check_object("object", value, path)
        local result = {}
        for key, item in pairs(value) do
            result[key] = convert(item, path .. "." .. key, writing)
        end
        return result
    end
end`,
    },
    object: {
        needs: ["check_object"],
        source: `local function object(name, properties)
    return function(value, path, writing)
        check_object(name, value, path)
        local result = {}
        for key, convert in pairs(properties) do
            local item = convert(value[key], path .. "." .. key, writing)
            if writing or item ~= cjson.null then result[key] = item end
        end
        return result
    end
end`,
    },
    union: {
        needs: ["fail"],
        source: `local function union(name, members)
    return function(value, path, writing)
        for _, convert in ipairs(members) do
            local ok, result = pcall(convert, value, path, writing)
            if ok then return result end
        end
        return fail(name, value, path)
    end
end`,
    },
    ref: {
        needs: [],
        source: `local function ref(name)
    return function(value, path, writing)
        return types[name](value, path, writing)
    end
end`,
    },
    read: {
        needs: [],
        source: `---@return any
local function read(name, json)
    local value = types[name](cjson.decode(json), name, false)
    if value == cjson.null then return nil end
    return value
end`,
    },
    write: {
        needs: [],
        source: `local function write(name, value)
    return cjson.encode(types[name](value, name, true))
end`,
    },
};
