import {
    iterableEnumerate,
    iterableSome,
    mapFilter,
    mapFilterMap,
    mapMap,
    mapSome,
    mapSortBy,
    setFilter,
    setUnion,
} from "collection-utils";
import _wordwrap from "wordwrap";

import {
    enumCaseNames,
    getAccessorName,
    objectPropertyNames,
    unionMemberName,
} from "./attributes/AccessorNames.js";
import { discriminatorTypeAttributeKind } from "./attributes/Discriminator.js";
import {
    descriptionTypeAttributeKind,
    propertyDescriptionsTypeAttributeKind,
} from "./attributes/Description.js";
import { TypeAttributeKind } from "./attributes/TypeAttributes.js";
import {
    type Declaration,
    type DeclarationIR,
    cycleBreakerTypesForGraph,
    declarationsForGraph,
} from "./DeclarationIR.js";
import {
    DependencyName,
    FixedName,
    type Name,
    type Namer,
    Namespace,
    SimpleName,
    keywordNamespace,
} from "./Naming.js";
import {
    type BlankLineConfig,
    type ForEachPosition,
    Renderer,
} from "./Renderer.js";
import {
    type SerializedRenderResult,
    type Sourcelike,
    serializeRenderResult,
    sourcelikeToSource,
} from "./Source.js";
import {
    type Comment,
    type CommentOptions,
    isStringComment,
} from "./support/Comments.js";
import { trimEnd } from "./support/Strings.js";
import { assert, defined, nonNull, panic } from "./support/Support.js";
import {
    type Transformation,
    followTargetType,
    transformationForType,
} from "./Transformers.js";
import {
    type ClassProperty,
    ClassType,
    EnumType,
    MapType,
    ObjectType,
    type Type,
    type TypeKind,
    UnionType,
    discriminatedUnionForType,
} from "./Type/index.js";
import { TypeAttributeStoreView } from "./Type/TypeGraph.js";
import { traceTypes } from "./TypeTrace.js";
import {
    isNamedType,
    matchTypeExhaustive,
    nullableFromUnion,
    separateNamedTypes,
} from "./Type/TypeUtils.js";

const wordWrap: (s: string) => string = _wordwrap(90);

export const topLevelNameOrder = 1;

const givenNameOrder = 10;
export const inferredNameOrder = 30;

const classPropertyNameOrder = 20;
const assignedClassPropertyNameOrder = 10;

const enumCaseNameOrder = 20;
const assignedEnumCaseNameOrder = 10;

const unionMemberNameOrder = 40;

function splitDescription(
    descriptions: Iterable<string> | undefined,
): string[] | undefined {
    if (descriptions === undefined) return undefined;
    // U+0085, U+2028 and U+2029 count as line terminators in some
    // target languages (JavaScript, C#), so they must not survive
    // into single-line comments.
    const description = Array.from(descriptions)
        .join("\n\n")
        .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
        .trim();
    if (description === "") return undefined;
    return wordWrap(description)
        .split("\n")
        .map((l) => l.trim());
}

export interface ForbiddenWordsInfo {
    includeGlobalForbidden: boolean;
    names: Array<Name | string>;
}

const assignedNameAttributeKind = new TypeAttributeKind<Name>("assignedName");
const assignedPropertyNamesAttributeKind = new TypeAttributeKind<
    ReadonlyMap<string, Name>
>("assignedPropertyNames");
const assignedMemberNamesAttributeKind = new TypeAttributeKind<
    ReadonlyMap<Type, Name>
>("assignedMemberNames");
const assignedCaseNamesAttributeKind = new TypeAttributeKind<
    ReadonlyMap<string, Name>
>("assignedCaseNames");

export abstract class ConvenienceRenderer extends Renderer {
    private _globalForbiddenNamespace: Namespace | undefined;

    private _otherForbiddenNamespaces: Map<string, Namespace> | undefined;

    private _globalNamespace: Namespace | undefined;

    private _nameStoreView: TypeAttributeStoreView<Name> | undefined;

    private _propertyNamesStoreView:
        | TypeAttributeStoreView<ReadonlyMap<string, Name>>
        | undefined;

    private _memberNamesStoreView:
        | TypeAttributeStoreView<ReadonlyMap<Type, Name>>
        | undefined;

    private _caseNamesStoreView:
        | TypeAttributeStoreView<ReadonlyMap<string, Name>>
        | undefined;

    private _namesForTransformations: Map<Type, Name> | undefined;

    private _namedTypeNamer: Namer | undefined;

    // @ts-expect-error: FIXME: Make this `Namer | undefined`
    private _unionMemberNamer: Namer | null;

    // @ts-expect-error: FIXME: Make this `Namer | undefined`
    private _enumCaseNamer: Namer | null;

    private _declarationIR: DeclarationIR | undefined;

    private _namedTypes: readonly Type[] | undefined;

    private _namedObjects: Set<ObjectType> | undefined;

    private _namedEnums: Set<EnumType> | undefined;

    private _namedUnions: Set<UnionType> | undefined;

    private _haveUnions: boolean | undefined;

    private _haveMaps: boolean | undefined;

    private _haveOptionalProperties: boolean | undefined;

    private _cycleBreakerTypes?: Set<Type> | undefined;

    private _alphabetizeProperties = false;

    public get topLevels(): ReadonlyMap<string, Type> {
        return this.typeGraph.topLevels;
    }

