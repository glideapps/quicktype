import {
    type Declaration,
    type EnumMember,
    type KeywordName,
    type LiteralValue,
    type Location,
    type MappedNode,
    type Module,
    type ObjectNode,
    type Property,
    type Scope,
    type TupleElement,
    type TypeNode,
    type TypeParameter,
    keyword,
} from "./AST.js";
import { typeScriptError } from "./errors.js";
import {
    ScannerError,
    type Token,
    findSubstitutionEnd,
    scan,
    unescapeString,
} from "./Scanner.js";

const keywordNames: ReadonlySet<string> = new Set<KeywordName>([
    "any",
    "bigint",
    "boolean",
    "never",
    "null",
    "number",
    "object",
    "string",
    "symbol",
    "undefined",
    "unknown",
    "void",
]);

const memberModifiers: ReadonlySet<string> = new Set([
    "abstract",
    "accessor",
    "async",
    "declare",
    "get",
    "override",
    "private",
    "protected",
    "public",
    "readonly",
    "set",
    "static",
]);

// Words that begin a statement when they come first on a line. We use these to
// find the end of code that we skip.
const statementWords: ReadonlySet<string> = new Set([
    "abstract",
    "async",
    "class",
    "const",
    "declare",
    "do",
    "enum",
    "export",
    "for",
    "function",
    "if",
    "import",
    "interface",
    "let",
    "module",
    "namespace",
    "return",
    "switch",
    "throw",
    "try",
    "type",
    "var",
    "while",
]);

const binaryPrecedences: { [operator: string]: number } = {
    "|": 1,
    "^": 2,
    "&": 3,
    "<<": 4,
    ">>": 4,
    "+": 5,
    "-": 5,
    "*": 6,
    "/": 6,
    "%": 6,
};

type ConstantValue = string | number;

function applyBinaryOperator(
    operator: string,
    left: ConstantValue,
    right: ConstantValue,
): ConstantValue | undefined {
    if (typeof left === "string" || typeof right === "string") {
        return operator === "+" ? `${left}${right}` : undefined;
    }

    switch (operator) {
        case "|":
            return left | right;
        case "^":
            return left ^ right;
        case "&":
            return left & right;
        case "<<":
            return left << right;
        case ">>":
            return left >> right;
        case "+":
            return left + right;
        case "-":
            return left - right;
        case "*":
            return left * right;
        case "/":
            return left / right;
        case "%":
            return left % right;
        default:
            return undefined;
    }
}

/** What TypeScript infers for a value that can be reassigned. */
function widenLiterals(node: TypeNode): TypeNode {
    switch (node.kind) {
        case "literal":
            return keyword(typeof node.value as KeywordName);
        case "tuple":
            return {
                kind: "array",
                elementType: {
                    kind: "union",
                    members: node.elements.map((e) => widenLiterals(e.type)),
                },
            };
        case "object":
            return {
                ...node,
                properties: node.properties.map((p) => ({
                    ...p,
                    type: widenLiterals(p.type),
                })),
            };
        default:
            return node;
    }
}

function createModule(source: string, fileName: string | undefined): Module {
    return {
        declarations: new Map(),
        defaultExport: undefined,
        exportAliases: new Map(),
        fileName,
        imports: new Map(),
        reexports: new Map(),
        source,
        starExports: [],
        variables: new Map(),
    };
}

/**
 * Parses the type declarations in a TypeScript file.
 *
 * Everything that doesn't declare a type, such as functions and statements, is
 * skipped without being checked.
 */
class Parser {
    private readonly _module: Module;

    private _tokens: Token[];

    private _index = 0;

    private _namespace = "";

    private _typeParameters: TypeParameter[] = [];

    // In the `extends` part of a conditional type, a further `extends`
    // belongs to the outer type.
    private _allowConditional = true;

    public constructor(source: string, fileName: string | undefined) {
        this._module = createModule(source, fileName);
        this._tokens = this.scan(0, source.length);
    }

    public parse(): Module {
        this.parseStatements(() => this.current.kind === "end");
        return this._module;
    }

    // Tokens

    private scan(start: number, end: number): Token[] {
        try {
            return scan(this._module.source, start, end);
        } catch (e) {
            if (e instanceof ScannerError) {
                return typeScriptError(e.message, {
                    module: this._module,
                    position: e.position,
                });
            }

            throw e;
        }
    }

    private get current(): Token {
        return this._tokens[this._index];
    }

    private peek(offset: number): Token {
        const last = this._tokens.length - 1;
        return this._tokens[Math.min(this._index + offset, last)];
    }

    private next(): Token {
        const token = this.current;
        if (token.kind !== "end") this._index += 1;
        return token;
    }

    /** The comment at the end of the line that we just parsed. */
    private get trailingComment(): string | undefined {
        return this._tokens[this._index - 1]?.trailingComment;
    }

    private is(text: string, offset = 0): boolean {
        const token = this.peek(offset);
        return (
            (token.kind === "punctuation" || token.kind === "identifier") &&
            token.text === text
        );
    }

    private isIdentifier(offset = 0): boolean {
        return this.peek(offset).kind === "identifier";
    }

    private eat(text: string): boolean {
        if (!this.is(text)) return false;
        this._index += 1;
        return true;
    }

    private expect(text: string): void {
        if (!this.eat(text)) this.fail(`'${text}'`);
    }

