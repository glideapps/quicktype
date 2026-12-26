import { iterableFirst, mapFromObject, setMap } from "collection-utils";
import { Kind } from "graphql";
import * as graphql from "graphql/language";
import type {
    DirectiveNode,
    DocumentNode,
    FieldNode,
    FragmentDefinitionNode,
    OperationDefinitionNode,
    SelectionNode,
    SelectionSetNode,
} from "graphql/language/ast";
import {
    type ClassProperty,
    type Input,
    type RunContext,
    StringTypes,
    type TypeAttributes,
    type TypeBuilder,
    TypeNames,
    type TypeRef,
    UnionType,
    assertNever,
    derefTypeRef,
    emptyTypeAttributes,
    makeNamesTypeAttributes,
    messageAssert,
    namesTypeAttributeKind,
    panic,
    removeNullFromUnion,
} from "quicktype-core";

import { type GraphQLSchema, TypeKind } from "./GraphQLSchema";

interface GQLType {
    description?: string;
    enumValues?: EnumValue[];
    fields?: Field[];
    inputFields?: InputValue[];
    interfaces?: GQLType[];
    kind: TypeKind;
    name?: string;
    ofType?: GQLType;
    possibleTypes?: GQLType[];
}

interface EnumValue {
    description?: string;
    name: string;
}

interface Field {
    args: InputValue[];
    description?: string;
    name: string;
    type: GQLType;
}

interface InputValue {
    defaultValue?: string;
    description?: string;
    name: string;
    type: GQLType;
}

// This field exists on all types, so it's not in the schema.
const typenameField: Field = {
    name: "__typename",
    type: {
        kind: TypeKind.NON_NULL,
        ofType: { kind: TypeKind.SCALAR, name: "String" },
    },
    args: [],
};

function getField(t: GQLType, name: string): Field {
    if (name === typenameField.name) return typenameField;

    if (!t.fields)
        return panic(
            `Required field ${name} in type ${t.name} which doesn't have fields.`,
        );
    for (const f of t.fields) {
        if (f.name === name) {
            return f;
        }
    }

    return panic(`Required field ${name} not defined on type ${t.name}.`);
}

function makeNames(
    name: string,
    fieldName: string | null,
    containingTypeName: string | null,
): TypeAttributes {
    const alternatives: string[] = [];
    if (fieldName) alternatives.push(fieldName);
    if (containingTypeName) alternatives.push(`${containingTypeName}_${name}`);
    if (fieldName && containingTypeName)
        alternatives.push(`${containingTypeName}_${fieldName}`);
    return namesTypeAttributeKind.makeAttributes(
        TypeNames.make(new Set([name]), new Set(alternatives), false),
    );
}

function makeNullable(
    builder: TypeBuilder,
    tref: TypeRef,
    name: string,
    fieldName: string | null,
    containingTypeName: string,
): TypeRef {
    const typeNames = makeNames(name, fieldName, containingTypeName);
    const t = derefTypeRef(tref, builder.typeGraph);
    if (!(t instanceof UnionType)) {
        return builder.getUnionType(
            typeNames,
            new Set([tref, builder.getPrimitiveType("null")]),
        );
    }

    const [maybeNull, nonNulls] = removeNullFromUnion(t);
    if (maybeNull) return tref;
    return builder.getUnionType(
        typeNames,
        setMap(nonNulls, (nn) => nn.typeRef).add(
            builder.getPrimitiveType("null"),
        ),
    );
}

// This is really not the way to do this, but it's easy and works.  By default
// all types in GraphQL are nullable, and non-nullability must be specially marked,
// so we just construct a nullable type first, and then remove the null from the
// union if the type is modified to be non-nullable.  That means that the union
// (and the null) might be left unreachable in the graph.  Provenance checking
// won't work in this case, which is why it's disabled in testing for GraphQL.
function removeNull(builder: TypeBuilder, tref: TypeRef): TypeRef {
    const t = derefTypeRef(tref, builder.typeGraph);
    if (!(t instanceof UnionType)) {
        return tref;
    }

    const nonNulls = removeNullFromUnion(t)[1];
    const first = iterableFirst(nonNulls);
    if (first) {
        if (nonNulls.size === 1) return first.typeRef;
        return builder.getUnionType(
            t.getAttributes(),
            setMap(nonNulls, (nn) => nn.typeRef),
        );
    }

    return panic("Trying to remove null results in empty union.");
}

