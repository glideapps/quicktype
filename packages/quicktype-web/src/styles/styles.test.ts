import * as fs from "node:fs";
import * as path from "node:path";

import { expect, it } from "vitest";

// The production build turns `light-dark()` into variables that only exist if
// the CSS sets `color-scheme`. theme.ts sets it from JavaScript, so the colors
// would work in development and be missing from the live site.
it("doesn't use light-dark() in CSS files", () => {
	const files = fs
		.readdirSync(import.meta.dirname)
		.filter((name) => name.endsWith(".css"));
	expect(files).toContain("Threads.css");
	for (const file of files) {
		const css = fs
			.readFileSync(path.join(import.meta.dirname, file), "utf8")
			.replace(/\/\*.*?\*\//gs, "");
		expect(css, file).not.toContain("light-dark(");
	}
});