    private expectIdentifier(): string {
        if (!this.isIdentifier()) this.fail("a name");
        return this.next().text;
    }

    private fail(expected: string): never {
        const token = this.current;
        const found = token.kind === "end" ? "the end" : `'${token.text}'`;
        return typeScriptError(
            `Expected ${expected}, but found ${found}`,
            this.location(),
        );
    }

    private location(token = this.current): Location {
        return { module: this._module, position: token.position };
    }

    private get scope(): Scope {
        return { module: this._module, namespace: this._namespace };
    }

    private isOpenBracket(): boolean {
        return this.is("(") || this.is("[") || this.is("{");
    }

    private isCloseBracket(): boolean {
        return this.is(")") || this.is("]") || this.is("}");
    }

    /** Skip from an open bracket to right after the matching close bracket. */
    private skipBrackets(): void {
        let depth = 0;
        do {
            if (this.current.kind === "end") this.fail("a closing bracket");
            if (this.isOpenBracket()) depth += 1;
            if (this.isCloseBracket()) depth -= 1;
            this._index += 1;
        } while (depth > 0);
    }

    private skipDecorators(): void {
        while (this.eat("@")) {
            if (!this.is("(")) this.parseQualifiedName();
            if (this.is("(")) this.skipBrackets();
        }
    }

    private parseQualifiedName(): string {
        let name = this.expectIdentifier();
        while (this.eat(".")) {
            name += `.${this.expectIdentifier()}`;
        }

        return name;
    }

    // Skipping code

    /** Whether the current token can't continue what's on the line before. */
    private startsNewLineOfCode(): boolean {
        const { kind, onNewLine, text } = this.current;
        if (!onNewLine || this._index === 0) return false;
        if (kind === "punctuation" && !"@[}#".includes(text)) return false;
        const previous = this._tokens[this._index - 1];
        return previous.kind !== "punctuation" || ")]}".includes(previous.text);
    }

    private skipExpression(stopAtComma: boolean): void {
        const start = this._index;
        while (this.current.kind !== "end") {
            if (this.is(";") || this.isCloseBracket()) return;
            if (stopAtComma && this.is(",")) return;
            if (this._index > start && this.startsNewLineOfCode()) return;
            if (this.isOpenBracket()) {
                this.skipBrackets();
            } else {
                this._index += 1;
            }
        }
    }

    private skipStatement(): void {
        const start = this._index;
        while (this.current.kind !== "end") {
            if (this.eat(";")) return;
            if (this._index > start) {
                if (this.is("}")) return;
                const { onNewLine, text } = this.current;
                if (
                    onNewLine &&
                    this.isIdentifier() &&
                    statementWords.has(text)
                ) {
                    return;
                }
            }

            if (this.isOpenBracket()) {
                this.skipBrackets();
            } else {
                this._index += 1;
            }
        }
    }

    // Statements

    private parseStatements(isAtEnd: () => boolean): void {
        while (!isAtEnd()) {
            if (this.current.kind === "end") this.fail("'}'");
            if (!this.eat(";")) this.parseStatement();
        }
    }

    private parseStatement(): void {
        const { documentation } = this.current;
        this.skipDecorators();

        let isDefault = false;
        if (this.eat("export")) {
            if (this.parseExportClause()) return;
            if (this.eat("default")) {
                isDefault = true;
                const isDeclaration =
                    this.is("interface") ||
                    this.is("class") ||
                    this.is("abstract") ||
                    this.is("enum");
                if (!isDeclaration) {
                    if (this.isIdentifier() && !this.is("function")) {
                        const { text } = this.current;
                        this._module.defaultExport = this._namespace + text;
                    }

                    this.skipStatement();
                    return;
                }
            }
        }

        this.skipDecorators();
        while (
            ((this.is("declare") || this.is("abstract")) &&
                this.isIdentifier(1)) ||
            (this.is("const") && this.is("enum", 1))
        ) {
            this._index += 1;
        }

        const declaration = this.parseDeclaration(documentation);
        if (declaration !== undefined) {
            this.addDeclaration(declaration);
            if (isDefault) this._module.defaultExport = declaration.name;
            return;
        }

        if (this.is("import")) {
            this.parseImport();
        } else if (this.isNamespace()) {
            this.parseNamespace();
        } else if (this.is("const") || this.is("let") || this.is("var")) {
            this.parseVariables();
        } else {
            this.checkSkippable();
            this.skipStatement();
        }
    }

    /**
     * We don't check code that isn't a type declaration, but if it looks like
     * a misspelled one, or like JSON, then ignoring it would be confusing.
     */
    private checkSkippable(): void {
        if (!this.isIdentifier()) {
            if (this.is("}") || this.is("{") || this.is("[")) {
                this.fail("a type declaration");
            }

            return;
        }

        const { text } = this.current;
        const looksLikeDeclaration =
            this.isIdentifier(1) && !this.peek(1).onNewLine;
        const isStatement =
            statementWords.has(text) ||
            /^(?:await|delete|new|typeof|using|void)$/.test(text);
        if (looksLikeDeclaration && (!isStatement || text === "type")) {
            this.fail("a type declaration");
        }
    }

