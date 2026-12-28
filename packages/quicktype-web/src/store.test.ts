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

describe("threads between the JSON and its types", () => {
	async function showThreads(saved: object | null, search = "") {
		vi.resetModules();
		vi.stubGlobal("document", { referrer: "" });
		vi.stubGlobal("localStorage", {
			getItem: () => JSON.stringify(saved),
			setItem: vi.fn(),
		});
		vi.stubGlobal("window", {
			innerWidth: 1440,
			location: { search, hash: "" },
		});
		const { configureStore } = await import("./store");
		return configureStore().getState().optionsPad.showThreads ?? false;
	}

	it("are off by default", async () => {
		expect(await showThreads(null)).toBe(false);
	});

	it("stay on for later visits", async () => {
		const optionsPad = { language: "swift", options: {}, showThreads: true };
		expect(await showThreads({ optionsPad })).toBe(true);
	});

	it("follow the URL", async () => {
		expect(await showThreads(null, "?trace=true")).toBe(true);
	});

	it("are turned on by links with the old name", async () => {
		expect(await showThreads(null, "?threads=true")).toBe(true);
	});
});
