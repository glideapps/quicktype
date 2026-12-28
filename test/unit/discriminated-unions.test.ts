import {
    InputData,
    JSONSchemaInput,
    type LanguageName,
    quicktype,
    schemaForTypeScript,
} from "quicktype-core";
import { describe, expect, test } from "vitest";

async function generate(lang: LanguageName, source: string): Promise<string> {
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource(schemaForTypeScript([{ source }]));
    const inputData = new InputData();
    inputData.addInput(schemaInput);
    const { lines } = await quicktype({
        inputData,
        lang,
        rendererOptions: lang === "typescript" ? { "just-types": true } : {},
    });
    return lines.join("\n");
}

const inlineMembers = `
    export type Payment =
        | { method: "card"; lastFour: string }
        | { method: "cash" };
    export interface Order { payment: Payment; refund: Payment | null }
`;

// The fixture tests check that the code works. These check that the types say
// which properties go together, and that there are no superfluous ones.
describe("discriminated unions", () => {
    test("Blood has an enum with fields", async () => {
        const output = await generate("blood", inlineMembers);
        expect(output).toContain(`@derive(std.Json)
@std.Json(tag: "method")
pub enum Payment {
    @std.Json(rename: "card")
    Card {
        @std.Json(rename: "lastFour")
        last_four: str,
    },
    @std.Json(rename: "cash")
    Cash,
}`);
        expect(output).toContain("pub refund: Option<Payment>,");
        expect(output.match(/pub (?:enum|struct)/g)).toHaveLength(2);
    });

    test("Rust has an enum with fields", async () => {
        const output = await generate("rust", inlineMembers);
        expect(output).toContain(`#[serde(tag = "method")]
pub enum Payment {
    #[serde(rename = "card")]
    #[serde(rename_all = "camelCase")]
    Card {
        last_four: String,
    },

    #[serde(rename = "cash")]
    Cash,
}`);
        expect(output).toContain("pub refund: Option<Payment>,");
        expect(output.match(/pub (?:enum|struct)/g)).toHaveLength(2);
    });

    test("F# has a union of records without the discriminator", async () => {
        const output = await generate("fsharp", inlineMembers);
        expect(output).toContain(`type Payment =
    | Card of CardPayment
    | Cash
`);
        expect(output).toContain("Refund: Payment option");
        expect(output).not.toContain("Method:");
        expect(output).not.toContain("CashPayment");
    });

    test("Gleam has a type with several constructors", async () => {
        const output = await generate("gleam", inlineMembers);
        expect(output).toContain(`pub type Payment {
  PaymentCard(last_four: String)
  PaymentCash
}`);
        expect(output).toContain(
            "Order(payment: Payment, refund: option.Option(Payment))",
        );
        expect(output.match(/pub type/g)).toHaveLength(2);
    });

    test("Lua has an alias for a union of classes", async () => {
        const output = await generate("lua", inlineMembers);
        expect(output).toContain(`---@alias Payment
---| CardPayment
---| CashPayment`);
        expect(output).toContain("---@field refund Payment?");
    });

    test("OCaml has a variant with inline records", async () => {
        const output = await generate("ocaml", inlineMembers);
        expect(output).toContain(`type payment =
  | Card of {
      last_four : string;
    }
  | Cash`);
        expect(output).toContain("refund : payment option;");
        expect(output.match(/^type /gm)).toHaveLength(2);
    });

    test("Sorbet has an alias for a union of structs", async () => {
        const output = await generate("sorbet", inlineMembers);
        expect(output).toContain(
            "Payment = T.type_alias { T.any(CardPayment, CashPayment) }",
        );
        expect(output).toContain("const :refund, T.nilable(Payment)");
    });

    test("Julia has a constant for a union of structs", async () => {
        const output = await generate("julia", inlineMembers);
        expect(output).toContain(
            "const Payment = Union{CardPayment, CashPayment}",
        );
        expect(output).toContain("refund::Union{Nothing, Payment}");
    });

    test("Zig has a tagged union of structs", async () => {
        const output = await generate("zig", inlineMembers);
        expect(output).toContain(`pub const Payment = union(enum) {
    card: CardPayment,
    cash: CashPayment,
`);
        expect(output).toContain("refund: ?Payment,");
    });

    test("TypeScript has a union of interfaces", async () => {
        const output = await generate("typescript", inlineMembers);
        expect(output).toContain(
            "export type Payment = CardPayment | CashPayment;",
        );
        expect(output).toMatch(/interface CashPayment \{\s+method: "cash";/);
        expect(output).not.toContain("type Method");
    });

    test("members that are used by themselves keep all properties", async () => {
        const output = await generate(
            "rust",
            `
                export interface Circle { kind: "circle"; radius: number }
                export interface Square { kind: "square"; side: number }
                export type Shape = Circle | Square;
            `,
        );
        expect(output).toContain("Circle(Circle),");
        expect(output).toMatch(/pub struct Circle \{\s+pub kind: CircleKind,/);
    });

    test("languages without support merge the members", async () => {
        const output = await generate("objective-c", inlineMembers);
        expect(output).toMatch(/@interface QTPayment/);
        expect(output).toMatch(/NSString \*lastFour;/);
    });
});
