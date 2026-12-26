import {
	ArrayType,
	EnumType,
	followTargetType,
	type LineRange,
	type LocatedJSON,
	locateJSONSamples,
	MapType,
	ObjectType,
	type Type,
	type TypeTrace,
	UnionType,
} from "quicktype-core";

import { type Source, SourceType } from "./quicktype";

/// A part of the input that became a type. Rows count from 0.
export interface Region {
	/// Indexes into the sources and their samples
	source: number;
	sample: number;
	firstRow: number;
	lastRow: number;
	/// Offsets into the text of the sample
	start: number;
	end: number;
}

export interface ThreadMember {
	/// The name in the JSON
	name: string;
	/// The output line that declares it
	line: number;
	/// Why quicktype gave it its type
	reasons: string[];
}

/// Leads from parts of the JSON to the type that they became.
export interface Thread {
	name: string;
	kind: "object" | "enum" | "union";
	/// Whether it is all of a sample, around other types. Its color would be
	/// everywhere, so it doesn't get one.
	isWhole: boolean;
	/// An index into the thread colors
	color: number;
	regions: Region[];
	/// Why it is one type
	reason?: string;
	members: ThreadMember[];
	/// The output lines that declare the type
	declaration: LineRange;
	/// All the type's output lines, which can have more code after the declaration
	lines: LineRange;
	nameLine: number;
}

export const THREAD_COLORS = 8;

/// Tracing needs time and memory for every value in the JSON.
const MAX_TRACED_LENGTH = 2_000_000;

const MAX_THREADS_AT_ONCE = 7;
const MAX_REGIONS_AT_ONCE = 40;

const tracedSourceTypes: readonly SourceType[] = [
	SourceType.JSON,
	SourceType.Multiple,
	SourceType.Postman,
];

/// Whether threads can lead from this kind of input. The others declare their
/// types, so there is less to explain.
export function canTrace(sourceType: SourceType): boolean {
	return tracedSourceTypes.includes(sourceType);
}

interface PropertyStats {
	count: number;
	nulls: number;
	kinds: Set<string>;
	type: Type;
}

function addTo<K, V>(map: Map<K, V>, key: K, make: () => V): V {
	let value = map.get(key);
	if (value === undefined) {
		value = make();
		map.set(key, value);
	}
	return value;
}

function kindOf({ value }: LocatedJSON): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "list";
	return typeof value === "boolean" ? "true or false" : typeof value;
}

function isObject(
	value: LocatedJSON["value"],
): value is Record<string, LocatedJSON> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The member of the union that the value belongs to
function memberFor(union: UnionType, { value }: LocatedJSON): Type | undefined {
	const members = Array.from(union.members, followTargetType);
	return members.find((member) => {
		if (value === null) return member.kind === "null";
		if (Array.isArray(value)) return member instanceof ArrayType;
		if (typeof value === "object") {
			return member instanceof ObjectType;
		}
		if (typeof value === "string") {
			return member instanceof EnumType && member.cases.has(value);
		}
		return false;
	});
}

/// Follows the JSON and the types inferred from it at the same time, and
/// collects which values each type comes from.
class Tracer {
	readonly regions = new Map<Type, Region[]>();
	readonly wholes = new Set<Type>();
	readonly stats = new Map<Type, Map<string, PropertyStats>>();

	private rowStarts: number[] = [];
	private place = { source: 0, sample: 0 };

	traceSample(text: string, type: Type, source: number, sample: number) {
		this.place = { source, sample };
		this.rowStarts = [0];
		for (const { index, 0: end } of text.matchAll(/\r\n|\n|\r/g)) {
			this.rowStarts.push(index + end.length);
		}

		const values = locateJSONSamples(text);
		for (const value of values) {
			const isWhole = values.length === 1 && isObject(value.value);
			if (isWhole) this.wholes.add(followTargetType(type));
			this.trace(value, type);
		}
	}

