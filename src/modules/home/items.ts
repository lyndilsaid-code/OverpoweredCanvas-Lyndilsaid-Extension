/** Pure helpers of the home screen: what a folder shows, in which order, and new file names. */
import type { HomeSort } from "./settings";

export interface Entry {
	name: string;
	path: string;
	folder: boolean;
	/** Modification time (files), or the newest inside (folders). */
	mtime: number;
}

/** Folders first, then files; by name (numbers in order) or newest first. */
export function sortEntries<T extends Entry>(list: readonly T[], sort: HomeSort): T[] {
	const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
	return [...list].sort((a, b) => {
		if (a.folder !== b.folder) return a.folder ? -1 : 1;
		if (sort === "modified" && a.mtime !== b.mtime) return b.mtime - a.mtime;
		return byName(a, b);
	});
}

/** A file or folder name without the characters a vault path can't hold. */
export function safeName(name: string): string {
	return name.replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/^\.+/, "").trim();
}

/** `folder/base.ext`, or `folder/base 2.ext`… when that is taken. */
export function freePath(exists: (path: string) => boolean, folder: string, base: string, ext: string): string {
	const dir = folder && folder !== "/" ? `${folder}/` : "";
	const dot = ext ? `.${ext}` : "";
	let path = `${dir}${base}${dot}`;
	for (let i = 2; exists(path); i++) path = `${dir}${base} ${i}${dot}`;
	return path;
}

/** The first lines of a note as plain text: no properties, headings marks, links or embeds markup. */
export function previewOf(text: string, max = 220): string {
	let s = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
	s = s
		.replace(/!\[\[[^\]]*\]\]/g, "")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
		.replace(/\[\[([^\]]*)\]\]/g, "$1")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/^>\s?/gm, "")
		.replace(/[*_~`=]{1,3}/g, "")
		.replace(/<[^>]+>/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** True when `path` is `folder` or inside it. */
export function isInside(path: string, folder: string): boolean {
	return !folder || folder === "/" || path === folder || path.startsWith(`${folder}/`);
}

/** Colors folders take by themselves: well apart on the color wheel, the same for the same place. */
export function autoColor(index: number): string {
	const hue = Math.round((index * 137.508 + 265) % 360);
	return `hsl(${hue}, 62%, 58%)`;
}

/** The colors offered in a folder's menu. */
export const FOLDER_COLORS = ["#e03131", "#f76707", "#f59f00", "#37b24d", "#1098ad", "#1c7ed6", "#7048e8", "#d6336c", "#868e96"];
