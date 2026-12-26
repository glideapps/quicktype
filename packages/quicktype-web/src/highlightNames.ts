/**
 * highlight.js finds comments, strings and keywords, but in most languages it
 * leaves the names of types, functions and properties without a color, which
 * is most of what we generate. The patterns here find those names by how they
 * are written and what is around them.
 */

/** The highlight.js scopes of names, see OutputEditor.css */
const scopes = {
	/** Has no color */
	plain: "",
	/** Where a property is declared, which can be named like a keyword */
	field: "attr",
	keyword: "keyword",
	/** Types that come with the language or a library */
	library: "built_in",
	constant: "variable.constant",
	function: "title.function",
	/** Where a property is used */
	member: "property",
	type: "title.class",
} as const;

type NameKind = keyof typeof scopes;

/**
 * Patterns that each match one whole name. The first that matches wins, in the
 * order above. Keep lookbehinds within a line: they run for every name.
 */
type NamePatterns = Partial<Record<NameKind, readonly string[]>>;

interface LanguageNames extends NamePatterns {
	/** Matches an enum, with a group for its cases and one character after it */
	enumBody?: RegExp;
}

const name = String.raw`[A-Za-z_]\w*`;
const typeName = String.raw`[A-Z]\w*`;
/** `MAX_SIZE`. A single word could also be a type, such as `URL`. */
const upperCase = String.raw`[A-Z][A-Z\d]*_[A-Z\d_]*(?!\w)`;
const call = String.raw`${name}(?=\()`;
/** Also `parse<Person>(…)` */
const genericCall = String.raw`${name}(?=(?:<[^()\n;=]*>)?\()`;
const member = String.raw`(?<=\.)[a-z_]\w*`;
/** In languages where names of properties start with a capital */
const anyMember = String.raw`(?<=\.)${name}`;
/** The part of `java.util.List` before the type */
const packagePath = String.raw`(?<=^[ \t]*(?:import|package|using|open|namespace|from)\b[^\n"']*)(?!static\b)[a-z]\w*`;

function words(list: string): string {
	return `(?:${list.trim().split(/\s+/).join("|")})(?!\\w)`;
}

const kotlinLike: LanguageNames = {
	plain: [packagePath],
	constant: [upperCase],
	type: [typeName],
	function: [genericCall],
	member: [member],
};

const typeScript: LanguageNames = {
	// `S.String` and `z.infer` are not properties of our types.
	plain: [String.raw`(?<=\bimport \* as )\w+`],
	library: [
		words("Array Date Error JSON Map Object Promise Record Set Schema String"),
		String.raw`(?<=\bS\.)${typeName}(?!\w|\()`,
		String.raw`(?<=\bPropTypes\.)\w+`,
	],
	constant: [upperCase],
	function: [genericCall],
	member: [member],
	type: [String.raw`_?${typeName}`],
};

const c: LanguageNames = {
	keyword: [words("static const")],
	library: [String.raw`\w+_t(?!\w)`, String.raw`cJSON(?!\w)`],
	field: [
		// `struct Home * home;`, but not `return x;`
		String.raw`${name}(?=;)(?<=^[ \t]+(?![ \t]|return\b)[\w ]+ (?:\* ?)*\w+)`,
	],
	constant: [
		String.raw`NULL(?!\w)`,
		upperCase,
		// `TYPE_Cat`, which is a case of an enum
		String.raw`(?<!\b(?:struct|enum|union) )[A-Z][A-Z\d]*_\w+(?![\w(])`,
		String.raw`cJSON_[A-Z]\w*(?![\w(])`,
	],
	type: [String.raw`(?<=\b(?:struct|enum|union) )${name}`, typeName],
	function: [call],
	member: [String.raw`(?<=\.|->)${name}`],
	enumBody: /\benum \w+ \{([^}]*)\}/g,
};

