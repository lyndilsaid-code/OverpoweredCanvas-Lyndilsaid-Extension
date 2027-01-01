/** What other modules and the Boox app may ask about the words of the handwriting. */
import type { CanvasLike } from "../../internals/types";
import type { LineToRead } from "./lines";

/**
 * Something that reads handwriting (the Boox app's own, on the tablet). Obsidian has none: there the
 * words the app read, and the ones written by hand, are searched all the same.
 */
export interface InkReader {
	/** Whether it can read this language now (what it needs is on the device). */
	ready(lang: string): Promise<boolean>;
	/** Gets what it needs for a language; throws when it cannot. */
	prepare(lang: string): Promise<void>;
	/** The words of a line ("" when it makes nothing of it); throws when it broke. */
	read(line: LineToRead, lang: string, before: string): Promise<string>;
	/** A scan wrote the words of a note that was closed: its text before and after. */
	wrote?(path: string, before: string, after: string): void;
}

export interface InkWordsApi {
	search(query?: string): void;
	/** The words of a note: read, written by hand, and the free ones. */
	openData(canvas: CanvasLike): void;
	/** Writes down what lassoed strokes say. */
	writeDown(canvas: CanvasLike, strokes: Set<string>): void;
	/** A note was closed: reads its new handwriting, when the settings say so. */
	closed(path: string): void;
	openSettings(): void;
}

export const inkWordsHost: { api: InkWordsApi | null; reader: InkReader | null } = { api: null, reader: null };