	private rowOf(offset: number): number {
		let low = 0;
		let high = this.rowStarts.length - 1;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if (this.rowStarts[middle] <= offset) low = middle;
			else high = middle - 1;
		}
		return low;
	}

	private addRegion(type: Type, { start, end }: LocatedJSON) {
		addTo(this.regions, type, () => []).push({
			...this.place,
			firstRow: this.rowOf(start),
			lastRow: this.rowOf(end - 1),
			start,
			end,
		});
	}

	private trace(json: LocatedJSON, originalType: Type) {
		const type = followTargetType(originalType);
		const { value } = json;
		if (type instanceof UnionType) {
			this.addRegion(type, json);
			const member = memberFor(type, json);
			if (member !== undefined) this.trace(json, member);
		} else if (type instanceof EnumType) {
			if (typeof value === "string") this.addRegion(type, json);
		} else if (type instanceof ArrayType) {
			if (!Array.isArray(value)) return;
			for (const item of value) this.trace(item, type.items);
		} else if (type instanceof MapType) {
			if (!isObject(value)) return;
			for (const item of Object.values(value)) this.trace(item, type.values);
		} else if (type instanceof ObjectType && isObject(value)) {
			this.addRegion(type, json);
			this.traceProperties(value, type);
		}
	}

	private traceProperties(
		value: Record<string, LocatedJSON>,
		type: ObjectType,
	) {
		const stats = addTo(this.stats, type, () => new Map());
		const properties = type.getProperties();
		for (const [name, item] of Object.entries(value)) {
			const property = properties.get(name);
			if (property === undefined) continue;

			const propertyStats: PropertyStats = addTo(stats, name, () => ({
				count: 0,
				nulls: 0,
				kinds: new Set<string>(),
				type: property.type,
			}));
			propertyStats.count += 1;
			const kind = kindOf(item);
			if (kind === "null") propertyStats.nulls += 1;
			else propertyStats.kinds.add(kind);

			this.trace(item, property.type);
		}
	}
}

const kindReasons: Record<string, string> = {
	date: "Looks like a date",
	time: "Looks like a time",
	"date-time": "Looks like a date",
	uuid: "Looks like a UUID",
	uri: "Looks like a URL",
};

function reasonsFor(
	{ count, nulls, kinds, type }: PropertyStats,
	numObjects: number,
): string[] {
	const reasons: string[] = [];
	if (count < numObjects) {
		reasons.push(`In ${count} of ${numObjects}, so it's optional`);
	} else if (nulls === count) {
		reasons.push("Always null here");
	} else if (nulls > 0) {
		reasons.push(`Null in ${nulls} of ${numObjects}`);
	}
	if (kinds.size > 1) {
		reasons.push(`Sometimes ${Array.from(kinds).join(", sometimes ")}`);
	}

	const target = followTargetType(type);
	const members =
		target instanceof UnionType
			? Array.from(target.members, followTargetType)
			: [target];
	for (const { kind } of members) {
		if (Object.hasOwn(kindReasons, kind)) reasons.push(kindReasons[kind]);
	}
	if (members.some((member) => member instanceof MapType)) {
		reasons.push("The keys vary, so it's a map");
	}
	return reasons;
}

/// Picks colors so that types that are next to each other in the input or in
/// the output look different, as far as the colors go around.
function assignColors(threads: Thread[]) {
	const neighbors = threads.map(() => new Map<number, number>());
	const connect = (a: number, b: number, weight: number) => {
		if (a === b || threads[a].isWhole || threads[b].isWhole) return;
		neighbors[a].set(b, (neighbors[a].get(b) ?? 0) + weight);
		neighbors[b].set(a, (neighbors[b].get(a) ?? 0) + weight);
	};
	const connectNearby = (ids: number[]) => {
		for (let i = 1; i < ids.length; i++) {
			connect(ids[i - 1], ids[i], 4);
			if (i > 1) connect(ids[i - 2], ids[i], 1);
		}
	};
	connectNearby(threads.map((_, id) => id));
	connectNearby(rowRuns(threads).map(({ thread }) => thread));

	const uses = new Array<number>(THREAD_COLORS).fill(0);
	const colored = new Set<number>();
	threads.forEach((thread, id) => {
		if (thread.isWhole) return;
		const costs = uses.map((count, color) => count * 1.5 + color * 0.1);
		for (const [neighbor, weight] of neighbors[id]) {
			if (colored.has(neighbor)) {
				costs[threads[neighbor].color] += weight * 10;
			}
		}
		thread.color = costs.indexOf(Math.min(...costs));
		uses[thread.color] += 1;
		colored.add(id);
	});
}

