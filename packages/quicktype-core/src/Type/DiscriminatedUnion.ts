import { iterableEvery, iterableFirst, iterableSome } from "collection-utils";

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

/** The result is `undefined` if not all members are objects with properties. */
function objectsInMembers(members: Iterable<Type>): ObjectType[] | undefined {
    const objects: ObjectType[] = [];
    for (const t of members) {
        if (!(t instanceof ObjectType) || t.kind === "map") return undefined;
        objects.push(t);
    }

    return objects.length < 2 ? undefined : objects;
}

/** Whether a required property of this type can't be missing. */
function rejectsMissingValue(t: Type, seen = new Set<Type>()): boolean {
    if (seen.has(t)) return true;
    seen.add(t);
    if (t instanceof UnionType) {
        return iterableEvery(t.members, (m) => rejectsMissingValue(m, seen));
    }

    // Some languages treat missing properties like `null`.
    return !["any", "none", "null", "intersection"].includes(t.kind);
}

/**
 * Whether every member of a union is an object that is invalid as any of the
 * others, so that we find the right one by trying them in any order.
 *
 * An object is invalid as another one if it doesn't have a property that the
 * other one requires. If the target language rejects unknown properties,
 * it's also invalid if the other one doesn't allow all of its properties.
 */
export function areObjectsDistinct(
    members: Iterable<Type>,
    rejectsUnknownProperties: boolean,
): boolean {
    const objects = objectsInMembers(members);
    if (objects === undefined) return false;

    function isInvalidAs(o: ObjectType, other: ObjectType): boolean {
        const properties = o.getProperties();
        const otherProperties = other.getProperties();
        for (const [name, p] of otherProperties) {
            if (properties.has(name) || p.isOptional) continue;
            if (rejectsMissingValue(p.type)) return true;
        }

        return (
            rejectsUnknownProperties &&
            otherProperties.size > 0 &&
            other.getAdditionalProperties() === undefined &&
            iterableSome(
                properties.keys(),
                (name) => !otherProperties.has(name),
            )
        );
    }

    return objects.every((o) =>
        objects.every((other) => o === other || isInvalidAs(o, other)),
    );
}

/** Whether this is a union of several objects that we didn't merge. */
export function isUnionOfObjects(t: Type): boolean {
    return t instanceof UnionType && objectsInMembers(t.members) !== undefined;
}

/**
 * For each object in a union, what to call it to tell it from the others: the
 * value of the discriminator, or a property that only this object has.
 */
export function labelsForUnionOfObjects(
    u: UnionType,
): ReadonlyMap<ObjectType, string> {
    const discriminated = discriminatedUnionForType(u);
    if (discriminated !== undefined) return discriminated.values;

    const labels = new Map<ObjectType, string>();
    const objects = objectsInMembers(u.members) ?? [];
    for (const o of objects) {
        const own = Array.from(o.getProperties()).filter(([name]) =>
            objects.every((x) => x === o || !x.getProperties().has(name)),
        );
        const label = own.find(([_, p]) => !p.isOptional) ?? own[0];
        if (label !== undefined) labels.set(o, label[0]);
    }

    return labels;
}

/**
 * Find out how to tell the members of a union apart. This only works if all of
 * them are objects. If a value can also be `null`, the discriminated union is
 * a member of another union.
 */
export function discriminatedUnionForMembers(
    members: Iterable<Type>,
): DiscriminatedUnion | undefined {
    const objects = objectsInMembers(members);
    if (objects === undefined) return undefined;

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
