import { describe, expect, it } from "vitest";

import { generateFiles } from "./generate";
import { highlightLines, highlightOutput } from "./highlightOutput";
import { type Source, SourceType } from "./quicktype";
import {
	canTrace,
	excerpt,
	makeThreadView,
	rowRuns,
	sampleOfNode,
	type Thread,
	threadRuns,
} from "./threads";

const band = `{
  "title": "Harbor",
  "founded": "2026-07-03",
  "members": [
    { "name": "Ines", "plays": "guitar" },
    {
      "name": "Bo",
      "plays": "drums",
      "nickname": "Thunder"
    }
  ],
  "show": {
    "venue": "Pier 9",
    "price": null
  }
}`;

function makeSource(...samples: string[]): Source {
	return {
		topLevelName: "Band",
		samples: samples.map((source, i) => ({ name: `Sample ${i}`, source })),
	} as Source;
}

async function trace(
	sources: Source[],
	sourceType = SourceType.JSON,
	lang = "typescript",
): Promise<{ threads: Thread[]; lines: string[] }> {
	const { result, error, threads } = await generateFiles({
		options: { lang, traceTypes: true },
		sourceType,
		sources,
	} as Parameters<typeof generateFiles>[0]);
	expect(error).toBeUndefined();
	const [file] = Object.values(result ?? {});
	return { threads: threads ?? [], lines: file.lines };
}

function find(threads: Thread[], name: string): Thread {
	const thread = threads.find((t) => t.name === name);
	if (thread === undefined) throw new Error(`No thread for ${name}`);
	return thread;
}

describe("threads", () => {
	it("lead from the JSON to the lines that declare its types", async () => {
		const { threads, lines } = await trace([makeSource(band)]);
		const member = find(threads, "Member");
		expect(member.regions.map((r) => [r.firstRow, r.lastRow])).toEqual([
			[4, 4],
			[5, 9],
		]);
		expect(lines[member.nameLine]).toContain("interface Member");
		expect(member.declaration.first).toBeLessThanOrEqual(member.nameLine);
		expect(find(threads, "Band").isWhole).toBe(true);
	});

	it("say why a property has its type", async () => {
		const { threads, lines } = await trace([makeSource(band)]);
		const reasons = new Map(
			threads.flatMap(({ members }) =>
				members.map((m) => [m.name, m] as const),
			),
		);
		expect(find(threads, "Member").reason).toBe("2 objects, one shape");
		expect(reasons.get("nickname")?.reasons).toEqual([
			"In 1 of 2, so it's optional",
		]);
		expect(reasons.get("founded")?.reasons).toEqual(["Looks like a date"]);
		expect(reasons.get("price")?.reasons).toEqual(["Always null here"]);
		expect(reasons.get("name")?.reasons).toEqual([]);
		expect(lines[reasons.get("nickname")?.line ?? 0]).toContain("nickname");
	});

	it("color all of the JSON when it is the only object", async () => {
		const { threads } = await trace([makeSource('{ "id": 1, "tag": "x" }')]);
		expect(threads.map(({ isWhole }) => isWhole)).toEqual([false]);
	});

	it("give neighbors different colors", async () => {
		const { threads } = await trace([makeSource(band)]);
		expect(find(threads, "Member").color).not.toBe(find(threads, "Show").color);
	});

	it("cover several samples of one type", async () => {
		const { threads } = await trace(
			[makeSource('{ "id": 1 }', '{ "id": 2, "tag": "x" }')],
			SourceType.Multiple,
		);
		const { regions, members } = find(threads, "Band");
		expect(regions.map(({ sample }) => sample)).toEqual([0, 1]);
		expect(members.find(({ name }) => name === "tag")?.reasons).toEqual([
			"In 1 of 2, so it's optional",
		]);
	});

	it("need JSON", () => {
		expect(canTrace(SourceType.JSON)).toBe(true);
		expect(canTrace(SourceType.Schema)).toBe(false);
	});

	it("are only made when asked for", async () => {
		const { threads } = await generateFiles({
			options: { lang: "typescript" },
			sourceType: SourceType.JSON,
			sources: [makeSource(band)],
			receipt: 0,
		});
		expect(threads).toBeUndefined();
	});

	it("give the rows of an object inside another to the inner one", async () => {
		const { threads } = await trace([makeSource(band)]);
		const whole = threads.findIndex(({ isWhole }) => isWhole);
		const rows = rowRuns(threads).map((run) => [
			threads[run.thread].name,
			run.firstRow,
			run.lastRow,
		]);
		expect(rows).toEqual([
			["Band", 0, 3],
			["Member", 4, 9],
			["Band", 10, 10],
			["Show", 11, 14],
			["Band", 15, 15],
		]);
		expect(threadRuns(threads, whole, 0, 0)).toEqual([
			{ thread: whole, firstRow: 0, lastRow: 15 },
		]);
	});

	it("show one at a time when there are many", async () => {
		const few = [makeSource(band)];
		const many = [
			makeSource(
				JSON.stringify(
					Object.fromEntries(
						Array.from("abcdefghi", (c) => [`${c}box`, { [`${c}size`]: 1 }]),
					),
				),
			),
		];
		const fewThreads = (await trace(few)).threads;
		const manyThreads = (await trace(many)).threads;
		expect(makeThreadView(fewThreads, few, undefined)).toMatchObject({
			oneAtATime: false,
			focus: undefined,
		});
		const view = makeThreadView(manyThreads, many, undefined);
		expect(view.oneAtATime).toBe(true);
		expect(manyThreads[view.focus ?? -1].isWhole).toBe(false);
		const picked = makeThreadView(manyThreads, many, "Cbox");
		expect(manyThreads[picked.focus ?? -1].name).toBe("Cbox");
	});

	it("show excerpts without their indentation", async () => {
		const source = makeSource(band);
		const { threads } = await trace([source]);
		const [, second] = find(threads, "Member").regions;
		// The object starts after the indentation of its row
		expect(excerpt(source, second, 4)).toEqual({
			text: '{\n  "name": "Bo",\n  "plays": "drums",\n  "nickname": "Thunder"\n}',
			moreLines: 0,
		});
		expect(excerpt(source, second, 2)).toEqual({
			text: '{\n  "name": "Bo",',
			moreLines: 3,
		});
	});

	it("know the sample that a node of the tree shows", () => {
		const sources = [makeSource("1", "2"), makeSource("3")];
		expect([0, 1, 2, 3, 4].map((id) => sampleOfNode(sources, id))).toEqual([
			{ source: 0, sample: 0 },
			{ source: 0, sample: 0 },
			{ source: 0, sample: 1 },
			{ source: 1, sample: 0 },
			{ source: 1, sample: 0 },
		]);
	});
});

describe("highlightLines", () => {
	it("closes the elements on each line", () => {
		const code = '/* one\n   two */\nconst a = "x < y";\n';
		const lines = highlightLines(code, "typescript");
		const text = (html: string) => html.replace(/<[^>]*>/g, "");
		expect(lines).toHaveLength(4);
		expect(lines.map(text).join("\n")).toBe(
			text(highlightOutput(code, "typescript")),
		);
		for (const line of lines) {
			expect(line.match(/<span /g)?.length ?? 0).toBe(
				line.match(/<\/span>/g)?.length ?? 0,
			);
		}
	});
});