export function traceThreads(sources: Source[], trace: TypeTrace): Thread[] {
	const length = sources
		.flatMap(({ samples }) => samples)
		.reduce((sum, { source }) => sum + source.length, 0);
	if (length > MAX_TRACED_LENGTH) return [];

	const tracer = new Tracer();
	sources.forEach(({ topLevelName, samples }, source) => {
		const type = trace.topLevels.get(topLevelName);
		if (type === undefined) return;
		samples.forEach((sample, index) => {
			tracer.traceSample(sample.source, type, source, index);
		});
	});

	const threads: Thread[] = [];
	for (const traced of trace.types) {
		const { type, name, declaration, lines, nameLine } = traced;
		const regions = tracer.regions.get(type);
		if (regions === undefined) continue;

		const kind =
			type instanceof EnumType
				? "enum"
				: type instanceof UnionType
					? "union"
					: "object";
		let reason: string | undefined;
		if (kind === "enum") {
			const plural = regions.length === 1 ? "string" : "strings";
			const { size } = (type as EnumType).cases;
			reason = `${regions.length} ${plural}, only ${size} different`;
		} else if (kind === "object" && regions.length > 1) {
			reason = `${regions.length} objects, one shape`;
		}

		const members: ThreadMember[] = [];
		const stats = tracer.stats.get(type);
		for (const [member, line] of traced.members) {
			const memberStats = stats?.get(member);
			members.push({
				name: member,
				line,
				reasons:
					memberStats === undefined
						? []
						: reasonsFor(memberStats, regions.length),
			});
		}

		threads.push({
			name,
			kind,
			isWhole: tracer.wholes.has(type),
			color: 0,
			regions,
			reason,
			members,
			declaration,
			lines,
			nameLine,
		});
	}
	// Without other objects, it is the only type there is to show
	const objects = threads.filter(({ kind }) => kind === "object");
	if (objects.every(({ isWhole }) => isWhole)) {
		for (const thread of objects) thread.isWhole = false;
	}
	assignColors(threads);
	return threads;
}

/// Rows of the input that belong to one object. An object inside another one
/// takes over its rows, so the outer one can have several runs.
export interface RowRun {
	thread: number;
	firstRow: number;
	lastRow: number;
}

export function rowRuns(threads: Thread[], source = 0, sample = 0): RowRun[] {
	const owners: number[] = [];
	const regions = threads.flatMap(({ kind, regions }, thread) =>
		kind === "object"
			? regions
					.filter((r) => r.source === source && r.sample === sample)
					.map((region) => ({ thread, region }))
			: [],
	);
	// Outer objects before the ones inside
	regions.sort(
		({ region: a }, { region: b }) => a.start - b.start || b.end - a.end,
	);
	for (const { thread, region } of regions) {
		for (let row = region.firstRow; row <= region.lastRow; row++) {
			owners[row] = thread;
		}
	}

	const runs: RowRun[] = [];
	for (let row = 0; row < owners.length; row++) {
		const thread = owners[row];
		if (thread === undefined) continue;
		const last = runs[runs.length - 1];
		if (last?.thread === thread && last.lastRow === row - 1) {
			last.lastRow = row;
		} else {
			runs.push({ thread, firstRow: row, lastRow: row });
		}
	}
	return runs;
}

/// All the rows of one thread, with everything inside its objects
export function threadRuns(
	threads: Thread[],
	thread: number,
	source: number,
	sample: number,
): RowRun[] {
	const runs: RowRun[] = [];
	for (const region of threads[thread].regions) {
		if (region.source !== source || region.sample !== sample) continue;
		const { firstRow, lastRow } = region;
		const last = runs[runs.length - 1];
		if (last !== undefined && firstRow <= last.lastRow + 1) {
			last.lastRow = Math.max(last.lastRow, lastRow);
		} else {
			runs.push({ thread, firstRow, lastRow });
		}
	}
	return runs;
}

