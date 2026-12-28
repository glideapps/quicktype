/** Where a name is used, which determines what it refers to. */
export interface Scope {
    module: Module;
    /** The enclosing namespaces, each followed by a dot, e.g. `A.B.` */
    namespace: string;
}

export interface Location {
    module: Module;
    position: number;
}

export type KeywordName =
    | "any"
    | "bigint"
    | "boolean"
    | "never"
    | "null"
    | "number"
    | "object"
    | "string"
    | "symbol"
    | "undefined"
    | "unknown"
    | "void";

export type LiteralValue = string | number | boolean;

/** Type parameters are compared by identity, so that names cannot clash. */
export interface TypeParameter {
    defaultType?: TypeNode;
    name: string;
}

export interface Property {
    defaultValue?: LiteralValue | null;
    documentation?: string;
    name: string;
    optional: boolean;
    type: TypeNode;
}

export interface TupleElement {
    optional: boolean;
    rest: boolean;
    type: TypeNode;
}

export interface KeywordNode {
    kind: "keyword";
    name: KeywordName;
}

export interface LiteralNode {
    kind: "literal";
    value: LiteralValue;
}

export interface ReferenceNode {
    kind: "reference";
    location: Location;
    name: string;
    scope: Scope;
    typeArguments: TypeNode[];
}

export interface ObjectNode {
    /** The value type of the index signature, if there is one. */
    indexType?: TypeNode;
    kind: "object";
    properties: Property[];
}

export interface UnionNode {
    kind: "union";
    members: TypeNode[];
}

export interface MappedNode {
    constraint: TypeNode;
    kind: "mapped";
    nameType?: TypeNode;
    optional: "add" | "remove" | "keep";
    parameter: TypeParameter;
    valueType: TypeNode;
}

export type TypeNode =
    | KeywordNode
    | LiteralNode
    | ReferenceNode
    | ObjectNode
    | UnionNode
    | MappedNode
    | { kind: "parameter"; parameter: TypeParameter }
    | { elementType: TypeNode; kind: "array" }
    | { elements: TupleElement[]; kind: "tuple" }
    | { kind: "intersection"; members: TypeNode[] }
    | { kind: "keyof"; target: TypeNode }
    | {
          index: TypeNode;
          kind: "indexedAccess";
          location: Location;
          target: TypeNode;
      }
    | { kind: "typeof"; location: Location; name: string; scope: Scope }
    | { kind: "template"; texts: string[]; types: TypeNode[] }
    | { kind: "function" }
    /** Something we can parse, but only report if it is actually used. */
    | { feature: string; kind: "unsupported"; location: Location };

interface DeclarationBase {
    documentation?: string;
    location: Location;
    /** Qualified with the enclosing namespaces, e.g. `A.B.Name` */
    name: string;
    typeParameters: TypeParameter[];
}

export interface AliasDeclaration extends DeclarationBase {
    kind: "alias";
    type: TypeNode;
}

/** An interface or a class. */
export interface InterfaceDeclaration extends DeclarationBase {
    baseTypes: TypeNode[];
    body: ObjectNode;
    kind: "interface";
}

export interface EnumMember {
    name: string;
    /** `undefined` if we cannot evaluate the member's initializer. */
    value: string | number | undefined;
}

export interface EnumDeclaration extends DeclarationBase {
    kind: "enum";
    members: EnumMember[];
}

export type Declaration =
    | AliasDeclaration
    | InterfaceDeclaration
    | EnumDeclaration;

export interface ImportedName {
    /** `*` for the whole module. */
    name: string;
    specifier: string;
}

export interface Module {
    declarations: Map<string, Declaration>;
    /** The name of the declaration that is the default export. */
    defaultExport: string | undefined;
    /** Local names exported under a different name. */
    exportAliases: Map<string, string>;
    fileName: string | undefined;
    imports: Map<string, ImportedName>;
    /** Names that are exported from other modules. */
    reexports: Map<string, ImportedName>;
    source: string;
    /** Modules whose exports are all exported again. */
    starExports: string[];
    /** Types of variables, for `typeof`. */
    variables: Map<string, TypeNode>;
}

export function keyword(name: KeywordName): KeywordNode {
    return { kind: "keyword", name };
}