type ScalarTypes = ReadonlyMap<string, "any" | "bool" | "double" | "integer">;

function makeScalar(
    builder: TypeBuilder,
    ft: GQLType,
    scalarTypes: ScalarTypes,
): TypeRef {
    switch (ft.name) {
        case "Boolean":
            return builder.getPrimitiveType("bool");
        case "Int":
            return builder.getPrimitiveType("integer");
        case "Float":
            return builder.getPrimitiveType("double");
        default: {
            // FIXME: support ID specifically?
            const kind =
                ft.name === undefined ? undefined : scalarTypes.get(ft.name);
            if (kind !== undefined) return builder.getPrimitiveType(kind);
            return builder.getStringType(
                emptyTypeAttributes,
                StringTypes.unrestricted,
            );
        }
    }
}

function hasOptionalDirectives(directives?: readonly DirectiveNode[]): boolean {
    if (!directives) return false;
    for (const d of directives) {
        const name = d.name.value;
        if (name === "include" || name === "skip") return true;
    }

    return false;
}

interface Selection {
    inType: GQLType;
    optional: boolean;
    selection: SelectionNode;
}

/** One selection of a field. A query can select the same field more than once,
 * such as in a fragment. The result then has all the fields within it. */
interface FieldSelection {
    fieldNode: FieldNode;
    optional: boolean;
    type: GQLType;
}

function expandSelectionSet(
    selectionSet: SelectionSetNode,
    inType: GQLType,
    optional: boolean,
): Selection[] {
    return [...selectionSet.selections].reverse().map((s) => ({
        selection: s,
        inType,
        optional: optional || hasOptionalDirectives(s.directives),
    }));
}

interface GQLSchema {
    readonly mutationType?: GQLType;
    readonly queryType: GQLType;
    readonly types: { [name: string]: GQLType };
}

class GQLQuery {
    private readonly _schema: GQLSchema;

    private readonly _fragments: { [name: string]: FragmentDefinitionNode };

    public readonly queries: readonly OperationDefinitionNode[];

    public constructor(
        schema: GQLSchema,
        queryString: string,
        private readonly scalarTypes: ScalarTypes,
    ) {
        this._schema = schema;
        this._fragments = {};

        const queryDocument = graphql.parse(queryString) as DocumentNode;
        const queries: OperationDefinitionNode[] = [];
        for (const def of queryDocument.definitions) {
            if (def.kind === "OperationDefinition") {
                if (def.operation === "query" || def.operation === "mutation") {
                    queries.push(def);
                }
            } else if (def.kind === "FragmentDefinition") {
                this._fragments[def.name.value] = def;
            }
        }

        messageAssert(queries.length > 0, "GraphQLNoQueriesDefined", {});
        this.queries = queries;
    }

