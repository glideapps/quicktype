import * as _ from "lodash";

import { SourceType, type Source } from "../quicktype";
import { isOpenAPI, sourcesFromPostmanCollection } from "quicktype-core";

// These have comments, so we import them as text.
import welcomeJson from "./welcome.jsonc?raw";
import pokedexJson from "./pokedex.jsonc?raw";
import temperaturesJson from "./temperatures.jsonc?raw";
import nirvanaJson from "./music/nirvana.jsonc?raw";
import radioheadJson from "./music/radiohead.jsonc?raw";
import albumJson from "./music/album.jsonc?raw";
import trackJson from "./music/track.jsonc?raw";
import coordinateJson from "./coordinate.jsonc?raw";
import pokedexSchemaJson from "./pokedex-schema.jsonc?raw";
import personTypeScript from "./person.ts?raw";
import playlistTypeScript from "./playlist.ts?raw";
import ordersTypeScript from "./orders.ts?raw";
import libraryOpenAPI from "./library.yaml?raw";
import postmanEchoJson from "./Postman Echo.postman_collection.json";

import _wordwrap from "wordwrap";

const wordwrap: (s: string) => string = _wordwrap(90);

type SourceData = {
	name: string;
	sourceType: SourceType;
	leadingComments?: string[];
	sources: Source[];
};

function removeExtension(path: string) {
	const i = path.lastIndexOf(".");
	return i === -1 ? path : path.substr(0, i);
}

export function sourcesFromPostman(name: string, data: any): SourceData {
	const jsonSource = _.isString(data) ? data : JSON.stringify(data);
	const collection = sourcesFromPostmanCollection(jsonSource);
	const leadingComments =
		collection.description === undefined
			? undefined
			: wordwrap(collection.description).split("\n");
	return {
		name,
		sourceType: SourceType.Postman,
		leadingComments,
		sources: collection.sources.map((s) => ({
			topLevelName: s.name,
			description: s.description ? wordwrap(s.description) : undefined,
			samples: s.samples.map((sample, i) => ({
				name: `example${i + 1}.json`,
				source: JSON.stringify(JSON.parse(sample as string), null, 2),
			})),
		})),
	};
}

function makeSources(
	sourceType: SourceType,
	name: string,
	data: any,
): SourceData {
	switch (sourceType) {
		case SourceType.Postman:
			return sourcesFromPostman(name, data);
		case SourceType.Multiple:
			return { name, sources: data, sourceType };
		default:
			const topLevelName = _.upperFirst(_.camelCase(removeExtension(name)));
			const source = { topLevelName, samples: [{ name, source: data }] };
			return { name: topLevelName, sources: [source], sourceType };
	}
}

export function isTypeScriptFile(name: string): boolean {
	return /\.[cm]?tsx?$/i.test(name);
}

async function readFile(file: File): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = reject;
		reader.onload = (e) => {
			const { result } = e.target as any;
			return resolve(result);
		};
		reader.readAsText(file as Blob);
	});
}

async function sourceFromFile(file: File): Promise<Source> {
	const topLevelName = _.upperFirst(_.camelCase(removeExtension(file.name)));
	const source = await readFile(file);
	return {
		topLevelName,
		samples: [{ name: file.name, source }],
	};
}

export async function fromFiles(files: File[]): Promise<SourceData> {
	// TODO how do we make this not block so hard for large files?
	const sources = await Promise.all(files.map(sourceFromFile));
	if (files.every((file) => isTypeScriptFile(file.name))) {
		// One source, so that the types in the files can refer to each other.
		const source = sources.map((s) => s.samples[0].source).join("\n");
		const [{ topLevelName }] = sources;
		return {
			name: "TopLevel",
			sources: [{ topLevelName, samples: [{ name: files[0].name, source }] }],
			sourceType: SourceType.TypeScript,
		};
	}
	if (sources.every((s) => isOpenAPI(s.samples[0].source))) {
		return {
			name: "TopLevel",
			sources,
			sourceType: SourceType.OpenAPI,
		};
	}
	if (files.length === 1) {
		const file = files[0];
		if (file.name.includes("postman_collection")) {
			const name = files[0].name.split(".")[0];
			const collectionSource = sources[0].samples[0].source;
			return sourcesFromPostman(name, collectionSource);
		} else if (file.name.includes("schema")) {
			return {
				name: "TopLevel",
				sources,
				sourceType: SourceType.Schema,
			};
		} else {
			return {
				name: "TopLevel",
				sources,
				sourceType: SourceType.JSON,
			};
		}
	} else {
		return {
			name: "TopLevel",
			sources,
			sourceType: SourceType.Multiple,
		};
	}
}

export type SampleName = string;

// Makes new objects each time, because the source pad changes them.
const makeMusicSources = (): Source[] => [
	{
		topLevelName: "Artist",
		samples: [
			{ name: "nirvana.json", source: nirvanaJson },
			{ name: "radiohead.json", source: radioheadJson },
		],
	},
	{
		topLevelName: "Album",
		samples: [{ name: "sample.json", source: albumJson }],
	},
	{
		topLevelName: "Track",
		samples: [{ name: "sample.json", source: trackJson }],
	},
];

const sampleSources: Record<string, any> = {
	"welcome.json": welcomeJson,
	"pokedex.json": pokedexJson,
	"temperatures.json": temperaturesJson,
	"coordinate.json": coordinateJson,
	"pokedex-schema.json": pokedexSchemaJson,
	"library.yaml": libraryOpenAPI,
	"person.ts": personTypeScript,
	"playlist.ts": playlistTypeScript,
	"orders.ts": ordersTypeScript,
	"postman-echo.json": postmanEchoJson,
};

export const samples: [SourceType, string[]][] = [
	[SourceType.JSON, ["welcome.json", "pokedex.json", "temperatures.json"]],
	[SourceType.Multiple, ["music.json"]],
	[SourceType.Schema, ["coordinate.json", "pokedex-schema.json"]],
	[SourceType.OpenAPI, ["library.yaml"]],
	[SourceType.TypeScript, ["person.ts", "playlist.ts", "orders.ts"]],
	[SourceType.Postman, ["postman-echo.json"]],
];

export function samplesForSourceType(type: SourceType): string[] | undefined {
	const sampleData = samples.find(([t]) => t === type);
	return sampleData === undefined ? undefined : sampleData[1];
}

export function sourceTypeForSample(name: string): SourceType | undefined {
	const sampleData = samples.find(([_type, values]) =>
		_.includes(values, name),
	);
	return sampleData === undefined ? undefined : sampleData[0];
}

export function lookupSample(name: string): SourceData | undefined {
	const sourceType = sourceTypeForSample(name);

	// if (sourceType === undefined && !_.endsWith(name, ".json")) {
	//     return lookupSample(name + ".json");
	// }

	if (sourceType === undefined) {
		return undefined;
	}

	const data =
		name === "music.json" ? makeMusicSources() : sampleSources[name];
	if (data !== undefined) {
		return makeSources(sourceType, name, data);
	}

	return undefined;
}
