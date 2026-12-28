import { iterableFirst, setFilter } from "collection-utils";

import {
    StringTypes,
    stringTypesTypeAttributeKind,
} from "../attributes/StringTypes.js";
import { combineTypeAttributes } from "../attributes/TypeAttributes.js";
import type { GraphRewriteBuilder } from "../GraphRewriting.js";
import { assert, defined } from "../support/Support.js";
import type { PrimitiveType, Type, UnionType } from "../Type/Type.js";
import type { StringTypeMapping } from "../Type/TypeBuilderUtils.js";
import type { TypeGraph } from "../Type/TypeGraph.js";
import type { TypeRef } from "../Type/TypeRef.js";
import {
    combineTypeAttributesOfTypes,
    stringTypesForType,
} from "../Type/TypeUtils.js";

// A union needs replacing if it contains more than one string type, one of them being
// a basic string type.  If the target language can't tell several string types apart,
// then two of them that are not enums are enough.
function unionNeedsReplacing(
    u: UnionType,
    supportsSeveralStringTypes: boolean,
): ReadonlySet<Type> | undefined {
    const stringMembers = u.stringTypeMembers;
    if (stringMembers.size <= 1) return undefined;
    const stringType = u.findMember("string");
    if (stringType === undefined) {
        if (supportsSeveralStringTypes) return undefined;
        const nonEnums = setFilter(stringMembers, (t) => t.kind !== "enum");
        return nonEnums.size > 1 ? stringMembers : undefined;
    }

    assert(
        !stringTypesForType(stringType as PrimitiveType).isRestricted,
        "We must only flatten strings if we have no restriced strings",
    );
    return stringMembers;
}

// Replaces all string types in an enum with the basic string type.
function replaceUnion(
    supportsSeveralStringTypes: boolean,
    group: ReadonlySet<UnionType>,
    builder: GraphRewriteBuilder<UnionType>,
    forwardingRef: TypeRef,
): TypeRef {
    assert(group.size === 1);
    const u = defined(iterableFirst(group));
    const stringMembers = defined(
        unionNeedsReplacing(u, supportsSeveralStringTypes),
    );
    // `getStringType` needs string types, but none of the members have any if there
    // is no basic string type.
    const stringAttributes = stringTypesTypeAttributeKind.modifyInAttributes(
        combineTypeAttributesOfTypes("union", stringMembers),
        () => StringTypes.unrestricted,
    );
    const types: TypeRef[] = [];
    for (const t of u.members) {
        if (stringMembers.has(t)) continue;
        types.push(builder.reconstituteType(t));
    }

    if (types.length === 0) {
        return builder.getStringType(
            combineTypeAttributes("union", stringAttributes, u.getAttributes()),
            undefined,
            forwardingRef,
        );
    }

    types.push(builder.getStringType(stringAttributes, undefined));
    return builder.getUnionType(
        u.getAttributes(),
        new Set(types),
        forwardingRef,
    );
}

export function flattenStrings(
    graph: TypeGraph,
    stringTypeMapping: StringTypeMapping,
    supportsSeveralStringTypes: boolean,
    debugPrintReconstitution: boolean,
): TypeGraph {
    const allUnions = graph.allNamedTypesSeparated().unions;
    const unionsToReplace = Array.from(allUnions)
        .filter(
            (u) =>
                unionNeedsReplacing(u, supportsSeveralStringTypes) !==
                undefined,
        )
        .map((t) => [t]);
    return graph.rewrite(
        "flatten strings",
        stringTypeMapping,
        false,
        unionsToReplace,
        debugPrintReconstitution,
        (group, builder, forwardingRef) =>
            replaceUnion(
                supportsSeveralStringTypes,
                group,
                builder,
                forwardingRef,
            ),
    );
}