    private readonly makeIRTypeFromFieldSelections = (
        builder: TypeBuilder,
        fieldSelections: readonly FieldSelection[],
        containingTypeName: string,
    ): TypeRef => {
        // A valid query only selects a field more than once if the types
        // only differ in the fields within them.
        const { fieldNode, type: fieldType } = fieldSelections[0];
        const ofTypeSelections = (): FieldSelection[] =>
            fieldSelections.map((s) => ({
                ...s,
                type: s.type.ofType ?? s.type,
            }));
        let optional = fieldSelections.every((s) =>
            hasOptionalDirectives(s.fieldNode.directives),
        );
        let result: TypeRef;
        switch (fieldType.kind) {
            case TypeKind.SCALAR:
                result = makeScalar(builder, fieldType, this.scalarTypes);
                optional = true;
                break;
            case TypeKind.OBJECT:
            case TypeKind.INTERFACE:
            case TypeKind.UNION:
                return makeNullable(
                    builder,
                    this.makeIRTypeFromSelections(
                        builder,
                        // The first selection goes last, because the
                        // selections are a stack.
                        [...fieldSelections].reverse().flatMap((s) => {
                            if (!s.fieldNode.selectionSet) {
                                return panic(
                                    "No selection set on object or interface",
                                );
                            }

                            return expandSelectionSet(
                                s.fieldNode.selectionSet,
                                s.type,
                                fieldSelections.length > 1 && s.optional,
                            );
                        }),
                        fieldType,
                        fieldNode.name.value,
                        containingTypeName,
                    ),
                    fieldNode.name.value,
                    null,
                    containingTypeName,
                );
            case TypeKind.ENUM: {
                if (!fieldType.enumValues) {
                    return panic("Enum type doesn't have values");
                }

                const values = fieldType.enumValues.map((ev) => ev.name);
                let name: string;
                let fieldName: string | null;
                if (fieldType.name) {
                    name = fieldType.name;
                    fieldName = fieldNode.name.value;
                } else {
                    name = fieldNode.name.value;
                    fieldName = null;
                }

                optional = true;
                result = builder.getEnumType(
                    makeNames(name, fieldName, containingTypeName),
                    new Set(values),
                );
                break;
            }
            case TypeKind.INPUT_OBJECT:
                // FIXME: Support input objects
                return panic("Input objects not supported");
            case TypeKind.LIST:
                if (!fieldType.ofType) {
                    return panic("No type for list");
                }

                optional = true;
                result = builder.getArrayType(
                    emptyTypeAttributes,
                    this.makeIRTypeFromFieldSelections(
                        builder,
                        ofTypeSelections(),
                        containingTypeName,
                    ),
                );
                break;
            case TypeKind.NON_NULL:
                if (!fieldType.ofType) {
                    return panic("No type for non-null");
                }

                result = removeNull(
                    builder,
                    this.makeIRTypeFromFieldSelections(
                        builder,
                        ofTypeSelections(),
                        containingTypeName,
                    ),
                );
                break;
            default:
                return assertNever(fieldType.kind);
        }

        if (optional) {
            result = makeNullable(
                builder,
                result,
                fieldNode.name.value,
                null,
                containingTypeName,
            );
        }

        return result;
    };

    private readonly getFragment = (name: string): FragmentDefinitionNode => {
        const fragment = this._fragments[name];
        if (!fragment) return panic(`Fragment ${name} is not defined.`);
        return fragment;
    };

    private readonly makeIRTypeFromSelections = (
        builder: TypeBuilder,
        selections: Selection[],
        gqlType: GQLType,
        containingFieldName: string | null,
        containingTypeName: string | null,
        overrideName?: string,
    ): TypeRef => {
        if (
            gqlType.kind !== TypeKind.OBJECT &&
            gqlType.kind !== TypeKind.INTERFACE &&
            gqlType.kind !== TypeKind.UNION
        ) {
            return panic(
                "Type for selection set is not object, interface, or union.",
            );
        }

        if (!gqlType.name) {
            return panic(
                "Object, interface, or union type doesn't have a name.",
            );
        }

        const nameOrOverride = overrideName ?? gqlType.name;
        const fields = new Map<string, FieldSelection[]>();
        for (;;) {
            const nextItem = selections.pop();
            if (!nextItem) break;
            const { selection, optional, inType } = nextItem;
            switch (selection.kind) {
                case Kind.FIELD: {
                    const fieldName = selection.name.value;
                    const givenName = selection.alias
                        ? selection.alias.value
                        : fieldName;
                    const field = getField(inType, fieldName);
                    const fieldSelections = fields.get(givenName) ?? [];
                    fieldSelections.push({
                        fieldNode: selection,
                        optional,
                        type: field.type,
                    });
                    fields.set(givenName, fieldSelections);
                    break;
                }
                case Kind.FRAGMENT_SPREAD: {
                    const fragment = this.getFragment(selection.name.value);
                    const fragmentType =
                        this._schema.types[fragment.typeCondition.name.value];
                    const fragmentOptional =
                        optional || fragmentType.name !== inType.name;
                    const expanded = expandSelectionSet(
                        fragment.selectionSet,
                        fragmentType,
                        fragmentOptional,
                    );
                    selections.push(...expanded);
                    break;
                }

                case Kind.INLINE_FRAGMENT: {
                    // FIXME: support type conditions with discriminated unions
                    const fragmentType = selection.typeCondition
                        ? this._schema.types[selection.typeCondition.name.value]
                        : inType;
                    const fragmentOptional =
                        optional ||
                        fragmentType.name !== inType.name ||
                        hasOptionalDirectives(selection.directives);
                    const expanded = expandSelectionSet(
                        selection.selectionSet,
                        fragmentType,
                        fragmentOptional,
                    );
                    selections.push(...expanded);
                    break;
                }

                default:
                    assertNever(selection);
            }
        }

        const properties = new Map<string, ClassProperty>();
        for (const [name, fieldSelections] of fields) {
            properties.set(
                name,
                builder.makeClassProperty(
                    this.makeIRTypeFromFieldSelections(
                        builder,
                        fieldSelections,
                        nameOrOverride,
                    ),
                    fieldSelections.every((s) => s.optional),
                ),
            );
        }

        return builder.getClassType(
            makeNames(nameOrOverride, containingFieldName, containingTypeName),
            properties,
        );
    };