const languages: Record<string, LanguageNames> = {
	c,
	cpp: {
		keyword: [words("static const")],
		plain: [String.raw`(?:std|nlohmann)(?=::)`, String.raw`(?<=namespace )\w+`],
		library: [
			String.raw`(?<=\b(?:std|boost)::)${name}(?!\w|\()`,
			String.raw`\w+_t(?!\w)`,
			String.raw`json(?!\w)`,
		],
		field: [
			String.raw`${name}(?=;)(?<=^[ \t]+(?![ \t]|return\b|using\b|throw\b|delete\b)[\w:<>,* ]+ \w+)`,
		],
		function: [genericCall],
		constant: [upperCase],
		type: [
			String.raw`(?<=\b(?:struct|class|enum|enum class|union) )${name}`,
			String.raw`${typeName}(?!\w|, \{)`,
		],
		member: [String.raw`(?<=\.|->)${name}`],
		enumBody: /\benum class \w+(?: ?: ?\w+)? \{([^}]*)\}/g,
	},
	crystal: {
		keyword: [words("property getter setter")],
		library: [
			words(
				"Array Bool Float32 Float64 Hash Int32 Int64 JSON Nil Serializable String Time",
			),
		],
		field: [String.raw`(?<=\b(?:property|getter|setter)[?!]? )${name}`],
		type: [typeName],
		function: [call],
		member: [member],
	},
	csharp: {
		plain: [String.raw`(?<=^using [\w.]*)\w+(?=[\w.]*;)`],
		library: [
			words(
				`Boolean Convert CultureInfo DateOnly DateTime DateTimeOffset DateTimeStyles
				Dictionary Enum Exception Guid IDictionary IEnumerable IList JObject JToken
				JsonConvert JsonConverter JsonException JsonReader JsonSerializer
				JsonSerializerOptions JsonSerializerSettings JsonToken JsonTokenType JsonWriter
				KeyValuePair List NotSupportedException Nullable TimeOnly TimeSpan Type
				Utf8JsonReader Utf8JsonWriter Uri`,
			),
		],
		field: [
			String.raw`${name}(?=\s*\{\s*(?:get|set|init)\b)`,
			String.raw`${name}(?=;)(?<=^[ \t]+(?:public|private|internal) [\w<>,?[\]. ]+ \w+)`,
		],
		function: [genericCall],
		constant: [upperCase],
		member: [anyMember],
		type: [typeName],
		enumBody: /\benum \w+\s*\{([^}]*)\}/g,
	},
	dart: {
		library: [
			words(
				"DateTime Duration Function Iterable List Map MapEntry Never Null Object Set String",
			),
		],
		field: [
			String.raw`${name}(?=;)(?<=^[ \t]+(?![ \t]|return\b|throw\b)[\w<>,?. ]+ \w+)`,
			String.raw`(?<=\bthis\.)${name}(?=[,;} \n]|$)`,
			String.raw`(?<=^[ \t]+)${name}(?=: )`,
		],
		constant: [upperCase],
		function: [String.raw`(?<!\w)[a-z_]\w*(?=\()`],
		type: [typeName],
		member: [member],
		enumBody: /\benum \w+ \{([^};]*)[};]/g,
	},
	elixir: {
		library: [
			words(
				"ArgumentError DateTime Enum Jason Kernel List Map Poison String __MODULE__",
			),
			String.raw`(?:any|atom|binary|boolean|float|integer|list|map|number|t)(?=\(\))`,
		],
		// highlight.js calls both keys and atoms symbols.
		field: [String.raw`${name}[?!]?:(?=[ \n])(?<!\b(?:do|else):)`],
		keyword: [String.raw`(?:do|else):(?=[ \n])`],
		type: [typeName],
		function: [String.raw`${name}[?!]?(?=\()`],
		member: [member],
	},
	elm: {
		plain: [words("Jdec Jenc Jpipe"), packagePath],
		library: [
			words(
				"Array Bool Decoder Dict Float Int Json Just List Maybe Nothing Result Set String Value",
			),
		],
		field: [String.raw`(?<=^[ \t]*[{,] )${name}(?= :)`],
		type: [typeName],
		function: [
			String.raw`(?<=^[ \t]*[(,] )[a-z]\w*(?=$)`,
			String.raw`(?<=\b(?:Jdec|Jenc|Jpipe|Dict|List|Array|Result|Maybe)\.)${name}`,
			words("optionalField makeDictEncoder makeListEncoder makeNullableEncoder"),
			String.raw`encode[A-Z]\w*`,
		],
		member: [member],
	},
	fsharp: {
		keyword: [words("private internal")],
		plain: [String.raw`(?<=^open [\w.]*)\w+`],
		field: [String.raw`${name}(?=: )(?<=^[ \t]+\w+)`],
		library: [
			words(
				`DateOnly DateTimeOffset Guid JsonConverter JsonException JsonIgnoreAttribute
				JsonPropertyInfo JsonSerializer JsonSerializerOptions JsonTokenType Map
				TimeOnly Uri option list array`,
			),
		],
		constant: [
			String.raw`(?<=^[ \t]+\| )${typeName}(?=[ \t]*(?:$|of\b))`,
		],
		function: [
			genericCall,
			String.raw`(?<=\.)(?:Write|Get|Read|Parse|To)\w*`,
			String.raw`(?<=\blet (?:private |inline |rec )*)${name}(?= [(\w])`,
		],
		member: [anyMember],
		type: [typeName],
	},
	gleam: {
		plain: [
			String.raw`(?<=^import [\w/]*)\w+`,
			String.raw`(?:decode|dict|int|json|option)(?=\.)`,
		],
		library: [
			words(
				"Bool Decoder Dict Dynamic Float Int Json List Nil Option String",
			),
		],
		constant: [String.raw`(?:True|False|None|Some|Ok|Error)(?!\w)`],
		field: [String.raw`(?<!\bfn \w+\()[a-z]\w*(?=:)`],
		type: [typeName],
		function: [call],
		member: [member],
	},
	go: {
		field: [
			String.raw`(?<=^\t+)${typeName}(?=[ \t]+[^\n\x60]*\x60json:)`,
			// A member of a union: `Integer *int64`
			String.raw`(?<=^\t+)${typeName}(?=[ \t]+(?:\*|\[\]|map\[)[^\n(){}=]*$)`,
			// A constant of an enum: `Cat Type = "cat"`
			String.raw`(?<=^\t+)${typeName}(?= +\w+ = )`,
		],
		library: [String.raw`(?<=\btime\.)Time(?!\w)`, String.raw`(?<=\bjson\.)(?:Decoder|Delim|Number|RawMessage)(?!\w)`],
		function: [call],
		constant: [String.raw`(?<=\bcase [\w, ]*)${typeName}(?=[,:])`],
		type: [typeName, String.raw`(?<=^type )${name}`],
		member: [anyMember],
	},
	haskell: {
		plain: [
			String.raw`(?<=^import (?:qualified )?[\w.]*)\w+`,
		],
		library: [
			words(
				`Array Bool ByteString Double Float FromJSON HashMap Int Integer Just Map Maybe
				Nothing Null Number Object Show Text ToJSON UTCTime Value Vector Eq Ord Generic`,
			),
		],
		field: [String.raw`(?<=^[ \t]*[{,] )[a-z]\w*(?= ::)`],
		type: [typeName],
		function: [
			words(
				"emptyObject decode encode foldMap fmap fail maybe object parseJSON parseText pure return toJSON withObject withText",
			),
			String.raw`(?<=^)[a-z]\w*(?= ::| [^=\n]*=)`,
			String.raw`(?<=^[ \t]*[(,] )[a-z]\w*(?=$)`,
		],
	},
	java: {
		plain: [packagePath],
		library: [
			words(
				`ArrayList Boolean Class Collection DateTimeFormatter DateTimeFormatterBuilder
				Date DeserializationContext Double Float HashMap IOException Integer JsonDeserializer
				JsonGenerator JsonParser JsonProcessingException JsonSerializer List LocalDate Long
				Map Object ObjectMapper ObjectReader ObjectWriter OffsetDateTime OffsetTime
				Optional SerializerProvider SimpleDateFormat SimpleModule String UUID
				ZoneOffset ZonedDateTime`,
			),
		],
		field: [
			String.raw`${name}(?=;)(?<=^[ \t]+(?:public|private|protected) [\w<>,?[\]. ]+ \w+)`,
		],
		function: [call],
		constant: [upperCase],
		type: [typeName],
		member: [member],
		enumBody: /\benum \w+ \{([^;}]*)[;}]/g,
	},
	javascript: typeScript,
	kotlin: {
		...kotlinLike,
		library: [
			words(
				`Any Array ArrayList Boolean Class Collection DeserializationContext Double Float HashMap
				IllegalArgumentException Int JsonGenerator JsonNode JsonObject JsonParser
				JsonValue KClass KSerializer Klaxon List Long Map Nothing Number ObjectMapper
				OffsetDateTime SerializerProvider StdDeserializer StdSerializer String Unit`,
			),
		],
		field: [String.raw`(?<=\b(?:val|var) )${name}(?=:| =)`],
		enumBody: /\benum class \w+\s*(?:\([^)]*\)\s*)?\{([^;}]*)[;}]/g,
	},
	lean: {
		plain: [String.raw`(?<=^(?:import|namespace|open|end)\b.*)\w+`],
		// `name : String` in a structure
		field: [String.raw`(?<=^[ \t]+)(?:${name}|«[^»\n]+»)(?= : )`],
		library: [
			words(
				`Array BEq Bool Except Int Json JsonNumber List Nat Option Repr SizeOf String Unit`,
			),
		],
		// The constructors of enums and unions
		constant: [String.raw`(?<=^[ \t]+\| )(?:${name}|«[^»\n]+»)(?= \(x : |$)`],
		function: [
			String.raw`(?<=\b(?:def|theorem|abbrev) (?:(?:\w|[«»])+\.)?)[a-z][\w?']*(?= )`,
			String.raw`(?<=\b(?:Codec|JsonCodec|NotNull)\.)[a-z][\w?']*`,
			words("toJson fromJson roundTrip notNull"),
		],
		type: [typeName, String.raw`«[A-Z][^»\n]*»`],
		member: [member],
	},
	objectivec: {
		library: [
			words("NSObject BOOL"),
			String.raw`NS(?:Array|Data|Date|Dictionary|Error|Exception|Integer|Mutable|Null|Number|Object|Set|String|UInteger|URL)\w*`,
		],
		keyword: [words("_Nullable _Nonnull")],
		field: [
			String.raw`${name}(?=;)(?<=^@property [^\n]*[ *]\w+)`,
			// The ivar
			String.raw`_[a-z]\w*`,
		],
		constant: [upperCase],
		function: [
			// `[x method]`, `method:` and the declaration `- (void)method`
			String.raw`${name}(?=:(?!:))(?<!\? *[\w.]+)(?<!case \w+)`,
			String.raw`${name}(?=\])(?<=[\w\])] \w+)`,
			String.raw`(?<=^[-+] \([^)\n]*\))${name}`,
			call,
		],
		type: [String.raw`(?!NS[A-Z]|UI[A-Z])${typeName}`],
		member: [member],
	},
	lua: {
		plain: [String.raw`M(?!\w)`, String.raw`(?<=^---@param )${name}`],
		library: [
			// In an annotation
			String.raw`(?<=^---[@|][^\n]*)${words("any boolean integer lightuserdata nil number string table")}`,
		],
		field: [
			String.raw`(?<=^---@field )${name}`,
			String.raw`(?<=^[ \t]+)${name}(?= = )`,
		],
		type: [typeName],
		function: [call],
		member: [member],
	},
	ocaml: {
		// highlight.js takes the name of our parameters for a keyword.
		plain: [String.raw`value(?!\w)(?<!^[ \t]+value|\.value)`],
		field: [String.raw`${name}(?= : )(?<=^[ \t]+\w+)`],
		library: [
			String.raw`\x60[A-Z]\w*`,
			words(
				`Array Fun List Option Safe Some None Type_error Util Yojson
				array bool float int list option string unit`,
			),
			String.raw`(?<=\bSafe\.)t(?!\w)`,
		],
		constant: [typeName],
		function: [
			String.raw`\w+_(?:of|to)_(?:string|yojson)(?!\w)`,
			String.raw`(?<=\b(?:Array|Fun|List|Option|Safe)\.)${name}`,
			String.raw`(?<=^let )${name}(?= [\w=]+ )`,
			words(
				`convert_each ignore member raise required to_array to_assoc to_bool to_float
				to_int to_map to_option to_string to_unit`,
			),
		],
		member: [member, String.raw`(?<=^[ \t]+)${name}(?= = json\b)`],
		type: [
			String.raw`(?<=^(?:type|and) )${name}`,
			String.raw`(?<= (?::|of|\*) \(*)[a-z]\w*`,
		],
	},
	php: {
		// highlight.js takes every return type for a class.
		keyword: [
			String.raw`${words("array bool float int mixed string void self static null")}(?<!function \w+)`,
		],
		library: [
			words(
				"ArrayObject DateTime DateTimeInterface Exception JsonSerializable stdClass DateTimeImmutable InvalidArgumentException",
			),
		],
		constant: [upperCase],
		function: [call],
		type: [typeName],
		member: [String.raw`(?<=->)${name}`],
	},
	pike: {
		plain: [String.raw`Standards(?=\.)`, String.raw`(?<=\bStandards\.)JSON`],
		field: [
			String.raw`${name}(?=; +\/\/ json:)`,
		],
		constant: [String.raw`(?<=^[ \t]+)${name}(?= = "[^\n]*", )`],
		function: [call, String.raw`\w+_from_JSON(?!\w)`],
		type: [typeName],
		member: [member],
	},
	julia: {
		library: [
			words(
				`AbstractDict AbstractVector Any ArgumentError Base BigFloat BigInt Bool Date Dates Dict
				Float64 Int64 JSON JSONStyle Nothing Object Omit String StructStyle StructUtils Type
				Union UUID UUIDs Vector`,
			),
		],
		field: [
			// In a struct, but not a parameter
			String.raw`(?<=^    )${name}(?=::)`,
			String.raw`(?<=^    )${name}(?= = )`,
		],
		function: [String.raw`${name}(?=\()`, String.raw`(?<=@)\w+`],
		type: [typeName],
		member: [member],
		enumBody: /@enum \w+ begin([^]*?)\n(?=end\b)/g,
	},
	protobuf: {
		keyword: [words("syntax message enum")],
		plain: [String.raw`(?<=^package )\w+`, String.raw`[a-z]\w*(?=\.)`],
		library: [
			words("Timestamp ListValue NullValue Struct Value Any"),
			"json_name(?= =)",
		],
		constant: [String.raw`${upperCase}(?= =)`],
		field: [String.raw`${name}(?= = \d)`],
		type: [typeName],
	},
	python: {
		plain: [
			String.raw`(?<=^(?:from|import) [\w.]*)\w+`,
			// A variable, even if it is called `id` or `type`
			String.raw`${name}(?= = )(?<=^[ \t]{8,}\w+)`,
		],
		library: [
			words(
				`Any BaseModel Callable Dict Enum EnumMeta Generic IntEnum List Literal Optional
				StrEnum Type TypeVar TypedDict Union UUID cast dataclass datetime date time`,
			),
		],
		field: [
			// In a class, but not a parameter
			String.raw`(?<=^    )${name}(?=:(?: |$)[^\n]*$)`,
		],
		constant: [
			upperCase,
			// A case of an enum: `CAT = "cat"`
			String.raw`(?<=^    )[A-Z][A-Z\d_]*(?= = )`,
		],
		function: [call],
		type: [typeName],
		member: [member],
	},
	ruby: {
		keyword: [
			words("attribute attr_accessor attr_reader attr_writer extend include require"),
			// Sorbet
			String.raw`(?:const|prop)(?= :)`,
			String.raw`sig(?= \{)`,
			String.raw`enums(?= do\b)`,
		],
		plain: [words("Dry Strict Coercible"), String.raw`T(?=::|\.)`],
		library: [
			words(
				`Array Bool Boolean DateTime Date Decimal Double Enum Float Hash Integer JSON Nil NilClass
				Numeric Sig String Struct Time TypeError Types Utils`,
			),
		],
		field: [String.raw`(?<=\b(?:attr\w+|const|prop) ):${name}[?!]?`, String.raw`${name}[?!]?:(?=[ \n])`],
		type: [typeName],
		function: [
			String.raw`${name}[?!]?(?=\()`,
			String.raw`(?<=\bdef (?:self\.)?)${name}[?!]?`,
			String.raw`(?<=\.)${name}(?:[?!]|(?= [{&]))`,
		],
		member: [member],
	},
	rust: {
		plain: [String.raw`(?<=^(?:pub )?(?:use|extern crate) [\w:]*)[a-z]\w*`],
		library: [
			words(
				"Box HashMap Option Result Serialize Deserialize String Value Vec Some None Ok Err",
			),
		],
		field: [String.raw`(?:r#)?${name}(?=: )(?<=^[ \t]+(?:pub(?:\([^)]*\))? )?[\w#]+)`],
		type: [typeName],
		function: [genericCall],
		member: [member],
		enumBody: /\benum \w+ \{([^}]*)\}/g,
	},
	scala: {
		plain: [packagePath, "_"],
		keyword: [
			words("val var def derives enum given object extends case using or"),
		],
		library: [
			words(
				`Any Array Boolean Decoder Double Encoder Either Float Int JsValue Json List Long
				Map None NullValue Option Right Left Seq Some String Unit ReadWriter Writer Reader AsObject`,
			),
		],
		field: [
			String.raw`(?<=\bval )(?:${name}|\x60[^\x60\n]+\x60)(?= ?:)`,
		],
		constant: [String.raw`(?<=^[ \t]*case )(?:${typeName}|\x60[^\x60\n]+\x60)(?!\w| ?=>|\.|\()`],
		type: [typeName],
		function: [
			String.raw`${name}(?=\(|\[)`,
			String.raw`(?<=\.)(?:widen|map|emap|instance)(?!\w)`,
		],
		member: [member],
	},
	smithy: {
		plain: [String.raw`(?<=^namespace [\w.]*)\w+`],
		library: [
			words(
				`BigDecimal BigInteger Blob Boolean Byte Document Double Float Integer Long
				Short String Timestamp Unit`,
			),
		],
		field: [String.raw`(?:${name}|\x60[^\x60\n]+\x60)(?= ?[:=])`],
		type: [name],
	},
	swift: {
		plain: [String.raw`(?<=^import )\w+`],
		library: [
			words(
				`Any AnyObject Array Bool CodingKey CodingKeys Codable Data Date DateFormatter Decodable
				Decoder DecodingError Dictionary Double Encodable Encoder EncodingError Equatable
				Error Float Hashable ISO8601DateFormatter Int Int64 JSONDecoder JSONEncoder
				NSError NSLocalizedDescriptionKey NSNull NSObject Sendable String URL UUID`,
			),
		],
		field: [
			// `let id: Int`, and the cases of an enum
			String.raw`(?<=^[ \t]+(?:(?:public|private|internal|open|final|@objc|static|dynamic) )*(?:let|var|case) )(?:${name}|\x60\w+\x60)(?=:| = |\(\w|$|\n)`,
		],
		type: [typeName],
		function: [call],
		member: [member],
	},
	typescript: typeScript,
	zig: {
		plain: ["std(?!\\w)"],
		library: [
			String.raw`(?<=\bstd\.json\.)(?:ArrayHashMap|ParseFromValueError|ParseOptions|Value)(?!\w)`,
			String.raw`(?<=\bstd\.mem\.)Allocator(?!\w)`,
		],
		field: [String.raw`(?<=^[ \t]+)${name}(?=: )`],
		type: [typeName],
		function: [call],
		member: [member],
		enumBody: /= enum \{([^}]*)\}/g,
	},
};