    private addDeclaration(declaration: Declaration): void {
        const { declarations } = this._module;
        const existing = declarations.get(declaration.name);
        if (
            existing?.kind === "interface" &&
            declaration.kind === "interface"
        ) {
            existing.body.properties.push(...declaration.body.properties);
            existing.body.indexType ??= declaration.body.indexType;
            existing.baseTypes.push(...declaration.baseTypes);
            existing.documentation ??= declaration.documentation;
            return;
        }

        if (existing?.kind === "enum" && declaration.kind === "enum") {
            existing.members.push(...declaration.members);
            return;
        }

        declarations.set(declaration.name, declaration);
    }

    private parseDeclaration(
        documentation: string | undefined,
    ): Declaration | undefined {
        const location = this.location();
        const outerTypeParameters = this._typeParameters;
        const word = this.current.text;
        const isNamed = this.isIdentifier(1);
        if (!this.isIdentifier()) return undefined;

        try {
            if (word === "interface" && isNamed) {
                this._index += 1;
                const name = this._namespace + this.expectIdentifier();
                const typeParameters = this.parseTypeParameters();
                const baseTypes: TypeNode[] = [];
                if (this.eat("extends")) {
                    do {
                        baseTypes.push(this.parsePostfixType());
                    } while (this.eat(","));
                }

                return {
                    kind: "interface",
                    baseTypes,
                    body: this.parseMembers(false),
                    documentation,
                    location,
                    name,
                    typeParameters,
                };
            }

            if (word === "type" && isNamed) {
                this._index += 1;
                const name = this._namespace + this.expectIdentifier();
                const typeParameters = this.parseTypeParameters();
                this.expect("=");
                const type = this.parseType();
                this.expectStatementEnd();
                return {
                    kind: "alias",
                    documentation: documentation ?? this.trailingComment,
                    location,
                    name,
                    type,
                    typeParameters,
                };
            }

            if (word === "class" && (isNamed || this.is("{", 1))) {
                return this.parseClass(documentation);
            }

            if (word === "enum" && isNamed) {
                this._index += 1;
                const name = this._namespace + this.expectIdentifier();
                return {
                    kind: "enum",
                    documentation,
                    location,
                    members: this.parseEnumMembers(name),
                    name,
                    typeParameters: [],
                };
            }
        } finally {
            this._typeParameters = outerTypeParameters;
        }

        return undefined;
    }

    private expectStatementEnd(): void {
        const isAtEnd =
            this.eat(";") ||
            this.is("}") ||
            this.current.onNewLine ||
            this.current.kind === "end";
        if (!isAtEnd) this.fail("';'");
    }

    private parseClass(documentation: string | undefined): Declaration {
        const location = this.location();
        this.expect("class");
        const isAnonymous =
            this.is("{") || this.is("extends") || this.is("implements");
        const name =
            this._namespace +
            (isAnonymous ? "Default" : this.expectIdentifier());
        const typeParameters = this.parseTypeParameters();
        const baseTypes: TypeNode[] = [];
        if (this.eat("extends")) {
            const baseLocation = this.location();
            const start = this._index;
            if (this.isIdentifier()) this.parseQualifiedName();
            if (this._index === start || this.is("(")) {
                while (!this.is("{") && !this.is("implements")) {
                    if (this.is("(")) this.skipBrackets();
                    else if (this.current.kind === "end") this.fail("'{'");
                    else this._index += 1;
                }

                baseTypes.push({
                    kind: "unsupported",
                    feature: "computed base classes",
                    location: baseLocation,
                });
            } else {
                this._index = start;
                baseTypes.push(this.parsePostfixType());
            }
        }

        if (this.eat("implements")) {
            do {
                this.parsePostfixType();
            } while (this.eat(","));
        }

        return {
            kind: "interface",
            baseTypes,
            body: this.parseMembers(true),
            documentation,
            location,
            name,
            typeParameters,
        };
    }

    private isNamespace(): boolean {
        if (this.is("global")) return this.is("{", 1);
        if (!this.is("namespace") && !this.is("module")) return false;
        const { kind, onNewLine } = this.peek(1);
        return (kind === "identifier" || kind === "string") && !onNewLine;
    }

    private parseNamespace(): void {
        const outerNamespace = this._namespace;
        if (this.next().text !== "global") {
            if (this.current.kind === "string") {
                this._index += 1;
                // `declare module "name";`
                if (!this.is("{")) return this.expectStatementEnd();
            } else {
                this._namespace += `${this.parseQualifiedName()}.`;
            }
        }

        this.expect("{");
        this.parseStatements(() => this.is("}"));
        this.expect("}");
        this._namespace = outerNamespace;
    }

    // Imports and exports

    private expectSpecifier(): string {
        if (this.current.kind !== "string") this.fail("a module name");
        const { text } = this.next();
        // Import attributes
        if (this.is("with") && this.is("{", 1)) {
            this._index += 1;
            this.skipBrackets();
        }

        this.eat(";");
        return text;
    }

    /** `[name, alias]` for each of the names in `{ name as alias }`. */
    private parseImportedNames(): Array<[string, string]> {
        const names: Array<[string, string]> = [];
        this.expect("{");
        while (!this.is("}")) {
            const isTypeModifier =
                this.is("type") &&
                !this.is(",", 1) &&
                !this.is("}", 1) &&
                !(this.is("as", 1) && !this.is("as", 2));
            if (isTypeModifier) this._index += 1;
            const name = this.next().text;
            const alias = this.eat("as") ? this.next().text : name;
            names.push([name, alias]);
            if (!this.eat(",")) break;
        }

        this.expect("}");
        return names;
    }

