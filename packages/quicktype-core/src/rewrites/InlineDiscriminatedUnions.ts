import { iterableFirst, mapFilter, mapMap } from "collection-utils";

import {
    type Discriminator,
    discriminatorTypeAttributeKind,
} from "../attributes/Discriminator.js";
import { combineTypeAttributes } from "../attributes/TypeAttributes.js";
import type { GraphRewriteBuilder } from "../GraphRewriting.js";
import { defined } from "../support/Support.js";
import { discriminatedUnionForType } from "../Type/DiscriminatedUnion.js";
import { ClassType, type Type } from "../Type/Type.js";
import type { StringTypeMapping } from "../Type/TypeBuilderUtils.js";
import type { TypeGraph } from "../Type/TypeGraph.js";
import type { TypeRef } from "../Type/TypeRef.js";

function containsItself(t: Type): boolean {
    const seen = new Set<Type>();
    const queue = Array.from(t.getChildren());
    for (;;) {
        const child = queue.pop();
        if (child === undefined) return false;
        if (child === t) return true;
        if (seen.has(child)) continue;
        seen.add(child);
        queue.push(...Array.from(child.getChildren()));
    }
}

/**
 * Make the classes in discriminated unions part of the union, by moving the
 * discriminator from their properties to an attribute.
 *
 * This leaves alone unions with classes that are also used by themselves,
 * because those need all their properties.
 */
export function inlineDiscriminatedUnions(
    graph: TypeGraph,
    stringTypeMapping: StringTypeMapping,
    canInline: (isRecursive: boolean) => boolean,
    debugPrintReconstitution: boolean,
): TypeGraph {
    const topLevels = new Set(graph.topLevels.values());
    const discriminators = new Map<ClassType, Discriminator>();
    for (const u of graph.allTypesUnordered()) {
        const discriminated = discriminatedUnionForType(u);
        if (discriminated === undefined || discriminated.isInlined) continue;

        const { property, values } = discriminated;
        const classes = Array.from(values.keys());
        const areOnlyUsedHere = classes.every(
            (c) =>
                c instanceof ClassType &&
                !topLevels.has(c) &&
                graph.getParentsOfType(c).size === 1,
        );
        if (!areOnlyUsedHere || !canInline(containsItself(u))) continue;

        values.forEach((value, c) => {
            discriminators.set(c as ClassType, { property, value });
        });
    }

    if (discriminators.size === 0) return graph;

    function replace(
        setOfOneClass: ReadonlySet<ClassType>,
        builder: GraphRewriteBuilder<ClassType>,
        forwardingRef: TypeRef,
    ): TypeRef {
        const c = defined(iterableFirst(setOfOneClass));
        const discriminator = defined(discriminators.get(c));
        // The type of the discriminator is not in the new graph.
        builder.setLostTypeAttributes();
        const properties = mapFilter(
            c.getProperties(),
            (_, name) => name !== discriminator.property,
        );
        return builder.getUniqueClassType(
            combineTypeAttributes(
                "union",
                builder.reconstituteTypeAttributes(c.getAttributes()),
                discriminatorTypeAttributeKind.makeAttributes(discriminator),
            ),
            c.isFixed,
            mapMap(properties, (p) =>
                builder.makeClassProperty(
                    builder.reconstituteTypeRef(p.typeRef),
                    p.isOptional,
                ),
            ),
            forwardingRef,
        );
    }

    return graph.rewrite(
        "inline discriminated unions",
        stringTypeMapping,
        false,
        Array.from(discriminators.keys()).map((c) => [c]),
        debugPrintReconstitution,
        replace,
    );
}