interface CompiledNames {
	pattern: RegExp;
	enumBody?: RegExp;
}

const compiled = new Map<string, CompiledNames | undefined>();

function compile(language: string): CompiledNames | undefined {
	const names = languages[language];
	if (names === undefined) return undefined;

	const groups = (Object.keys(scopes) as NameKind[]).flatMap((kind) => {
		const patterns = names[kind];
		return patterns === undefined
			? []
			: [`(?<${kind}>${patterns.join("|")})`];
	});
	return {
		pattern: new RegExp(`(?<![\\w$])(?:${groups.join("|")})`, "gm"),
		enumBody: names.enumBody,
	};
}

export interface FoundName {
	start: number;
	end: number;
	scope: string;
	/** Whether this is a name even if it looks like a keyword */
	isCertain: boolean;
}

const enumCase = /(?<=(?:^|[{,])[ \t]*)[A-Za-z_]\w*(?=[ \t]*(?:[,=(]|$))/gm;

/** Finds names in order. Some may be in comments or strings. */
export function findNames(source: string, language: string): FoundName[] {
	if (!compiled.has(language)) compiled.set(language, compile(language));
	const names = compiled.get(language);
	if (names === undefined) return [];

	const found = new Map<number, FoundName>();
	const add = (start: number, text: string, kind: NameKind) =>
		found.set(start, {
			start,
			end: start + text.length,
			scope: scopes[kind],
			isCertain: kind === "field" || kind === "plain",
		});

	for (const match of source.matchAll(names.pattern)) {
		const kinds = Object.keys(match.groups ?? {}) as NameKind[];
		const kind = kinds.find((key) => match.groups?.[key] !== undefined);
		if (kind !== undefined) add(match.index, match[0], kind);
	}
	if (names.enumBody !== undefined) {
		for (const match of source.matchAll(names.enumBody)) {
			const bodyStart = match.index + match[0].length - 1 - match[1].length;
			for (const { index, 0: text } of match[1].matchAll(enumCase)) {
				add(bodyStart + index, text, "constant");
			}
		}
	}
	return [...found.values()].sort((a, b) => a.start - b.start);
}
