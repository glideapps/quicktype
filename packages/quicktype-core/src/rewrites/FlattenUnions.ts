import {
    iterableEvery,
    iterableFind,
    iterableSome,
    setFilter,
} from "collection-utils";

import {
    type TypeAttributes,
    emptyTypeAttributes,
} from "../attributes/TypeAttributes.js";
import type { GraphRewriteBuilder } from "../GraphRewriting.js";
import { messageAssert } from "../Messages.js";
import { assert } from "../support/Support.js";
import {
    discriminatedUnionForMembers,
    discriminatedUnionForType,
} from "../Type/DiscriminatedUnion.js";
import {
    IntersectionType,
    ObjectType,
    type Type,
    UnionType,
} from "../Type/Type.js";
import type { StringTypeMapping } from "../Type/TypeBuilderUtils.js";
import type { TypeGraph } from "../Type/TypeGraph.js";
import { type TypeRef, derefTypeRef, typeRefIndex } from "../Type/TypeRef.js";
import {
    combineTypeAttributesOfTypes,
    makeGroupsToFlatten,
    nullableFromUnion,
} from "../Type/TypeUtils.js";
import { UnifyUnionBuilder, unifyTypes } from "../UnifyClasses.js";

export function flattenUnions(
    graph: TypeGraph,
    stringTypeMapping: StringTypeMapping,
    conflateNumbers: boolean,
    makeObjectTypes: boolean,
    keepDiscriminatedUnions: boolean,
    debugPrintReconstitution: boolean,
): [TypeGraph, boolean] {
    let needsRepeat = false;

    // During flattening, recursive unions can appear again while their replacement
    // is still being built.  For example, flattening `A | M` can later ask for
    // `A | (A | M)` through an array item or object property.  Those are the same
    // union by associativity/idempotence, so remember each in-progress flattened
    // union by a normalized key of its non-union member refs.  Looking up that key
    // lets recursive occurrences reuse the replacement's forwarding ref instead
    // of allocating another finite unrolling of the same cycle.
    const unionKeyToRef = new Map<string, TypeRef>();

    function addUnionKeyAtoms(
        t: Type,
        atoms: Set<number>,
        seen: Set<number>,
    ): void {
        const index = t.index;
        if (seen.has(index)) return;
        seen.add(index);

        if (t instanceof UnionType) {
            for (const m of t.members) {
                addUnionKeyAtoms(m, atoms, seen);
            }
        } else {
            atoms.add(typeRefIndex(t.typeRef));
        }
    }

    function unionKeyForTypes(types: Iterable<Type>): string {
        const atoms = new Set<number>();
        const seen = new Set<number>();
        for (const t of types) {
            addUnionKeyAtoms(t, atoms, seen);
        }

        return Array.from(atoms)
            .sort((a, b) => a - b)
            .join(",");
    }

    function containsIntersection(t: Type, seen: Set<number>): boolean {
        if (seen.has(t.index)) return false;
        seen.add(t.index);

        if (t instanceof IntersectionType) return true;
        if (!(t instanceof UnionType)) return false;

        return iterableSome(t.members, (m) => containsIntersection(m, seen));
    }

    // Resolving an intersection requires that its members are canonical, which
    // discriminated unions aren't.
    const unionsInIntersections = new Set<Type>();
    if (keepDiscriminatedUnions) {
        const addUnions = (t: Type): void => {
            if (!(t instanceof UnionType) || unionsInIntersections.has(t)) {
                return;
            }

            unionsInIntersections.add(t);
            t.members.forEach(addUnions);
        };

        for (const t of graph.allTypesUnordered()) {
            if (t instanceof IntersectionType) t.members.forEach(addUnions);
        }
    }

    /**
     * Whether we have to resolve intersections before we know if these are the
     * members of a discriminated union.  That's the case if a property that
     * could tell them apart is an intersection, for example because it's
     * declared in more than one member of an `allOf`.
     */
    function mustResolveDiscriminator(
        u: UnionType,
        members: Iterable<Type>,
    ): boolean {
        if (!keepDiscriminatedUnions || unionsInIntersections.has(u)) {
            return false;
        }

        const objects: ObjectType[] = [];
        for (const t of members) {
            if (t.kind === "null") continue;
            if (!(t instanceof ObjectType)) return false;
            objects.push(t);
        }

        if (objects.length < 2) return false;

        return iterableSome(objects[0].getProperties().keys(), (name) => {
            const types: Type[] = [];
            for (const o of objects) {
                const p = o.getProperties().get(name);
                if (p === undefined || p.isOptional) return false;
                types.push(p.type);
            }

            return types.some((t) => containsIntersection(t, new Set()));
        });
    }

    /** Whether `flattenUnions` doesn't have to change a union. */
    function isFinished(u: UnionType): boolean {
        if (u.isCanonical) return true;
        if (!keepDiscriminatedUnions || unionsInIntersections.has(u)) {
            return false;
        }

        const t = nullableFromUnion(u) ?? u;
        return (
            !unionsInIntersections.has(t) &&
            discriminatedUnionForType(t) !== undefined
        );
    }

    /** The result is `undefined` if we can't keep the members apart. */
    function makeDiscriminatedUnion(
        types: ReadonlySet<Type>,
        builder: GraphRewriteBuilder<Type>,
        forwardingRef: TypeRef,
    ): TypeRef | undefined {
        if (!keepDiscriminatedUnions) return undefined;

        const unions = new Set<UnionType>();
        const members = new Set<Type>();
        const addMembers = (t: Type): void => {
            if (!(t instanceof UnionType)) {
                members.add(t);
            } else if (!unions.has(t)) {
                unions.add(t);
                t.members.forEach(addMembers);
            }
        };

        types.forEach(addMembers);
        if (iterableSome(unions, (u) => unionsInIntersections.has(u))) {
            return undefined;
        }

        const objects = setFilter(members, (t) => t.kind !== "null");
        if (discriminatedUnionForMembers(objects) === undefined) {
            return undefined;
        }

        const reconstitute = (ts: Iterable<Type>): Set<TypeRef> =>
            new Set(
                Array.from(ts).map((t) =>
                    builder.reconstituteTypeRef(t.typeRef),
                ),
            );
        const attributesOf = (ts: Iterable<Type>): TypeAttributes =>
            builder.reconstituteTypeAttributes(
                combineTypeAttributesOfTypes("union", ts),
            );
        if (objects.size === members.size) {
            return builder.getUnionType(
                attributesOf(unions),
                reconstitute(objects),
                forwardingRef,
            );
        }

        // Use the same type for the union with `null` and the one without it.
        const union = iterableFind(
            unions,
            (u) =>
                discriminatedUnionForType(u) !== undefined &&
                u.members.size === objects.size &&
                iterableEvery(u.members, (m) => objects.has(m)),
        );
        const unionRef =
            union === undefined
                ? builder.getUnionType(
                      attributesOf(unions),
                      reconstitute(objects),
                  )
                : builder.reconstituteTypeRef(union.typeRef);
        return builder.getUnionType(
            union === undefined
                ? emptyTypeAttributes
                : attributesOf(setFilter(unions, (u) => u !== union)),
            reconstitute(setFilter(members, (t) => t.kind === "null")).add(
                unionRef,
            ),
            forwardingRef,
        );
    }

    function replace(
        types: ReadonlySet<Type>,
        builder: GraphRewriteBuilder<Type>,
        forwardingRef: TypeRef,
    ): TypeRef {
        unionKeyToRef.set(unionKeyForTypes(types), forwardingRef);

        const discriminated = makeDiscriminatedUnion(
            types,
            builder,
            forwardingRef,
        );
        if (discriminated !== undefined) return discriminated;

        let unionBuilder: UnifyUnionBuilder;
        const unifyTypeRefs = (trefs: TypeRef[]): TypeRef => {
            assert(
                trefs.length > 0,
                "Must have at least one type to build union",
            );

            const maybeReconstituted = builder.lookupTypeRefs(
                trefs,
                undefined,
                false,
            );
            if (maybeReconstituted !== undefined) {
                return maybeReconstituted;
            }

            const typesToUnify = new Set(
                trefs.map((tref) => derefTypeRef(tref, graph)),
            );
            if (
                iterableSome(typesToUnify, (t) =>
                    containsIntersection(t, new Set()),
                )
            ) {
                trefs = trefs.map((tref) =>
                    builder.reconstituteType(derefTypeRef(tref, graph)),
                );
                if (trefs.length === 1) {
                    return trefs[0];
                }

                needsRepeat = true;
                return builder.getUnionType(
                    emptyTypeAttributes,
                    new Set(trefs),
                );
            }

            const key = unionKeyForTypes(typesToUnify);
            const maybeRef = unionKeyToRef.get(key);
            if (maybeRef !== undefined) {
                return maybeRef;
            }

            return builder.withForwardingRef(
                undefined,
                (nestedForwardingRef) => {
                    unionKeyToRef.set(key, nestedForwardingRef);
                    const nested = makeDiscriminatedUnion(
                        typesToUnify,
                        builder,
                        nestedForwardingRef,
                    );
                    if (nested !== undefined) return nested;
                    return unifyTypes(
                        typesToUnify,
                        emptyTypeAttributes,
                        builder,
                        unionBuilder,
                        conflateNumbers,
                        nestedForwardingRef,
                    );
                },
            );
        };

        unionBuilder = new UnifyUnionBuilder(
            builder,
            makeObjectTypes,
            true,
            unifyTypeRefs,
        );
        return unifyTypes(
            types,
            emptyTypeAttributes,
            builder,
            unionBuilder,
            conflateNumbers,
            forwardingRef,
        );
    }

    const allUnions = setFilter(
        graph.allTypesUnordered(),
        (t) => t instanceof UnionType,
    ) as Set<UnionType>;
    const nonCanonicalUnions = setFilter(allUnions, (u) => !isFinished(u));
    let foundIntersection = false;
    const groups = makeGroupsToFlatten(nonCanonicalUnions, (members, u) => {
        messageAssert(members.size > 0, "IRNoEmptyUnions", {});
        if (
            !iterableSome(members, (m) => m instanceof IntersectionType) &&
            !mustResolveDiscriminator(u, members)
        ) {
            return true;
        }

        // FIXME: This is stupid.  `flattenUnions` returns true when no more union
        // flattening is necessary, but `resolveIntersections` can introduce new
        // unions that might require flattening, so now `flattenUnions` needs to take
        // that into account.  Either change `resolveIntersections` such that it
        // doesn't introduce non-canonical unions (by using `unifyTypes`), or have
        // some other way to tell whether more work is needed that doesn't require
        // the two passes to know about each other.
        foundIntersection = true;
        return false;
    });
    graph = graph.rewrite(
        "flatten unions",
        stringTypeMapping,
        false,
        groups,
        debugPrintReconstitution,
        replace,
    );

    // console.log(`flattened ${nonCanonicalUnions.size} of ${unions.size} unions`);
    return [graph, !needsRepeat && !foundIntersection];
}