    private parseImport(): void {
        this.expect("import");
        if (this.is("(") || this.is(".")) {
            this.skipStatement();
            return;
        }

        if (this.current.kind === "string") {
            this.expectSpecifier();
            return;
        }

        if (this.is("type") && !this.is("from", 1) && !this.is(",", 1)) {
            this._index += 1;
        }

        const names: Array<[string, string]> = [];
        if (this.isIdentifier()) {
            const local = this.next().text;
            if (this.eat("=")) {
                this.parseImportEquals(local);
                return;
            }

            names.push(["default", local]);
            this.eat(",");
        }

        if (this.eat("*")) {
            this.expect("as");
            names.push(["*", this.expectIdentifier()]);
        } else if (this.is("{")) {
            names.push(...this.parseImportedNames());
        }

        this.expect("from");
        const specifier = this.expectSpecifier();
        for (const [name, local] of names) {
            this._module.imports.set(local, { name, specifier });
        }
    }

    private parseImportEquals(local: string): void {
        if (this.is("require") && this.is("(", 1)) {
            this._index += 2;
            const specifier = this.current.text;
            this._index += 1;
            this.expect(")");
            this._module.imports.set(local, { name: "*", specifier });
        } else {
            // `import Name = Namespace.Name;`
            const location = this.location();
            this.addDeclaration({
                kind: "alias",
                documentation: undefined,
                location,
                name: this._namespace + local,
                type: {
                    kind: "reference",
                    location,
                    name: this.parseQualifiedName(),
                    scope: this.scope,
                    typeArguments: [],
                },
                typeParameters: [],
            });
        }

        this.eat(";");
    }

    /** Parse what comes after `export` if it isn't a declaration. */
    private parseExportClause(): boolean {
        if (this.is("type") && (this.is("{", 1) || this.is("*", 1))) {
            this._index += 1;
        }

        if (this.eat("*")) {
            const alias = this.eat("as") ? this.next().text : undefined;
            this.expect("from");
            const specifier = this.expectSpecifier();
            if (alias === undefined) {
                this._module.starExports.push(specifier);
            } else {
                this._module.reexports.set(alias, { name: "*", specifier });
            }

            return true;
        }

        if (this.is("{")) {
            const names = this.parseImportedNames();
            const specifier = this.eat("from")
                ? this.expectSpecifier()
                : undefined;
            this.eat(";");
            for (const [name, alias] of names) {
                if (specifier !== undefined) {
                    this._module.reexports.set(alias, { name, specifier });
                } else if (alias === "default") {
                    this._module.defaultExport = this._namespace + name;
                } else {
                    this._module.exportAliases.set(
                        this._namespace + alias,
                        name,
                    );
                }
            }

            return true;
        }

        if (this.eat("=")) {
            // `export = Name;`
            if (this.isIdentifier()) {
                this._module.defaultExport =
                    this._namespace + this.current.text;
            }

            this.skipStatement();
            return true;
        }

        if (this.is("as") && this.is("namespace", 1)) {
            this.skipStatement();
            return true;
        }

        return false;
    }

    // Variables and expressions

    private parseVariables(): void {
        const isConst = this.next().text === "const";
        do {
            if (!this.isIdentifier()) {
                // We don't need the names in destructuring patterns.
                this.skipStatement();
                return;
            }

            const location = this.location();
            const name = this._namespace + this.next().text;
            this.eat("!");
            const annotation = this.eat(":") ? this.parseType() : undefined;
            const initializer = this.eat("=")
                ? this.parseInitializer(isConst)
                : undefined;
            this._module.variables.set(
                name,
                annotation ??
                    initializer ?? {
                        kind: "unsupported",
                        feature: "variables without a type",
                        location,
                    },
            );
        } while (this.eat(","));

        this.eat(";");
    }

    /** The type of the expression that initializes a variable or property. */
    private parseInitializer(isReadonly: boolean): TypeNode {
        const { isExact, type } = this.parseExpression();
        if (isExact || (isReadonly && type.kind === "literal")) return type;
        return widenLiterals(type);
    }

    /**
     * Infer the type of an expression.
     *
     * This handles the kinds of constant data that people use `typeof` with.
     * `isExact` is set if the literals in the type must not be widened.
     */
    private parseExpression(): { isExact: boolean; type: TypeNode } {
        const start = this._index;
        const location = this.location();
        let type = this.parseSimpleExpression();
        let isExact = false;
        while (type !== undefined && (this.is("as") || this.is("satisfies"))) {
            const isAssertion = this.next().text === "as";
            if (isAssertion && this.eat("const")) {
                isExact = true;
            } else {
                const annotation = this.parseType();
                if (isAssertion) {
                    type = annotation;
                    isExact = true;
                }
            }
        }

        const isComplete =
            this.is(",") ||
            this.is(";") ||
            this.isCloseBracket() ||
            this.current.kind === "end" ||
            this.startsNewLineOfCode();
        if (type !== undefined && isComplete) return { isExact, type };

        this._index = start;
        this.skipExpression(true);
        return {
            isExact: true,
            type: {
                kind: "unsupported",
                feature: "inferring the type of this expression",
                location,
            },
        };
    }