/// Many threads at once are impossible to follow.
export function showsOneAtATime(threads: Thread[]): boolean {
	const objects = threads.filter(
		({ kind, isWhole }) => kind === "object" && !isWhole,
	);
	return (
		objects.length > MAX_THREADS_AT_ONCE ||
		rowRuns(threads).length > MAX_REGIONS_AT_ONCE
	);
}

/// What the panes show of the threads
export interface ThreadView {
	threads: Thread[];
	/// What the threads were made for. The input can be ahead of it.
	sources: Source[];
	/// How many rows each sample has
	rowCounts: number[][];
	oneAtATime: boolean;
	/// The thread that stands out
	focus?: number;
	/// Whether the user picked the focus
	isPicked: boolean;
}

export function makeThreadView(
	threads: Thread[],
	sources: Source[],
	picked: string | undefined,
): ThreadView {
	const rowCounts = sources.map(({ samples }) =>
		samples.map(({ source }) => source.split(/\r\n|\n|\r/).length),
	);
	const base = { threads, sources, rowCounts };
	const oneAtATime = showsOneAtATime(threads);
	const index = threads.findIndex(({ name }) => name === picked);
	if (picked !== undefined && index >= 0) {
		return { ...base, oneAtATime, focus: index, isPicked: true };
	}
	const first = threads.findIndex(
		({ kind, isWhole }) => kind === "object" && !isWhole,
	);
	const focus = oneAtATime && first >= 0 ? first : undefined;
	return { ...base, oneAtATime, focus, isPicked: false };
}

/// Whether the rows of the threads are right for a text with this many rows.
/// While someone types, they are unless a line came or went.
export function rowsMatch(
	{ rowCounts }: ThreadView,
	{ source, sample }: { source: number; sample: number },
	numRows: number,
): boolean {
	return rowCounts[source]?.[sample] === numRows;
}

/// The CSS classes that color the code of a thread, in both panes
export function threadClassName(view: ThreadView, id: number): string {
	const { kind, isWhole, color } = view.threads[id];
	const colorClass = isWhole ? "thread-whole" : `thread-${color}`;
	if (view.focus === id) {
		return `${colorClass} ${view.oneAtATime ? "thread-tint" : "thread-strong"}`;
	}
	if (isWhole) return colorClass;
	return view.oneAtATime || kind !== "object"
		? `${colorClass} thread-tick`
		: `${colorClass} thread-tint`;
}

/// Whether there is more to say than that the type is all of the JSON
export function isExplained({ isWhole, members }: Thread): boolean {
	return !isWhole || members.some(({ reasons }) => reasons.length > 0);
}

/// Whether the thread has a ribbon between the panes
export function hasRibbon(view: ThreadView, id: number): boolean {
	if (view.focus === id) return true;
	const { kind, isWhole } = view.threads[id];
	return !view.oneAtATime && kind === "object" && !isWhole;
}

/// The source and the sample that the input shows for a node of its tree
export function sampleOfNode(
	sources: Source[],
	node: number,
): { source: number; sample: number } {
	let id = 0;
	for (let source = 0; source < sources.length; source++) {
		if (node === id) return { source, sample: 0 };
		const { length } = sources[source].samples;
		if (node <= id + length) return { source, sample: node - id - 1 };
		id += length + 1;
	}
	return { source: 0, sample: 0 };
}

/// An object in the JSON, without the indentation that it has there
export function excerpt(
	{ samples }: Source,
	{ sample, start, end }: Region,
	maxLines: number,
): { text: string; moreLines: number } {
	const text = samples[sample]?.source ?? "";
	const rowStart = Math.max(
		text.lastIndexOf("\n", start - 1),
		text.lastIndexOf("\r", start - 1),
	);
	const indentation = /^\s*/.exec(text.slice(rowStart + 1, start))?.[0] ?? "";
	const lines = text
		.slice(start, end)
		.split(/\r\n|\n|\r/)
		.map((line, i) =>
			i > 0 && line.startsWith(indentation)
				? line.slice(indentation.length)
				: line,
		);
	// One more line takes no more room than saying that there is one
	const shown = lines.length <= maxLines + 1 ? lines.length : maxLines;
	return {
		text: lines.slice(0, shown).join("\n"),
		moreLines: lines.length - shown,
	};
}
