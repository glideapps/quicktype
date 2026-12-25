// All names we generate are in Pascal case, so they can't be keywords. These
// are the types and modules that the generated code refers to.
export const forbiddenTypeNames = [
    "Converter",
    "DateOnly",
    "DateTimeOffset",
    "DefaultJsonTypeInfoResolver",
    "Error",
    "Guid",
    "JsonConverter",
    "JsonElement",
    "JsonException",
    "JsonIgnore",
    "JsonIgnoreAttribute",
    "JsonIgnoreCondition",
    "JsonPropertyInfo",
    "JsonPropertyName",
    "JsonPropertyNameAttribute",
    "JsonSerializer",
    "JsonSerializerOptions",
    "JsonTokenType",
    "JsonTypeInfo",
    "JsonValueKind",
    "List",
    "Map",
    "None",
    "Ok",
    "Option",
    "Some",
    "String",
    "System",
    "Utf8JsonReader",
    "Utf8JsonWriter",
] as const;

// Members that records and unions have already.
export const forbiddenMemberNames = [
    "CompareTo",
    "Equals",
    "Finalize",
    "GetHashCode",
    "GetType",
    "MemberwiseClone",
    "ReferenceEquals",
    "ToString",
] as const;

export const forbiddenCaseNames = [
    ...forbiddenMemberNames,
    "Tag",
    "Tags",
] as const;
