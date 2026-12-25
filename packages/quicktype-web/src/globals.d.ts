declare var ace: any;
declare var embedded: boolean;

/// Set in vite.config.ts
declare const __BUILD_INFO__: import("../build-info").BuildInfo;

declare module "hashcode" {
	interface Hasher {
		value(val: any): number;
	}

	export function hashCode(): Hasher;
}