    private parseSimpleExpression(): TypeNode | undefined {
        const { kind, text } = this.current;
        if (kind === "string" || kind === "number" || this.is("-")) {
            return this.parseLiteral();
        }

        if (kind === "template") {
            this._index += 1;
            return text.includes("${")
                ? keyword("string")
                : { kind: "literal", value: unescapeString(text.slice(1, -1)) };
        }

        if (this.is("[")) return this.parseArrayExpression();
        if (this.is("{")) return this.parseObjectExpression();
        if (this.is("new") && this.isIdentifier(1)) {
            this._index += 1;
            const type = this.parsePrimaryType();
            if (this.is("(")) this.skipBrackets();
            return type;
        }

        switch (kind === "identifier" ? text : undefined) {
            case "true":
            case "false":
                this._index += 1;
                return { kind: "literal", value: text === "true" };
            case "null":
            case "undefined":
                this._index += 1;
                return keyword(text as KeywordName);
            default:
                return undefined;
        }
    }

    private parseArrayExpression(): TypeNode | undefined {
        const elements: TupleElement[] = [];
        this.expect("[");
        while (!this.is("]")) {
            if (this.is("...") || this.is(",")) return undefined;
            const { type } = this.parseExpression();
            elements.push({ optional: false, rest: false, type });
            if (!this.eat(",")) break;
        }

        this.expect("]");
        return { kind: "tuple", elements };
    }

    private parseObjectExpression(): TypeNode | undefined {
        const properties: Property[] = [];
        this.expect("{");
        while (!this.is("}")) {
            const { documentation } = this.current;
            const name = this.parsePropertyName();
            if (name === undefined || !this.eat(":")) return undefined;
            const { type } = this.parseExpression();
            properties.push({ documentation, name, optional: false, type });
            if (!this.eat(",")) break;
        }

        this.expect("}");
        return { kind: "object", properties };
    }

    // Enums

    private parseEnumMembers(enumName: string): EnumMember[] {
        const members: EnumMember[] = [];
        let nextValue: number | undefined = 0;
        this.expect("{");
        while (!this.is("}")) {
            const name = this.parsePropertyName();
            if (name === undefined) this.fail("an enum member");
            let value: ConstantValue | undefined = nextValue;
            if (this.eat("=")) {
                value = this.parseConstant(enumName, members);
                if (!this.is(",") && !this.is("}")) {
                    this.skipExpression(true);
                    value = undefined;
                }
            }

            members.push({ name, value });
            nextValue = typeof value === "number" ? value + 1 : undefined;
            if (!this.eat(",")) break;
        }

        this.expect("}");
        return members;
    }

    private parseConstant(
        enumName: string,
        members: EnumMember[],
        minimumPrecedence = 1,
    ): ConstantValue | undefined {
        let left = this.parseConstantOperand(enumName, members);
        while (left !== undefined) {
            let operator = this.current.text;
            if (operator === "<" || operator === ">") operator += operator;
            const isDoubled = operator.length === 2;
            if (isDoubled && this.peek(1).text !== operator[0]) break;
            const precedence =
                this.current.kind === "punctuation"
                    ? binaryPrecedences[operator]
                    : undefined;
            if (precedence === undefined || precedence < minimumPrecedence) {
                break;
            }

            this._index += operator.length;
            const right = this.parseConstant(enumName, members, precedence + 1);
            left =
                right === undefined
                    ? undefined
                    : applyBinaryOperator(operator, left, right);
        }

        return left;
    }

    private parseConstantOperand(
        enumName: string,
        members: EnumMember[],
    ): ConstantValue | undefined {
        const { kind, text } = this.current;
        if (this.is("-") || this.is("+") || this.is("~")) {
            this._index += 1;
            const operand = this.parseConstantOperand(enumName, members);
            if (typeof operand !== "number") return undefined;
            if (text === "-") return -operand;
            return text === "~" ? ~operand : operand;
        }

        if (this.eat("(")) {
            const value = this.parseConstant(enumName, members);
            return this.eat(")") ? value : undefined;
        }

        if (kind === "string") return this.next().text;
        if (kind === "number") return this.parseNumber();
        if (kind === "template" && !text.includes("${")) {
            return unescapeString(this.next().text.slice(1, -1));
        }

        if (kind !== "identifier") return undefined;

        // A reference to another member of an enum
        const path = this.parseQualifiedName().split(".");
        const memberName = path.pop();
        const find = (candidates: EnumMember[]) =>
            candidates.find((m) => m.name === memberName)?.value;
        const otherName = path.join(".");
        if (path.length === 0 || this._namespace + otherName === enumName) {
            return find(members);
        }

        const other = this._module.declarations.get(
            this._namespace + otherName,
        );
        return other?.kind === "enum" ? find(other.members) : undefined;
    }

    private parseNumber(): number {
        return Number(this.next().text.replace(/_|n$/g, ""));
    }

    // Types

    private parseTypeParameters(): TypeParameter[] {
        const parameters: TypeParameter[] = [];
        if (!this.eat("<")) return parameters;
        while (!this.is(">")) {
            while (
                (this.is("const") || this.is("in") || this.is("out")) &&
                this.isIdentifier(1)
            ) {
                this._index += 1;
            }

            const parameter: TypeParameter = { name: this.expectIdentifier() };
            parameters.push(parameter);
            this._typeParameters = [...this._typeParameters, parameter];
            if (this.eat("extends")) this.parseType();
            if (this.eat("=")) parameter.defaultType = this.parseType();
            if (!this.eat(",")) break;
        }

        this.expect(">");
        return parameters;
    }