    public makeType(
        builder: TypeBuilder,
        query: OperationDefinitionNode,
        queryName: string,
    ): TypeRef {
        if (query.operation === "query") {
            return this.makeIRTypeFromSelections(
                builder,
                expandSelectionSet(
                    query.selectionSet,
                    this._schema.queryType,
                    false,
                ),
                this._schema.queryType,
                null,
                queryName,
                "data",
            );
        }

        if (query.operation === "mutation") {
            if (this._schema.mutationType === undefined) {
                return panic("This GraphQL endpoint has no mutations.");
            }

            return this.makeIRTypeFromSelections(
                builder,
                expandSelectionSet(
                    query.selectionSet,
                    this._schema.mutationType,
                    false,
                ),
                this._schema.mutationType,
                null,
                queryName,
                "data",
            );
        }

        return panic(`Unknown query operation type: "${query.operation}"`);
    }
}

class GQLSchemaFromJSON implements GQLSchema {
    public readonly types: { [name: string]: GQLType } = {};

    // @ts-expect-error: The constructor can return early, but only by throwing.
    public readonly queryType: GQLType;

    public readonly mutationType?: GQLType;

    public constructor(json: { data: GraphQLSchema }) {
        const schema: GraphQLSchema = json.data;

        if (schema.__schema.queryType.name === null) {
            return panic("Query type doesn't have a name.");
        }

        for (const t of schema.__schema.types as GQLType[]) {
            if (!t.name) return panic("No top-level type name given");
            this.types[t.name] = {
                kind: t.kind,
                name: t.name,
                description: t.description,
            };
        }

        for (const t of schema.__schema.types) {
            if (!t.name) return panic("This cannot happen");
            const type = this.types[t.name];
            this.addTypeFields(type, t as GQLType);
            // console.log(`type ${type.name} is ${type.kind}`);
        }

        const queryType = this.types[schema.__schema.queryType.name];
        if (queryType === undefined) {
            return panic("Query type not found.");
        }

        // console.log(`query type ${queryType.name} is ${queryType.kind}`);
        this.queryType = queryType;

        if (schema.__schema.mutationType === null) {
            return;
        }

        if (schema.__schema.mutationType.name === null) {
            return panic("Mutation type doesn't have a name.");
        }

        const mutationType = this.types[schema.__schema.mutationType.name];
        if (mutationType === undefined) {
            return panic("Mutation type not found.");
        }

        this.mutationType = mutationType;
    }

    private readonly addTypeFields = (
        target: GQLType,
        source: GQLType,
    ): void => {
        if (source.fields) {
            target.fields = source.fields.map((f) => {
                return {
                    name: f.name,
                    description: f.description,
                    type: this.makeType(f.type),
                    args: f.args.map(this.makeInputValue),
                };
            });
            // console.log(`${target.name} has ${target.fields.length} fields`);
        }

        if (source.interfaces) {
            target.interfaces = source.interfaces.map(this.makeType);
            // console.log(`${target.name} has ${target.interfaces.length} interfaces`);
        }

        if (source.possibleTypes) {
            target.possibleTypes = source.possibleTypes.map(this.makeType);
            // console.log(`${target.name} has ${target.possibleTypes.length} possibleTypes`);
        }

        if (source.inputFields) {
            target.inputFields = source.inputFields.map(this.makeInputValue);
            // console.log(`${target.name} has ${target.inputFields.length} inputFields`);
        }

        if (source.enumValues) {
            target.enumValues = source.enumValues.map((ev) => {
                return { name: ev.name, description: ev.description };
            });
            // console.log(`${target.name} has ${target.enumValues.length} enumValues`);
        }
    };

