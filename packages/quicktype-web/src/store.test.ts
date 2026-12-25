import { beforeEach, describe, expect, it, vi } from "vitest";

describe("options panel visibility", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.stubGlobal("document", { referrer: "" });
		vi.stubGlobal("localStorage", {
			getItem: () => JSON.stringify({ layout: { displayOptions: false } }),
			setItem: vi.fn(),
		});
	});

	async function displayOptionsAt(innerWidth: number) {
		vi.stubGlobal("window", {
			innerWidth,
			location: { search: "", hash: "" },
		});
		const { configureStore } = await import("./store");
		return configureStore().getState().layout.displayOptions;
	}

	it("starts visible in wide windows, even if hidden on an earlier visit", async () => {
		expect(await displayOptionsAt(1440)).toBe(true);
	});

	it("starts hidden where the panel doesn't fit", async () => {
		expect(await displayOptionsAt(1000)).toBe(false);
	});
});