    private parseTypeArguments(): TypeNode[] {
        const typeArguments: TypeNode[] = [];
        if (!this.eat("<")) return typeArguments;
        while (!this.is(">")) {
            typeArguments.push(this.parseType());
            if (!this.eat(",")) break;
        }

        this.expect(">");
        return typeArguments;
    }

    private isFunctionType(): boolean {
        if (this.is("<") || this.is("new")) return true;
        if (this.is("abstract")) return this.is("new", 1);
        if (!this.is("(")) return false;
        const start = this._index;
        this.skipBrackets();
        const isFunction = this.is("=>");
        this._index = start;
        return isFunction;
    }

    /** JSON can't represent functions, so we don't keep their signatures. */
    private skipSignature(returnTypeMarker: "=>" | ":"): void {
        const outerTypeParameters = this._typeParameters;
        this.parseTypeParameters();
        this.skipBrackets();
        if (this.eat(returnTypeMarker)) {
            const isAssertion =
                this.is("asserts") &&
                this.isIdentifier(1) &&
                !this.peek(1).onNewLine;
            if (isAssertion) this._index += 1;
            this.parseType();
            if (!this.current.onNewLine && this.eat("is")) this.parseType();
        }

        this._typeParameters = outerTypeParameters;
    }

    private parseType(): TypeNode {
        if (this.isFunctionType()) {
            this.eat("abstract");
            this.eat("new");
            this.skipSignature("=>");
            return { kind: "function" };
        }

        const location = this.location();
        const type = this.parseUnionType();
        if (!this._allowConditional || !this.eat("extends")) return type;

        this._allowConditional = false;
        this.parseType();
        this._allowConditional = true;
        this.expect("?");
        this.parseType();
        this.expect(":");
        this.parseType();
        return { kind: "unsupported", feature: "conditional types", location };
    }

    private parseUnionType(): TypeNode {
        this.eat("|");
        const members = [this.parseIntersectionType()];
        while (this.eat("|")) members.push(this.parseIntersectionType());
        return members.length === 1 ? members[0] : { kind: "union", members };
    }

    private parseIntersectionType(): TypeNode {
        this.eat("&");
        const members = [this.parseOperatorType()];
        while (this.eat("&")) members.push(this.parseOperatorType());
        return members.length === 1
            ? members[0]
            : { kind: "intersection", members };
    }

    /** Whether a type comes next, so that the current word is an operator. */
    private isTypeOperator(word: string): boolean {
        if (!this.is(word)) return false;
        const { kind } = this.peek(1);
        if (kind === "end") return false;
        return (
            kind !== "punctuation" ||
            this.is("(", 1) ||
            this.is("[", 1) ||
            this.is("{", 1)
        );
    }

    private parseOperatorType(): TypeNode {
        if (this.isFunctionType()) return this.parseType();

        if (this.isTypeOperator("keyof")) {
            this._index += 1;
            return { kind: "keyof", target: this.parseOperatorType() };
        }

        if (this.isTypeOperator("readonly") || this.isTypeOperator("unique")) {
            this._index += 1;
            return this.parseOperatorType();
        }

        if (this.isTypeOperator("infer")) {
            const location = this.location();
            this._index += 2;
            return { kind: "unsupported", feature: "'infer'", location };
        }

        return this.parsePostfixType();
    }

    private parsePostfixType(): TypeNode {
        let type = this.parsePrimaryType();
        while (this.is("[") && !this.current.onNewLine) {
            const location = this.location();
            this._index += 1;
            if (this.eat("]")) {
                type = { kind: "array", elementType: type };
            } else {
                const index = this.parseType();
                this.expect("]");
                type = { kind: "indexedAccess", index, location, target: type };
            }
        }

        return type;
    }

    private parseLiteral(): TypeNode {
        const isNegative = this.eat("-");
        const { kind } = this.current;
        let value: LiteralValue;
        if (kind === "number") {
            value = this.parseNumber();
            if (isNegative) value = -value;
        } else if (kind === "string" && !isNegative) {
            value = this.next().text;
        } else {
            return this.fail("a number");
        }

        return { kind: "literal", value };
    }