    /**
     * Return an array of strings which are not allowed as names in the global
     * namespace.  Since names of generated types are in the global namespace,
     * this will include anything built into the language or default libraries
     * that can conflict with that, such as reserved keywords or common type
     * names.
     */
    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return [];
    }

    /**
     * Returns which names are forbidden for the property names of an object
     * type.  `names` can contain strings as well as `Name`s.  In some
     * languages, the class name can't be used as the name for a property, for
     * example, in which case `_className` would have to be return in `names`.
     * If `includeGlobalForbidden` is set, then all names that are forbidden
     * in the global namespace will also be forbidden for the properties.
     * Note: That doesn't mean that the names in the global namespace will be
     * forbidden, too!
     */
    protected forbiddenForObjectProperties(
        _o: ObjectType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: false };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: false };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: false };
    }

    protected makeTopLevelDependencyNames(
        _t: Type,
        _topLevelName: Name,
    ): DependencyName[] {
        return [];
    }

    protected makeNamedTypeDependencyNames(
        _t: Type,
        _name: Name,
    ): DependencyName[] {
        return [];
    }

    protected abstract makeNamedTypeNamer(): Namer;
    protected abstract namerForObjectProperty(
        o: ObjectType,
        p: ClassProperty,
    ): Namer | null;
    protected abstract makeUnionMemberNamer(): Namer | null;
    protected abstract makeEnumCaseNamer(): Namer | null;
    protected abstract emitSourceStructure(givenOutputFilename: string): void;

    protected makeNameForTransformation(
        _xf: Transformation,
        _typeName: Name | undefined,
    ): Name | undefined {
        return undefined;
    }

    protected namedTypeToNameForTopLevel(type: Type): Type | undefined {
        if (isNamedType(type)) {
            return type;
        }

        return undefined;
    }

    protected get unionMembersInGlobalNamespace(): boolean {
        return false;
    }

    protected get enumCasesInGlobalNamespace(): boolean {
        return false;
    }

    protected get needsTypeDeclarationBeforeUse(): boolean {
        return false;
    }

    protected canBeForwardDeclared(_t: Type): boolean {
        return panic(
            "If needsTypeDeclarationBeforeUse returns true, canBeForwardDeclared must be implemented",
        );
    }

    protected unionNeedsName(u: UnionType): boolean {
        return nullableFromUnion(u) === null;
    }

    private get globalNamespace(): Namespace {
        return defined(this._globalNamespace);
    }

    private get nameStoreView(): TypeAttributeStoreView<Name> {
        return defined(this._nameStoreView);
    }

    protected descriptionForType(t: Type): string[] | undefined {
        const description = this.typeGraph.attributeStore.tryGet(
            descriptionTypeAttributeKind,
            t,
        );
        return splitDescription(description);
    }

    protected descriptionForClassProperty(
        o: ObjectType,
        name: string,
    ): string[] | undefined {
        const descriptions = this.typeGraph.attributeStore.tryGet(
            propertyDescriptionsTypeAttributeKind,
            o,
        );
        if (descriptions === undefined) return undefined;
        return splitDescription(descriptions.get(name));
    }

    protected setUpNaming(): ReadonlySet<Namespace> {
        this._nameStoreView = new TypeAttributeStoreView(
            this.typeGraph.attributeStore,
            assignedNameAttributeKind,
        );
        this._propertyNamesStoreView = new TypeAttributeStoreView(
            this.typeGraph.attributeStore,
            assignedPropertyNamesAttributeKind,
        );
        this._memberNamesStoreView = new TypeAttributeStoreView(
            this.typeGraph.attributeStore,
            assignedMemberNamesAttributeKind,
        );
        this._caseNamesStoreView = new TypeAttributeStoreView(
            this.typeGraph.attributeStore,
            assignedCaseNamesAttributeKind,
        );
        this._namesForTransformations = new Map();

        this._namedTypeNamer = this.makeNamedTypeNamer();
        this._unionMemberNamer = this.makeUnionMemberNamer();
        this._enumCaseNamer = this.makeEnumCaseNamer();

        this._globalForbiddenNamespace = keywordNamespace(
            "forbidden",
            this.forbiddenNamesForGlobalNamespace(),
        );
        this._otherForbiddenNamespaces = new Map();
        this._globalNamespace = new Namespace(
            "global",
            undefined,
            [this._globalForbiddenNamespace],
            [],
        );
        const { objects, enums, unions } =
            this.typeGraph.allNamedTypesSeparated();
        const namedUnions = setFilter(unions, (u) => this.unionNeedsName(u));
        for (const [name, t] of this.topLevels) {
            this.nameStoreView.setForTopLevel(
                name,
                this.addNameForTopLevel(t, name),
            );
        }

        for (const o of objects) {
            const name = this.addNameForNamedType(o);
            this.addPropertyNames(o, name);
        }

        for (const e of enums) {
            const name = this.addNameForNamedType(e);
            this.addEnumCaseNames(e, name);
        }

        for (const u of namedUnions) {
            const name = this.addNameForNamedType(u);
            this.addUnionMemberNames(u, name);
        }

        for (const t of this.typeGraph.allTypesUnordered()) {
            this.addNameForTransformation(t);
        }

        return setUnion(
            [this._globalForbiddenNamespace, this._globalNamespace],
            this._otherForbiddenNamespaces.values(),
        );
    }

    private addDependenciesForNamedType(type: Type, named: Name): void {
        const dependencyNames = this.makeNamedTypeDependencyNames(type, named);
        for (const dn of dependencyNames) {
            this.globalNamespace.add(dn);
        }
    }

    protected makeNameForTopLevel(
        _t: Type,
        givenName: string,
        _maybeNamedType: Type | undefined,
    ): Name {
        return new SimpleName(
            [givenName],
            defined(this._namedTypeNamer),
            topLevelNameOrder,
        );
    }

    private addNameForTopLevel(type: Type, givenName: string): Name {
        const maybeNamedType = this.namedTypeToNameForTopLevel(type);
        const name = this.makeNameForTopLevel(type, givenName, maybeNamedType);
        this.globalNamespace.add(name);
        const dependencyNames = this.makeTopLevelDependencyNames(type, name);
        for (const dn of dependencyNames) {
            this.globalNamespace.add(dn);
        }

        if (maybeNamedType !== undefined) {
            this.addDependenciesForNamedType(maybeNamedType, name);
            this.nameStoreView.set(maybeNamedType, name);
        }

        return name;
    }

    private makeNameForType(
        t: Type,
        namer: Namer,
        givenOrder: number,
        inferredOrder: number,
    ): Name {
        const names = t.getNames();
        const order = names.areInferred ? inferredOrder : givenOrder;
        return new SimpleName(names.proposedNames, namer, order);
    }

    protected makeNameForNamedType(t: Type): Name {
        return this.makeNameForType(
            t,
            defined(this._namedTypeNamer),
            givenNameOrder,
            inferredNameOrder,
        );
    }

    protected addNameForNamedType(type: Type): Name {
        const existing = this.nameStoreView.tryGet(type);
        if (existing !== undefined) return existing;

        const name = this.globalNamespace.add(this.makeNameForNamedType(type));

        this.addDependenciesForNamedType(type, name);

        this.nameStoreView.set(type, name);
        return name;
    }

    protected get typesWithNamedTransformations(): ReadonlyMap<Type, Name> {
        return defined(this._namesForTransformations);
    }

    protected nameForTransformation(t: Type): Name | undefined {
        const xf = transformationForType(t);
        if (xf === undefined) return undefined;

        const name = defined(this._namesForTransformations).get(t);
        if (name === undefined) {
            return panic("No name for transformation");
        }

        return name;
    }

    private addNameForTransformation(t: Type): void {
        const xf = transformationForType(t);
        if (xf === undefined) return;

        assert(
            defined(this._namesForTransformations).get(t) === undefined,
            "Tried to give two names to the same transformation",
        );

        const name = this.makeNameForTransformation(
            xf,
            this.nameStoreView.tryGet(xf.targetType),
        );
        if (name === undefined) return;
        this.globalNamespace.add(name);

        defined(this._namesForTransformations).set(t, name);
    }

    private processForbiddenWordsInfo(
        info: ForbiddenWordsInfo,
        namespaceName: string,
    ): {
        forbiddenNames: ReadonlySet<Name>;
        forbiddenNamespaces: ReadonlySet<Namespace>;
    } {
        const forbiddenNames: Name[] = [];
        const forbiddenStrings: string[] = [];
        for (const nameOrString of info.names) {
            if (typeof nameOrString === "string") {
                forbiddenStrings.push(nameOrString);
            } else {
                forbiddenNames.push(nameOrString);
            }
        }

        // Different types can forbid different names.
        const namespaceKey = [namespaceName, ...forbiddenStrings].join();
        let namespace = defined(this._otherForbiddenNamespaces).get(
            namespaceKey,
        );
        if (forbiddenStrings.length > 0 && namespace === undefined) {
            namespace = keywordNamespace(namespaceName, forbiddenStrings);
            this._otherForbiddenNamespaces = defined(
                this._otherForbiddenNamespaces,
            ).set(namespaceKey, namespace);
        }

        let forbiddenNamespaces = new Set<Namespace>();
        if (info.includeGlobalForbidden) {
            forbiddenNamespaces = forbiddenNamespaces.add(
                defined(this._globalForbiddenNamespace),
            );
        }

        if (namespace !== undefined) {
            forbiddenNamespaces = forbiddenNamespaces.add(namespace);
        }

        return { forbiddenNames: new Set(forbiddenNames), forbiddenNamespaces };
    }

    protected makeNameForProperty(
        o: ObjectType,
        _className: Name,
        p: ClassProperty,
        jsonName: string,
        assignedName: string | undefined,
    ): Name | undefined {
        const namer = this.namerForObjectProperty(o, p);
        if (namer === null) return undefined;
        // FIXME: This alternative should really depend on what the
        // actual name of the class ends up being.  We can do this
        // with a DependencyName.
        // Also, we currently don't have any languages where properties
        // are global, so collisions here could only occur where two
        // properties of the same class have the same name, in which case
        // the alternative would also be the same, i.e. useless.  But
        // maybe we'll need global properties for some weird language at
        // some point.
        const alternative = `${o.getCombinedName()}_${jsonName}`;
        const order =
            assignedName === undefined
                ? classPropertyNameOrder
                : assignedClassPropertyNameOrder;
        const names =
            assignedName === undefined
                ? [jsonName, alternative]
                : [assignedName];
        return new SimpleName(names, namer, order);
    }

    protected makePropertyDependencyNames(
        _o: ObjectType,
        _className: Name,
        _p: ClassProperty,
        _jsonName: string,
        _name: Name,
    ): Name[] {
        return [];
    }

    private addPropertyNames(o: ObjectType, className: Name): void {
        const { forbiddenNames, forbiddenNamespaces } =
            this.processForbiddenWordsInfo(
                this.forbiddenForObjectProperties(o, className),
                "forbidden-for-properties",
            );

        let ns: Namespace | undefined;

        const accessorNames = objectPropertyNames(o, this.targetLanguage.name);
        const names = mapFilterMap(o.getSortedProperties(), (p, jsonName) => {
            const [assignedName, isFixed] = getAccessorName(
                accessorNames,
                jsonName,
            );
            let name: Name | undefined;
            if (isFixed) {
                name = new FixedName(defined(assignedName));
            } else {
                name = this.makeNameForProperty(
                    o,
                    className,
                    p,
                    jsonName,
                    assignedName,
                );
            }

            if (name === undefined) return undefined;
            if (ns === undefined) {
                ns = new Namespace(
                    o.getCombinedName(),
                    this.globalNamespace,
                    forbiddenNamespaces,
                    forbiddenNames,
                );
            }

            ns.add(name);
            for (const depName of this.makePropertyDependencyNames(
                o,
                className,
                p,
                jsonName,
                name,
            )) {
                ns.add(depName);
            }

            return name;
        });
        defined(this._propertyNamesStoreView).set(o, names);
    }

    protected makeNameForUnionMember(
        u: UnionType,
        unionName: Name,
        t: Type,
    ): Name {
        const [assignedName, isFixed] = unionMemberName(
            u,
            t,
            this.targetLanguage.name,
        );
        if (isFixed) {
            return new FixedName(defined(assignedName));
        }

        return new DependencyName(
            nonNull(this._unionMemberNamer),
            unionMemberNameOrder,
            (lookup) => {
                if (assignedName !== undefined) return assignedName;
                return this.proposeUnionMemberName(u, unionName, t, lookup);
            },
        );
    }

    private addUnionMemberNames(u: UnionType, unionName: Name): void {
        const memberNamer = this._unionMemberNamer;
        if (memberNamer === null) return;

        const { forbiddenNames, forbiddenNamespaces } =
            this.processForbiddenWordsInfo(
                this.forbiddenForUnionMembers(u, unionName),
                "forbidden-for-union-members",
            );

        let ns: Namespace;
        if (this.unionMembersInGlobalNamespace) {
            ns = this.globalNamespace;
        } else {
            ns = new Namespace(
                u.getCombinedName(),
                this.globalNamespace,
                forbiddenNamespaces,
                forbiddenNames,
            );
        }

        const names = new Map<Type, Name>();
        for (const t of u.members) {
            const name = this.makeNameForUnionMember(
                u,
                unionName,
                followTargetType(t),
            );
            names.set(t, ns.add(name));
        }

        defined(this._memberNamesStoreView).set(u, names);
    }

    protected makeNameForEnumCase(
        e: EnumType,
        _enumName: Name,
        caseName: string,
        assignedName: string | undefined,
    ): Name {
        // FIXME: See the FIXME in `makeNameForProperty`.  We do have global
        // enum cases, though (in Go), so this is actually useful already.
        const alternative = `${e.getCombinedName()}_${caseName}`;
        const order =
            assignedName === undefined
                ? enumCaseNameOrder
                : assignedEnumCaseNameOrder;
        const names =
            assignedName === undefined
                ? [caseName, alternative]
                : [assignedName];
        return new SimpleName(names, nonNull(this._enumCaseNamer), order);
    }

    // FIXME: this is very similar to addPropertyNameds and addUnionMemberNames
    private addEnumCaseNames(e: EnumType, enumName: Name): void {
        if (this._enumCaseNamer === null) return;

        const { forbiddenNames, forbiddenNamespaces } =
            this.processForbiddenWordsInfo(
                this.forbiddenForEnumCases(e, enumName),
                "forbidden-for-enum-cases",
            );

        let ns: Namespace;
        if (this.enumCasesInGlobalNamespace) {
            ns = this.globalNamespace;
        } else {
            ns = new Namespace(
                e.getCombinedName(),
                this.globalNamespace,
                forbiddenNamespaces,
                forbiddenNames,
            );
        }

        const names = new Map<string, Name>();
        const accessorNames = enumCaseNames(e, this.targetLanguage.name);
        for (const caseName of e.cases) {
            const [assignedName, isFixed] = getAccessorName(
                accessorNames,
                caseName,
            );
            let name: Name;
            if (isFixed) {
                name = new FixedName(defined(assignedName));
            } else {
                name = this.makeNameForEnumCase(
                    e,
                    enumName,
                    caseName,
                    assignedName,
                );
            }

            names.set(caseName, ns.add(name));
        }

        defined(this._caseNamesStoreView).set(e, names);
    }

    private childrenOfType(t: Type): ReadonlySet<Type> {
        const names = this.names;
        if (t instanceof ClassType) {
            const propertyNameds = defined(this._propertyNamesStoreView).get(t);
            const filteredMap = mapFilterMap(t.getProperties(), (p, n) => {
                if (propertyNameds.get(n) === undefined) return undefined;
                return p.type;
            });
            const sortedMap = mapSortBy(filteredMap, (_, n) =>
                defined(names.get(defined(propertyNameds.get(n)))),
            );
            return new Set(sortedMap.values());
        }

        return t.getChildren();
    }

    protected get namedUnions(): ReadonlySet<UnionType> {
        return defined(this._namedUnions);
    }

    protected get haveNamedUnions(): boolean {
        return this.namedUnions.size > 0;
    }

    protected get haveNamedTypes(): boolean {
        return defined(this._namedTypes).length > 0;
    }

    protected get haveUnions(): boolean {
        return defined(this._haveUnions);
    }

    protected get haveMaps(): boolean {
        return defined(this._haveMaps);
    }

    protected get haveOptionalProperties(): boolean {
        return defined(this._haveOptionalProperties);
    }

    // FIXME: Inconsistently named, though technically correct.  Right now all enums are named,
    // but this should really be called `namedEnums`.
    protected get enums(): ReadonlySet<EnumType> {
        return defined(this._namedEnums);
    }

    protected get haveEnums(): boolean {
        return this.enums.size > 0;
    }

    protected proposedUnionMemberNameForTypeKind(
        _kind: TypeKind,
    ): string | null {
        return null;
    }

    /** Whether a type is declared as part of a union, and not by itself. */
    protected isInlinedInUnion(t: Type): boolean {
        return (
            discriminatorTypeAttributeKind.tryGetInAttributes(
                t.getAttributes(),
            ) !== undefined
        );
    }

    protected proposeUnionMemberName(
        u: UnionType,
        _unionName: Name,
        fieldType: Type,
        lookup: (n: Name) => string,
    ): string {
        if (fieldType instanceof ObjectType) {
            const value = discriminatedUnionForType(u)?.values.get(fieldType);
            if (value !== undefined) return value;
        }

        const simpleName = this.proposedUnionMemberNameForTypeKind(
            fieldType.kind,
        );
        if (simpleName !== null) {
            return simpleName;
        }

        const typeNameForUnionMember = (t: Type): string =>
            matchTypeExhaustive(
                t,
                (_noneType) => {
                    return panic("none type should have been replaced");
                },
                (_anyType) => "anything",
                (_nullType) => "null",
                (_boolType) => "bool",
                (_integerType) => "integer",
                (_doubleType) => "double",
                (_stringType) => "string",
                (arrayType) =>
                    `${typeNameForUnionMember(arrayType.items)}_array`,
                (classType) => lookup(this.nameForNamedType(classType)),
                (mapType) => `${typeNameForUnionMember(mapType.values)}_map`,
                (objectType) => {
                    assert(
                        this.targetLanguage.supportsFullObjectType,
                        "Object type should have been replaced in `replaceObjectType`",
                    );
                    return lookup(this.nameForNamedType(objectType));
                },
                (_enumType) => "enum",
                (_unionType) => "union",
                (transformedType) => transformedType.kind.replace("-", "_"),
            );

        return typeNameForUnionMember(fieldType);
    }

    /** Adds a trace to a file of this renderer's output. */
    public traceTypes(file: SerializedRenderResult): SerializedRenderResult {
        const types = defined(this._namedTypes).map((type) => {
            let members: ReadonlyMap<string, Name | undefined> = new Map();
            if (type instanceof ObjectType) {
                const names = this._propertyNamesStoreView?.tryGet(type);
                members = mapMap(type.getProperties(), (_, jsonName) =>
                    names?.get(jsonName),
                );
            } else if (type instanceof EnumType) {
                const names = this._caseNamesStoreView?.tryGet(type);
                members = new Map(
                    Array.from(type.cases, (c) => [c, names?.get(c)]),
                );
            }

            return { type, name: this.nameForNamedType(type), members };
        });
        return traceTypes(file, types, this.topLevels, this.names);
    }

    protected nameForNamedType(t: Type): Name {
        return this.nameStoreView.get(t);
    }

    protected isForwardDeclaredType(t: Type): boolean {
        return defined(this._declarationIR).forwardedTypes.has(t);
    }

    protected isImplicitCycleBreaker(_t: Type): boolean {
        return panic(
            "A renderer that invokes isCycleBreakerType must implement isImplicitCycleBreaker",
        );
    }

    protected canBreakCycles(_t: Type): boolean {
        return true;
    }

    protected isCycleBreakerType(t: Type): boolean {
        if (this._cycleBreakerTypes === undefined) {
            this._cycleBreakerTypes = cycleBreakerTypesForGraph(
                this.typeGraph,
                (s) => this.isImplicitCycleBreaker(s),
                (s) => this.canBreakCycles(s),
            );
        }

        return this._cycleBreakerTypes.has(t);
    }

    protected forEachTopLevel(
        blankLocations: BlankLineConfig,
        f: (t: Type, name: Name, position: ForEachPosition) => void,
        predicate?: (t: Type) => boolean,
    ): boolean {
        let topLevels: ReadonlyMap<string, Type>;
        if (predicate !== undefined) {
            topLevels = mapFilter(this.topLevels, predicate);
        } else {
            topLevels = this.topLevels;
        }

        return this.forEachWithBlankLines(
            topLevels,
            blankLocations,
            (t, name, pos) =>
                f(t, this.nameStoreView.getForTopLevel(name), pos),
        );
    }

    protected forEachDeclaration(
        blankLocations: BlankLineConfig,
        f: (decl: Declaration, position: ForEachPosition) => void,
    ): void {
        this.forEachWithBlankLines(
            iterableEnumerate(defined(this._declarationIR).declarations),
            blankLocations,
            (decl, _, pos) => this.emitTypeBlock(decl.type, () => f(decl, pos)),
        );
    }

    public setAlphabetizeProperties(value: boolean): void {
        this._alphabetizeProperties = value;
    }

    protected getAlphabetizeProperties(): boolean {
        return this._alphabetizeProperties;
    }

    // Returns the number of properties defined for the specified object type.
    protected propertyCount(o: ObjectType): number {
        const propertyNames = defined(this._propertyNamesStoreView).get(o);
        return propertyNames.size;
    }

    protected sortClassProperties(
        properties: ReadonlyMap<string, ClassProperty>,
        propertyNames: ReadonlyMap<string, Name>,
    ): ReadonlyMap<string, ClassProperty> {
        if (this._alphabetizeProperties) {
            return mapSortBy(
                properties,
                (_p: ClassProperty, jsonName: string) => {
                    const name = defined(propertyNames.get(jsonName));
                    return defined(this.names.get(name));
                },
            );
        }

        return properties;
    }

    protected forEachClassProperty(
        o: ObjectType,
        blankLocations: BlankLineConfig,
        f: (
            name: Name,
            jsonName: string,
            p: ClassProperty,
            position: ForEachPosition,
        ) => void,
    ): void {
        const propertyNames = defined(this._propertyNamesStoreView).get(o);
        const sortedProperties = this.sortClassProperties(
            o.getProperties(),
            propertyNames,
        );
        this.forEachWithBlankLines(
            sortedProperties,
            blankLocations,
            (p, jsonName, pos) => {
                const name = defined(propertyNames.get(jsonName));
                f(name, jsonName, p, pos);
            },
        );
    }

    protected nameForUnionMember(u: UnionType, t: Type): Name {
        return defined(defined(this._memberNamesStoreView).get(u).get(t));
    }

    protected nameForEnumCase(e: EnumType, caseName: string): Name {
        const caseNames = defined(this._caseNamesStoreView).get(e);
        return defined(caseNames.get(caseName));
    }

    protected forEachUnionMember(
        u: UnionType,
        members: ReadonlySet<Type> | null,
        blankLocations: BlankLineConfig,
        sortOrder: ((n: Name, t: Type) => string) | null,
        f: (name: Name, t: Type, position: ForEachPosition) => void,
    ): void {
        const iterateMembers = members ?? u.members;
        if (sortOrder === null) {
            sortOrder = (n): string => defined(this.names.get(n));
        }

        const memberNames = mapFilter(
            defined(this._memberNamesStoreView).get(u),
            (_, t) => iterateMembers.has(t),
        );
        const sortedMemberNames = mapSortBy(memberNames, sortOrder);
        this.forEachWithBlankLines(sortedMemberNames, blankLocations, f);
    }

    protected forEachEnumCase(
        e: EnumType,
        blankLocations: BlankLineConfig,
        f: (name: Name, jsonName: string, position: ForEachPosition) => void,
    ): void {
        const caseNames = defined(this._caseNamesStoreView).get(e);
        this.forEachWithBlankLines(caseNames, blankLocations, f);
    }

    protected forEachTransformation(
        blankLocations: BlankLineConfig,
        f: (n: Name, t: Type, position: ForEachPosition) => void,
    ): void {
        this.forEachWithBlankLines(
            defined(this._namesForTransformations),
            blankLocations,
            f,
        );
    }

    protected forEachSpecificNamedType<T extends Type>(
        blankLocations: BlankLineConfig,
        types: Iterable<[T, T]>,
        f: (t: T, name: Name, position: ForEachPosition) => void,
    ): void {
        this.forEachWithBlankLines(types, blankLocations, (t, _, pos) =>
            this.emitTypeBlock(t, () => f(t, this.nameForNamedType(t), pos)),
        );
    }

    protected forEachObject(
        blankLocations: BlankLineConfig,
        f:
            | ((
                  c: ClassType,
                  className: Name,
                  position: ForEachPosition,
              ) => void)
            | ((
                  o: ObjectType,
                  objectName: Name,
                  position: ForEachPosition,
              ) => void),
    ): void {
        // FIXME: This is ugly.
        this.forEachSpecificNamedType<ObjectType>(
            blankLocations,
            defined(this._namedObjects).entries(),
            f,
        );
    }

    protected forEachEnum(
        blankLocations: BlankLineConfig,
        f: (u: EnumType, enumName: Name, position: ForEachPosition) => void,
    ): void {
        this.forEachSpecificNamedType(blankLocations, this.enums.entries(), f);
    }

    protected forEachUnion(
        blankLocations: BlankLineConfig,
        f: (u: UnionType, unionName: Name, position: ForEachPosition) => void,
    ): void {
        this.forEachSpecificNamedType(
            blankLocations,
            this.namedUnions.entries(),
            f,
        );
    }

    protected forEachUniqueUnion<T>(
        blankLocations: BlankLineConfig,
        uniqueValue: (u: UnionType) => T,
        f: (firstUnion: UnionType, value: T, position: ForEachPosition) => void,
    ): void {
        const firstUnionByValue = new Map<T, UnionType>();
        for (const u of this.namedUnions) {
            const v = uniqueValue(u);
            if (!firstUnionByValue.has(v)) {
                firstUnionByValue.set(v, u);
            }
        }

        this.forEachWithBlankLines(firstUnionByValue, blankLocations, f);
    }

    protected forEachNamedType(
        blankLocations: BlankLineConfig,
        objectFunc:
            | ((
                  c: ClassType,
                  className: Name,
                  position: ForEachPosition,
              ) => void)
            | ((
                  o: ObjectType,
                  objectName: Name,
                  position: ForEachPosition,
              ) => void),
        enumFunc: (
            e: EnumType,
            enumName: Name,
            position: ForEachPosition,
        ) => void,
        unionFunc: (
            u: UnionType,
            unionName: Name,
            position: ForEachPosition,
        ) => void,
    ): void {
        this.forEachWithBlankLines(
            defined(this._namedTypes).entries(),
            blankLocations,
            (t, _, pos) => {
                const name = this.nameForNamedType(t);
                this.emitTypeBlock(t, () => {
                    if (t instanceof ObjectType) {
                        // FIXME: This is ugly.  We can't runtime check that the function
                        // takes full object types if we have them.
                        objectFunc(t, name, pos);
                    } else if (t instanceof EnumType) {
                        enumFunc(t, name, pos);
                    } else if (t instanceof UnionType) {
                        unionFunc(t, name, pos);
                    } else {
                        return panic(
                            "Named type that's neither a class nor union",
                        );
                    }
                });
            },
        );
    }

    // You should never have to use this to produce parts of your generated
    // code.  If you need to modify a Name, for example to change its casing,
    // use `modifySource`.
    protected sourcelikeToString(src: Sourcelike): string {
        return serializeRenderResult(
            sourcelikeToSource(src),
            this.names,
            "",
        ).lines.join("\n");
    }

    protected get commentLineStart(): string {
        return "// ";
    }

    // Differs from `commentLineStart` in languages where that starts a
    // documentation comment, which would document the code that follows.
    protected get plainCommentLineStart(): string {
        return this.commentLineStart;
    }

    /** Makes a one-line comment that doesn't document any code. */
    protected plainComment(text: string): Sourcelike {
        return [this.plainCommentLineStart, text];
    }

    /**
     * Emits the comment at the top of a file that shows how to use its code,
     * and links to quicktype at the end of the file.
     *
     * Keep it short: `title` says what the examples do, `dependencies` are the
     * packages the code needs, and `examples` are lines of code.
     */
    protected emitUsageGuide(
        examples: Sourcelike[],
        dependencies: string[] = [],
        title = "To read and write JSON",
    ): void {
        const lineStart = this.plainCommentLineStart;
        const packages = [
            dependencies.slice(0, -1).join(", "),
            ...dependencies.slice(-1),
        ]
            .filter((p) => p !== "")
            .join(" and ");
        this.emitCommentLines(
            [
                `${title}${packages === "" ? "" : `, add ${packages}`}:`,
                "",
                ...examples.map((example) => ["  ", example]),
            ],
            lineStart === this.commentLineStart ? undefined : { lineStart },
        );
        this.setFooter(this.plainComment("Generated by https://quicktype.io"));
    }

    /** Makes the example lines of each top-level type for `emitUsageGuide`. */
    protected topLevelExamples(
        makeExamples: (t: Type, name: Name) => Sourcelike[],
    ): Sourcelike[] {
        const examples: Sourcelike[] = [];
        this.forEachTopLevel("none", (t, name) => {
            examples.push(...makeExamples(t, name));
        });
        return examples;
    }

    protected emitComments(comments: Comment[]): void {
        comments.forEach((comment) => {
            if (isStringComment(comment)) {
                this.emitCommentLines([comment]);
            } else if ("lines" in comment) {
                this.emitCommentLines(comment.lines);
            } else if ("descriptionBlock" in comment) {
                this.emitDescriptionBlock(comment.descriptionBlock);
            } else {
                this.emitCommentLines(comment.customLines, comment);
            }

            this.ensureBlankLine();
        });
    }

    protected emitCommentLines(
        lines: Sourcelike[],
        {
            lineStart = this.commentLineStart,
            firstLineStart = lineStart,
            lineEnd,
            beforeComment,
            afterComment,
        }: CommentOptions = {},
    ): void {
        const replacements = this.commentLineEscapes({
            lineStart,
            firstLineStart,
            lineEnd,
            beforeComment,
            afterComment,
        });

        if (beforeComment !== undefined) {
            this.emitLine(beforeComment);
        }

        let first = true;
        for (const line of lines) {
            let start = first ? firstLineStart : lineStart;
            first = false;
            const escapedLine = this.escapeCommentLine(
                line,
                replacements,
                lineEnd,
            );

            if (this.sourcelikeToString(escapedLine) === "") {
                start = trimEnd(start);
            }

            if (lineEnd) {
                this.emitLine(start, escapedLine, lineEnd);
            } else {
                this.emitLine(start, escapedLine);
            }
        }

        if (afterComment !== undefined) {
            this.emitLine(afterComment);
        }
    }

    protected emitDescription(description: Sourcelike[] | undefined): void {
        if (description === undefined) return;
        // FIXME: word-wrap
        this.emitDescriptionBlock(description);
    }

    private commentLineEscapes(
        options: Required<
            Pick<CommentOptions, "lineStart" | "firstLineStart">
        > &
            Pick<CommentOptions, "lineEnd" | "beforeComment" | "afterComment">,
    ): ReadonlyArray<readonly [string, string]> {
        const delimiters = [
            options.lineStart,
            options.firstLineStart,
            options.lineEnd,
            options.beforeComment,
            options.afterComment,
        ];
        const containsDelimiter = (delimiter: string): boolean =>
            delimiters.some((part) => part?.includes(delimiter) ?? false);

        const replacements: Array<readonly [string, string]> = [];
        if (containsDelimiter("/*") || containsDelimiter("*/")) {
            // The opener must be escaped, too: some languages (Kotlin,
            // Scala) nest block comments, so a lone `/*` would reopen a
            // comment that the closing delimiter can't terminate.
            replacements.push(["/*", "/ *"], ["*/", "* /"]);
        }
        if (containsDelimiter("{-") || containsDelimiter("-}")) {
            replacements.push(["{-", "{ -"], ["-}", "- }"]);
        }
        if (containsDelimiter("/-") || containsDelimiter("-/")) {
            replacements.push(["/-", "/ -"], ["-/", "- /"]);
        }
        if (containsDelimiter('"""')) {
            // Triple-quoted comments (Python docstrings, Elixir
            // moduledocs) are string literals, so backslashes are escape
            // characters — in particular a trailing backslash would
            // swallow the first quote of the closing delimiter.
            replacements.push(["\\", "\\\\"], ['"""', '\\"\\"\\"']);
        }
        return replacements;
    }

    // C-family lexers splice a backslash-newline into one line even
    // inside comments, which would pull the following line of
    // generated code into an attacker-controlled comment.
    protected get commentLinesSpliceOnBackslash(): boolean {
        return false;
    }

    private escapeCommentLine(
        line: Sourcelike,
        replacements: ReadonlyArray<readonly [string, string]>,
        lineEnd?: string,
    ): Sourcelike {
        if (replacements.length === 0 && !this.commentLinesSpliceOnBackslash) {
            return line;
        }

        let escaped = replacements.reduce(
            (result, [unsafe, safe]) => result.split(unsafe).join(safe),
            this.sourcelikeToString(line),
        );
        // A quote at the end of the line would merge with a closing
        // `"""` emitted right after it.  The quote needs escaping iff
        // it's preceded by an even number of backslashes.
        if (lineEnd?.startsWith('"')) {
            const trailing = /(\\*)"$/.exec(escaped);
            if (trailing !== null && trailing[1].length % 2 === 0) {
                escaped = `${escaped.slice(0, -1)}\\"`;
            }
        }

        if (this.commentLinesSpliceOnBackslash && escaped.endsWith("\\")) {
            escaped = `${escaped}.`;
        }

        return escaped;
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(lines);
    }

    protected emitPropertyTable(
        c: ClassType,
        makePropertyRow: (
            name: Name,
            jsonName: string,
            p: ClassProperty,
        ) => Sourcelike[],
    ): void {
        let table: Sourcelike[][] = [];
        const emitTable = (): void => {
            if (table.length === 0) return;
            this.emitTable(table);
            table = [];
        };

        this.forEachClassProperty(c, "none", (name, jsonName, p) => {
            const description = this.descriptionForClassProperty(c, jsonName);
            if (description !== undefined) {
                emitTable();
                this.emitDescription(description);
            }

            table.push(makePropertyRow(name, jsonName, p));
        });
        emitTable();
    }

    private processGraph(): void {
        this._declarationIR = declarationsForGraph(
            this.typeGraph,
            this.needsTypeDeclarationBeforeUse
                ? (t): boolean => this.canBeForwardDeclared(t)
                : undefined,
            (t) => this.childrenOfType(t),
            (t) => {
                if (t instanceof UnionType) {
                    return this.unionNeedsName(t);
                }

                return isNamedType(t);
            },
        );

        const types = this.typeGraph.allTypesUnordered();
        this._haveUnions = iterableSome(types, (t) => t instanceof UnionType);
        this._haveMaps = iterableSome(types, (t) => t instanceof MapType);
        const classTypes = setFilter(
            types,
            (t) => t instanceof ClassType,
        ) as Set<ClassType>;
        this._haveOptionalProperties = iterableSome(classTypes, (c) =>
            mapSome(c.getProperties(), (p) => p.isOptional),
        );
        this._namedTypes = this._declarationIR.declarations
            .filter((d) => d.kind === "define")
            .map((d) => d.type);
        const { objects, enums, unions } = separateNamedTypes(this._namedTypes);
        this._namedObjects = new Set(objects);
        this._namedEnums = new Set(enums);
        this._namedUnions = new Set(unions);
    }

    protected emitSource(givenOutputFilename: string): void {
        this.processGraph();
        this.emitSourceStructure(givenOutputFilename);
    }

    protected forEachType<TResult>(
        process: (t: Type) => TResult,
    ): Set<TResult> {
        const visitedTypes = new Set<Type>();
        const processed = new Set<TResult>();
        const queue = Array.from(this.typeGraph.topLevels.values());

        function visit(t: Type): void {
            if (visitedTypes.has(t)) return;
            for (const c of t.getChildren()) {
                queue.push(c);
            }

            visitedTypes.add(t);
            processed.add(process(t));
        }

        for (;;) {
            const maybeType = queue.pop();
            if (maybeType === undefined) {
                break;
            }

            visit(maybeType);
        }

        return processed;
    }
}
