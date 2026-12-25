import { iterableFirst } from "collection-utils";

import { discriminatorTypeAttributeKind } from "../attributes/Discriminator.js";
import { stringTypesTypeAttributeKind } from "../attributes/StringTypes.js";
import { defined } from "../support/Support.js";
import { followTargetType } from "../Transformers.js";

import { EnumType, ObjectType, type Type, UnionType } from "./Type.js";

/** A union of objects that one of their properties tells apart. */
export interface DiscriminatedUnion {
    /**
     * Whether the objects are part of the union, and don't include the
     * discriminator in their properties.
     */
    isInlined: boolean;
    /** The name of the property that tells the objects apart. */
    property: string;
    /** The value of the property for each of the objects. */
    values: ReadonlyMap<ObjectType, string>;
}

/** The result is `undefined` unless there is only one possible string. */
function onlyStringValue(t: Type): string | undefined {
    // If the target language transforms enums, they are strings here.
    t = followTargetType(t);
    if (t instanceof UnionType && t.members.size === 1) {
        return onlyStringValue(defined(iterableFirst(t.members)));
    }

    if (t instanceof EnumType) {
        return t.cases.size === 1 ? iterableFirst(t.cases) : undefined;
    }

    if (t.kind !== "string") return undefined;
    const stringTypes = stringTypesTypeAttributeKind.tryGetInAttributes(
        t.getAttributes(),
    );
    if (stringTypes?.cases?.size !== 1) return undefined;
    if (stringTypes.transformations.size > 0) return undefined;
    return iterableFirst(stringTypes.cases.keys());
}

function valuesOfProperty(
    objects: readonly ObjectType[],
    property: string,
): ReadonlyMap<ObjectType, string> | undefined {
    if (property === "") return undefined;
    const values = new Map<ObjectType, string>();
    for (const o of objects) {
        const p = o.getProperties().get(property);
        if (p === undefined || p.isOptional) return undefined;
        const value = onlyStringValue(p.type);
        // Not all languages can represent an empty name.
        if (value === undefined || value === "") return undefined;
        values.set(o, value);
    }

    return new Set(values.values()).size === objects.length
        ? values
        : undefined;
}

/**
 * Find out how to tell the members of a union apart. This only works if all of
 * them are objects. If a value can also be `null`, the discriminated union is
 * a member of another union.
 */
export function discriminatedUnionForMembers(
    members: Iterable<Type>,
): DiscriminatedUnion | undefined {
    const objects: ObjectType[] = [];
    for (const t of members) {
        if (!(t instanceof ObjectType) || t.kind === "map") return undefined;
        objects.push(t);
    }

    if (objects.length < 2) return undefined;

    const discriminators = objects.map((o) =>
        discriminatorTypeAttributeKind.tryGetInAttributes(o.getAttributes()),
    );
    const first = discriminators[0];
    if (first !== undefined) {
        const { property } = first;
        const values = new Map<ObjectType, string>();
        objects.forEach((o, i) => {
            const discriminator = discriminators[i];
            if (discriminator?.property === property) {
                values.set(o, discriminator.value);
            }
        });
        return values.size === objects.length
            ? { isInlined: true, property, values }
            : undefined;
    }

    for (const property of objects[0].getProperties().keys()) {
        const values = valuesOfProperty(objects, property);
        if (values !== undefined) return { isInlined: false, property, values };
    }

    return undefined;
}

export function discriminatedUnionForType(
    t: Type,
): DiscriminatedUnion | undefined {
    return t instanceof UnionType
        ? discriminatedUnionForMembers(t.members)
        : undefined;
}