    private parsePrimaryType(): TypeNode {
        const token = this.current;
        const { kind, text } = token;
        if (kind === "string" || kind === "number" || this.is("-")) {
            return this.parseLiteral();
        }

        if (kind === "template") return this.parseTemplateType();
        if (this.is("[")) return this.parseTupleType();
        if (this.is("{")) {
            return this.isMappedType()
                ? this.parseMappedType()
                : this.parseMembers(false);
        }

        if (this.eat("(")) {
            const allowConditional = this._allowConditional;
            this._allowConditional = true;
            const type = this.parseType();
            this._allowConditional = allowConditional;
            this.expect(")");
            return type;
        }

        if (kind !== "identifier") return this.fail("a type");

        const location = this.location();
        this._index += 1;
        if (!this.is(".")) {
            if (text === "true" || text === "false") {
                return { kind: "literal", value: text === "true" };
            }

            if (keywordNames.has(text)) return keyword(text as KeywordName);
            if (text === "this") {
                return {
                    kind: "unsupported",
                    feature: "'this' types",
                    location,
                };
            }

            const parameter = this.findTypeParameter(text);
            if (parameter !== undefined)
                return { kind: "parameter", parameter };
        }

        if (text === "import" && this.is("(")) {
            this.skipBrackets();
            if (this.eat(".")) this.parseQualifiedName();
            this.parseTypeArguments();
            return {
                kind: "unsupported",
                feature: "'import()' types",
                location,
            };
        }

        if (text === "typeof") {
            if (this.is("import")) {
                this.parsePrimaryType();
                return {
                    kind: "unsupported",
                    feature: "'import()' types",
                    location,
                };
            }

            const target = this.parseQualifiedName();
            return {
                kind: "typeof",
                location,
                name: target,
                scope: this.scope,
            };
        }

        this._index -= 1;
        return {
            kind: "reference",
            location,
            name: this.parseQualifiedName(),
            scope: this.scope,
            typeArguments: this.current.onNewLine
                ? []
                : this.parseTypeArguments(),
        };
    }

    private findTypeParameter(name: string): TypeParameter | undefined {
        for (let i = this._typeParameters.length - 1; i >= 0; i--) {
            if (this._typeParameters[i].name === name) {
                return this._typeParameters[i];
            }
        }

        return undefined;
    }

    private parseTemplateType(): TypeNode {
        const { end, position } = this.next();
        const { source } = this._module;
        const texts: string[] = [];
        const types: TypeNode[] = [];
        let textStart = position + 1;
        let i = textStart;
        while (i < end - 1) {
            if (source.startsWith("${", i)) {
                texts.push(unescapeString(source.slice(textStart, i)));
                const substitutionEnd = findSubstitutionEnd(source, i + 2);
                types.push(this.parseSubstitution(i + 2, substitutionEnd));
                i = substitutionEnd + 1;
                textStart = i;
            } else {
                i += source[i] === "\\" ? 2 : 1;
            }
        }

        texts.push(unescapeString(source.slice(textStart, end - 1)));
        return types.length === 0
            ? { kind: "literal", value: texts[0] }
            : { kind: "template", texts, types };
    }

    private parseSubstitution(start: number, end: number): TypeNode {
        const outerTokens = this._tokens;
        const outerIndex = this._index;
        this._tokens = this.scan(start, end);
        this._index = 0;
        const type = this.parseType();
        if (this.current.kind !== "end") this.fail("'}'");
        this._tokens = outerTokens;
        this._index = outerIndex;
        return type;
    }

    private parseTupleType(): TypeNode {
        const elements: TupleElement[] = [];
        this.expect("[");
        while (!this.is("]")) {
            const rest = this.eat("...");
            let optional = false;
            const isLabeled =
                this.isIdentifier() &&
                (this.is(":", 1) || (this.is("?", 1) && this.is(":", 2)));
            if (isLabeled) {
                this._index += 1;
                optional = this.eat("?");
                this.expect(":");
            }

            const type = this.parseType();
            if (this.eat("?")) optional = true;
            elements.push({ optional, rest, type });
            if (!this.eat(",")) break;
        }

        this.expect("]");
        return { kind: "tuple", elements };
    }

    private isMappedType(): boolean {
        let offset = 1;
        if (this.is("+", offset) || this.is("-", offset)) offset += 1;
        if (this.is("readonly", offset)) offset += 1;
        return (
            this.is("[", offset) &&
            this.isIdentifier(offset + 1) &&
            this.is("in", offset + 2)
        );
    }

    private parseMappedType(): MappedNode {
        const outerTypeParameters = this._typeParameters;
        this.expect("{");
        if (!this.eat("+")) this.eat("-");
        this.eat("readonly");
        this.expect("[");
        const parameter: TypeParameter = { name: this.expectIdentifier() };
        this.expect("in");
        const constraint = this.parseType();
        this._typeParameters = [...this._typeParameters, parameter];
        const nameType = this.eat("as") ? this.parseType() : undefined;
        this.expect("]");

        let optional: MappedNode["optional"] = "keep";
        if (this.eat("-")) {
            this.expect("?");
            optional = "remove";
        } else if (this.eat("+")) {
            this.expect("?");
            optional = "add";
        } else if (this.eat("?")) {
            optional = "add";
        }

        const valueType = this.eat(":") ? this.parseType() : keyword("any");
        if (!this.eat(";")) this.eat(",");
        this.expect("}");
        this._typeParameters = outerTypeParameters;
        return {
            kind: "mapped",
            constraint,
            nameType,
            optional,
            parameter,
            valueType,
        };
    }

    // Members of interfaces, classes, and object types

    /** The result is `undefined` if the name is computed. */
    private parsePropertyName(): string | undefined {
        const { kind } = this.current;
        if (this.is("[")) {
            const isConstant =
                this.is("]", 2) &&
                (this.peek(1).kind === "string" ||
                    this.peek(1).kind === "number");
            if (!isConstant) {
                this.skipBrackets();
                return undefined;
            }

            this._index += 1;
            const name = this.parsePropertyName();
            this.expect("]");
            return name;
        }

        if (kind === "number") return String(this.parseNumber());
        if (kind === "string" || kind === "identifier") return this.next().text;
        return this.fail("a property name");
    }

