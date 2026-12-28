import {
    anyTypeIssueAnnotation,
    nullTypeIssueAnnotation,
} from "../../Annotation.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import type { Name, Namer } from "../../Naming.js";
import { type Sourcelike, maybeAnnotated, modifySource } from "../../Source.js";
import { snakeCase } from "../../support/Strings.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";
import {
    type ClassProperty,
    type ClassType,
    type EnumType,
    type Type,
    type UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";

import { keywords, standardLibraryNames } from "./constants.js";
import {
    camelNamingFunction,
    crystalStringEscape,
    snakeNamingFunction,
} from "./utils.js";

export class CrystalRenderer extends ConvenienceRenderer {
    protected makeNamedTypeNamer(): Namer {
        return camelNamingFunction;
    }

    protected namerForObjectProperty(): Namer | null {
        return snakeNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer | null {
        return camelNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer | null {
        return camelNamingFunction;
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return [...keywords, ...standardLibraryNames];
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected get commentLineStart(): string {
        return "# ";
    }

    private nullableCrystalType(t: Type, withIssues: boolean): Sourcelike {
        return [this.crystalType(t, withIssues), "?"];
    }

    protected isImplicitCycleBreaker(t: Type): boolean {
        const kind = t.kind;
        return kind === "array" || kind === "map";
    }

    private crystalType(t: Type, withIssues = false): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) =>
                maybeAnnotated(
                    withIssues,
                    anyTypeIssueAnnotation,
                    "JSON::Any?",
                ),
            (_nullType) =>
                maybeAnnotated(withIssues, nullTypeIssueAnnotation, "Nil"),
            (_boolType) => "Bool",
            (_integerType) => "Int64",
            (_doubleType) => "Float64",
            (_stringType) => "String",
            (arrayType) => [
                "Array(",
                this.crystalType(arrayType.items, withIssues),
                ")",
            ],
            (classType) => this.nameForNamedType(classType),
            (mapType) => [
                "Hash(String, ",
                this.crystalType(mapType.values, withIssues),
                ")",
            ],
            (_enumType) => "String",
            (unionType) => {
                const nullable = nullableFromUnion(unionType);

                if (nullable !== null)
                    return this.nullableCrystalType(nullable, withIssues);

                const [hasNull] = removeNullFromUnion(unionType);

                const name = this.nameForNamedType(unionType);

                return hasNull !== null ? ([name, "?"] as Sourcelike) : name;
            },
        );
    }

    private breakCycle(t: Type, withIssues: boolean): Sourcelike {
        return this.crystalType(t, withIssues);
    }

    private emitRenameAttribute(propName: Name, jsonName: string): void {
        const escapedName = crystalStringEscape(jsonName);
        const namesDiffer = this.sourcelikeToString(propName) !== escapedName;
        if (namesDiffer) {
            this.emitLine('@[JSON::Field(key: "', escapedName, '")]');
        }
    }

    // `JSON::Serializable` pastes the keys of required properties into a string
    // literal without escaping them, so keys that are not literal text there
    // must be checked by the generated code instead.
    private needsExplicitRequiredCheck(
        jsonName: string,
        prop: ClassProperty,
    ): boolean {
        const { type } = prop;
        return (
            /["\\]|#\{/.test(jsonName) &&
            !type.isNullable &&
            type.kind !== "any" &&
            type.kind !== "null"
        );
    }

    protected emitStructDefinition(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));

        const structBody = (): void => {
            const checked: Array<[Name, string]> = [];
            this.forEachClassProperty(c, "none", (name, jsonName, prop) => {
                this.ensureBlankLine();
                this.emitDescription(
                    this.descriptionForClassProperty(c, jsonName),
                );
                this.emitRenameAttribute(name, jsonName);
                const needsCheck = this.needsExplicitRequiredCheck(
                    jsonName,
                    prop,
                );
                if (needsCheck) checked.push([name, jsonName]);
                this.emitLine(
                    needsCheck ? "property! " : "property ",
                    name,
                    " : ",
                    this.crystalType(prop.type, true),
                );
            });
            if (checked.length === 0) return;

            this.ensureBlankLine();
            this.emitLine("protected def after_initialize");
            this.indent(() => {
                for (const [name, jsonName] of checked) {
                    this.emitLine(
                        'raise JSON::SerializableError.new("Missing JSON attribute: ',
                        crystalStringEscape(jsonName),
                        '", self.class.to_s, nil, 0, 0, nil) if @',
                        name,
                        ".nil?",
                    );
                }
            });
            this.emitLine("end");
        };

        this.emitBlock(["class ", className], () => {
            for (const u of this.namedUnions) {
                const values = discriminatedUnionForType(u)?.values;
                if (values?.has(c) === true) {
                    this.emitLine("include ", this.nameForNamedType(u));
                }
            }

            structBody();
        });
    }

    protected emitBlock(line: Sourcelike, f: () => void): void {
        this.emitLine(line);
        this.indent(() => {
            this.emitLine("include JSON::Serializable");
        });
        this.ensureBlankLine();
        this.indent(f);
        this.emitLine("end");
    }

    protected emitEnum(line: Sourcelike, f: () => void): void {
        this.emitLine(line);
        this.indent(f);
        this.emitLine("end");
    }

    protected emitUnion(u: UnionType, unionName: Name): void {
        const isMaybeWithSingleType = nullableFromUnion(u);

        if (isMaybeWithSingleType !== null) {
            return;
        }

        // The objects include a module, which must come before them.
        if (discriminatedUnionForType(u) !== undefined) return;

        this.emitDescription(this.descriptionForType(u));

        const [, nonNulls] = removeNullFromUnion(u);

        const types: Sourcelike[][] = [];
        this.forEachUnionMember(u, nonNulls, "none", null, (_name, t) => {
            const crystalType = this.breakCycle(t, true);
            types.push([crystalType]);
        });

        this.emitLine([
            "alias ",
            unionName,
            " = ",
            types
                .map((r) => r.map((sl) => this.sourcelikeToString(sl)))
                .join(" | "),
        ]);
    }

    private emitDiscriminatedUnions(): void {
        this.forEachUnion("leading-and-interposing", (u, name) => {
            const discriminated = discriminatedUnionForType(u);
            if (discriminated === undefined) return;

            this.emitDescription(this.descriptionForType(u));
            this.emitBlock(["module ", name], () => {
                const { property, values } = discriminated;
                this.emitLine(
                    'use_json_discriminator "',
                    crystalStringEscape(property),
                    '", {',
                );
                this.indent(() => {
                    values.forEach((value, o) => {
                        this.emitLine(
                            '"',
                            crystalStringEscape(value),
                            '" => ',
                            this.nameForNamedType(o),
                            ",",
                        );
                    });
                });
                this.emitLine("}");
                this.ensureBlankLine();
                // Only classes have this method already.
                this.emitLine("def self.from_json(string_or_io)");
                this.indent(() =>
                    this.emitLine("new(JSON::PullParser.new(string_or_io))"),
                );
                this.emitLine("end");
            });
        });
    }

    protected emitTopLevelAlias(t: Type, name: Name): void {
        this.emitLine("alias ", name, " = ", this.crystalType(t));
    }

    protected emitLeadingComments(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        this.emitUsageGuide(
            this.topLevelExamples((_t, name) => {
                const variable = modifySource(snakeCase, name);
                return [
                    [variable, " = ", name, ".from_json(json)"],
                    ["json = ", variable, ".to_json"],
                ];
            }),
        );
    }

    protected emitSourceStructure(): void {
        this.emitLeadingComments();
        this.ensureBlankLine();
        this.emitLine('require "json"');

        this.forEachTopLevel(
            "leading",
            (t, name) => this.emitTopLevelAlias(t, name),
            (t) =>
                t.kind === "enum" ||
                this.namedTypeToNameForTopLevel(t) === undefined,
        );

        this.emitDiscriminatedUnions();
        this.forEachObject(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitStructDefinition(c, name),
        );
        this.forEachUnion("leading-and-interposing", (u, name) =>
            this.emitUnion(u, name),
        );
    }
}
