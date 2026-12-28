import type { Name } from "./Naming.js";
import type { Type } from "./Type/Type.js";

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AnnotationData {}

export class IssueAnnotationData extends AnnotationData {
    public constructor(public readonly message: string) {
        super();
    }
}

/** Marks where the code for a type starts or ends. */
export class TypeBoundaryAnnotationData extends AnnotationData {
    public constructor(
        public readonly type: Type,
        /** The same object for the start and the end. */
        public readonly block: object,
        public readonly isStart: boolean,
    ) {
        super();
    }
}

/** Marks where a name is written. */
export class NameAnnotationData extends AnnotationData {
    public constructor(public readonly named: Name) {
        super();
    }
}

export const anyTypeIssueAnnotation = new IssueAnnotationData(
    "quicktype cannot infer this type because there is no data about it in the input.",
);
export const nullTypeIssueAnnotation = new IssueAnnotationData(
    "The only value for this in the input is null, which means you probably need a more complete input sample.",
);