    /** Whether the current word modifies the member instead of naming it. */
    private isMemberModifier(isClass: boolean): boolean {
        if (!this.isIdentifier()) return false;
        if (!memberModifiers.has(this.current.text)) return false;
        const next = this.peek(1);
        if (isClass && next.onNewLine) return false;
        return (
            next.kind === "identifier" ||
            next.kind === "string" ||
            next.kind === "number" ||
            this.is("[", 1) ||
            (this.is("static") && this.is("{", 1))
        );
    }

    private parseMembers(isClass: boolean): ObjectNode {
        const body: ObjectNode = { kind: "object", properties: [] };
        this.expect("{");
        while (!this.is("}")) {
            if (this.eat(";") || this.eat(",")) continue;
            this.parseMember(body, isClass);
        }

        this.expect("}");
        return body;
    }

    private parseMember(body: ObjectNode, isClass: boolean): void {
        const { documentation } = this.current;
        this.skipDecorators();
        const modifiers = new Set<string>();
        while (this.isMemberModifier(isClass)) {
            modifiers.add(this.next().text);
            this.skipDecorators();
        }

        // Static initialization block
        if (isClass && this.is("{")) return this.skipBrackets();

        const isIgnored =
            modifiers.has("static") ||
            modifiers.has("set") ||
            (isClass && this.current.text.startsWith("#"));

        // Call and construct signatures
        const isSignature =
            this.is("(") || this.is("<") || (this.is("new") && this.is("(", 1));
        if (isSignature) {
            this.eat("new");
            this.skipSignature(":");
            this.expectMemberEnd();
            return;
        }

        if (this.is("[") && this.isIdentifier(1) && this.is(":", 2)) {
            this._index += 3;
            this.parseType();
            this.expect("]");
            this.expect(":");
            const indexType = this.parseType();
            if (!isIgnored) body.indexType = indexType;
            this.expectMemberEnd();
            return;
        }

        const isConstructor = isClass && this.is("constructor");
        const nameLocation = this.location();
        const name = this.parsePropertyName();
        const optional = this.eat("?");
        this.eat("!");

        let type: TypeNode;
        let defaultValue: LiteralValue | null | undefined;
        if (this.is("(") || this.is("<")) {
            if (isConstructor && this.is("(")) {
                this.parseParameterProperties(body);
            } else if (modifiers.has("get")) {
                this.skipBrackets();
            } else {
                this.skipSignature(":");
            }

            type =
                modifiers.has("get") && this.eat(":")
                    ? this.parseType()
                    : { kind: "function" };
            if (isClass && this.is("{")) {
                this.skipBrackets();
            } else {
                this.expectMemberEnd();
            }
        } else {
            const annotation = this.eat(":") ? this.parseType() : undefined;
            let initializer: TypeNode | undefined;
            if (isClass && this.eat("=")) {
                const expression = this.parseExpression();
                initializer = expression.type;
                if (initializer.kind === "literal") {
                    defaultValue = initializer.value;
                } else if (
                    initializer.kind === "keyword" &&
                    initializer.name === "null"
                ) {
                    defaultValue = null;
                }

                const isLiteral =
                    expression.isExact ||
                    (modifiers.has("readonly") &&
                        initializer.kind === "literal");
                if (!isLiteral) initializer = widenLiterals(initializer);
            }

            type =
                annotation ??
                initializer ??
                (isClass
                    ? {
                          kind: "unsupported",
                          feature: "properties without a type",
                          location: nameLocation,
                      }
                    : keyword("any"));
            this.expectMemberEnd();
        }

        if (isIgnored || name === undefined || type.kind === "function") return;
        const existing = body.properties.find((p) => p.name === name);
        if (existing !== undefined && modifiers.has("get")) return;
        body.properties.push({
            defaultValue,
            documentation: documentation ?? this.trailingComment,
            name,
            optional,
            type,
        });
    }

    private expectMemberEnd(): void {
        const isAtEnd =
            this.eat(";") ||
            this.eat(",") ||
            this.is("}") ||
            this.current.onNewLine;
        if (!isAtEnd) this.fail("';'");
    }

    /** `constructor(public name: string)` declares a property. */
    private parseParameterProperties(body: ObjectNode): void {
        this.expect("(");
        while (!this.is(")")) {
            const { documentation } = this.current;
            this.skipDecorators();
            let isProperty = false;
            while (this.isMemberModifier(false)) {
                this._index += 1;
                isProperty = true;
            }

            this.eat("...");
            const location = this.location();
            let name: string | undefined;
            if (this.isOpenBracket()) this.skipBrackets();
            else name = this.expectIdentifier();
            const optional = this.eat("?");
            const annotation = this.eat(":") ? this.parseType() : undefined;
            const initializer = this.eat("=")
                ? this.parseInitializer(false)
                : undefined;
            if (isProperty && name !== undefined) {
                const type = annotation ??
                    initializer ?? {
                        kind: "unsupported",
                        feature: "properties without a type",
                        location,
                    };
                body.properties.push({ documentation, name, optional, type });
            }

            if (!this.eat(",")) break;
        }

        this.expect(")");
    }
}

export function parseTypeScript(
    source: string,
    fileName: string | undefined,
): Module {
    return new Parser(source, fileName).parse();
}
