import { TypeAttributeKind } from "./TypeAttributes.js";

/**
 * What tells an object apart from the other members of its union: the name of
 * the property, and its value for the object.
 */
export interface Discriminator {
    property: string;
    value: string;
}

class DiscriminatorTypeAttributeKind extends TypeAttributeKind<Discriminator> {
    public constructor() {
        super("discriminator");
    }

    // Objects with different discriminators are different, even if they have
    // the same properties.
    public requiresUniqueIdentity(_: Discriminator): boolean {
        return true;
    }

    public combine(attrs: Discriminator[]): Discriminator | undefined {
        const [first, ...rest] = attrs;
        const areSame = rest.every(
            (d) => d.property === first.property && d.value === first.value,
        );
        return areSame ? first : undefined;
    }

    public makeInferred(_: Discriminator): undefined {
        return undefined;
    }

    public stringify({ property, value }: Discriminator): string {
        return `${property}: ${value}`;
    }
}

/**
 * This is only on objects whose discriminator is not among their properties,
 * because the union takes care of it. See `inlineDiscriminatedUnions`.
 */
export const discriminatorTypeAttributeKind: TypeAttributeKind<Discriminator> =
    new DiscriminatorTypeAttributeKind();