    private readonly makeInputValue = (iv: InputValue): InputValue => {
        return {
            name: iv.name,
            description: iv.description,
            type: this.makeType(iv.type),
            defaultValue: iv.defaultValue,
        };
    };

    private readonly makeType = (t: GQLType): GQLType => {
        if (t.name) {
            const namedType = this.types[t.name];
            if (!namedType) return panic(`Type ${t.name} not found`);
            return namedType;
        }

        if (!t.ofType)
            return panic(`Type of kind ${t.kind} has neither name nor ofType`);
        const type: GQLType = {
            kind: t.kind,
            description: t.description,
            ofType: this.makeType(t.ofType),
        };
        this.addTypeFields(type, t);
        return type;
    };
}

function makeGraphQLQueryTypes(
    topLevelName: string,
    builder: TypeBuilder,
    json: { data: GraphQLSchema },
    queryString: string,
    scalarTypes: ScalarTypes,
): Map<string, TypeRef> {
    const schema = new GQLSchemaFromJSON(json);
    const query = new GQLQuery(schema, queryString, scalarTypes);
    const types = new Map<string, TypeRef>();
    for (const odn of query.queries) {
        const queryName = odn.name ? odn.name.value : topLevelName;
        if (types.has(queryName)) {
            return panic(`Duplicate query name ${queryName}`);
        }

        const dataType = query.makeType(builder, odn, queryName);
        const dataOrNullType = builder.getUnionType(
            emptyTypeAttributes,
            new Set([dataType, builder.getPrimitiveType("null")]),
        );
        const errorType = builder.getClassType(
            namesTypeAttributeKind.makeAttributes(
                TypeNames.make(
                    new Set(["error"]),
                    new Set(["graphQLError"]),
                    false,
                ),
            ),
            mapFromObject({
                message: builder.makeClassProperty(
                    builder.getStringType(
                        emptyTypeAttributes,
                        StringTypes.unrestricted,
                    ),
                    false,
                ),
            }),
        );
        const errorArray = builder.getArrayType(
            namesTypeAttributeKind.makeAttributes(
                TypeNames.make(
                    new Set(["errors"]),
                    new Set(["graphQLErrors"]),
                    false,
                ),
            ),
            errorType,
        );
        const t = builder.getClassType(
            makeNamesTypeAttributes(queryName, false),
            mapFromObject({
                data: builder.makeClassProperty(dataOrNullType, false),
                errors: builder.makeClassProperty(errorArray, true),
            }),
        );
        types.set(queryName, t);
    }

    return types;
}

export interface GraphQLSourceData {
    name: string;
    query: string;
    // biome-ignore lint/suspicious/noExplicitAny: raw GraphQL introspection JSON
    schema: any;
}

interface GraphQLTopLevel {
    query: string;
    // biome-ignore lint/suspicious/noExplicitAny: raw GraphQL introspection JSON
    schema: any;
}

export class GraphQLInput implements Input<GraphQLSourceData> {
    public readonly kind: string = "graphql";

    public readonly needIR: boolean = true;

    public readonly needSchemaProcessing: boolean = false;

    private readonly _topLevels: Map<string, GraphQLTopLevel> = new Map();

    public constructor(private readonly scalarTypes: ScalarTypes = new Map()) {}

    public async addSource(source: GraphQLSourceData): Promise<void> {
        this.addSourceSync(source);
    }

    public addSourceSync(source: GraphQLSourceData): void {
        this._topLevels.set(source.name, {
            schema: source.schema,
            query: source.query,
        });
    }

    public singleStringSchemaSource(): undefined {
        return undefined;
    }

    public async addTypes(
        ctx: RunContext,
        typeBuilder: TypeBuilder,
    ): Promise<void> {
        this.addTypesSync(ctx, typeBuilder);
    }

    public addTypesSync(_ctx: RunContext, typeBuilder: TypeBuilder): void {
        for (const [name, { schema, query }] of this._topLevels) {
            const newTopLevels = makeGraphQLQueryTypes(
                name,
                typeBuilder,
                schema,
                query,
                this.scalarTypes,
            );
            for (const [actualName, t] of newTopLevels) {
                typeBuilder.addTopLevel(
                    this._topLevels.size === 1 ? name : actualName,
                    t,
                );
            }
        }
    }
}
