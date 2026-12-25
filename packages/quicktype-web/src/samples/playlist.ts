/** Something that people can play */
interface Media {
	id: string;
	title: string;
	/**
	 * How long it plays, in seconds
	 * @type integer
	 * @minimum 0
	 */
	duration: number;
	explicit?: boolean;
}

export interface Song extends Media {
	artists: Artist[];
	album: string | null; // Null for singles
}

export interface Podcast extends Media {
	host: string;
	/** @type integer */
	episode: number;
}

export interface Artist {
	name: string;
	// Where to find them, by the name of the site
	links: Record<string, string>;
}

// Only what other people can see
export type Profile = Omit<User, "email">;

export interface User {
	handle: string;
	email: string;
	playlists: Playlist[];
}

export interface Playlist {
	name: string;
	songs: Song[];
	podcasts: Podcast[];
	visibility: Visibility;
	updatedAt: Date;
}

export type Visibility = "public" | "friends" | "private";
