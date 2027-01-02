/** Tags: of a whole note, of lassoed strokes, and the #tags written in its cards. */
import type { InkTagged, OpcNode, OpcRoot } from "../../data/schema";
import { extraOf, keptWords, type InkFile } from "./lines";

/** A tag as it is kept: no "#", no spaces, "a/b" for a tag inside another ("" = nothing left of it). */
export const cleanTag = (raw: string): string =>
	raw
		.trim()
		.replace(/^#+/, "")
		.replace(/[\s-]+/g, "-")
		.replace(/[^\p{L}\p{M}\p{N}_/-]/gu, "")
		.replace(/\/{2,}/g, "/")
		.replace(/^[/-]+|[/-]+$/g, "");

/** Tags typed in one go ("#a, b c d" by commas; by "#" too), cleaned, each once. */
export function readTags(text: string): string[] {
	const out = new Map<string, string>();
	for (const piece of text.split(/[,;\n]|\s(?=#)/)) {
		const tag = cleanTag(piece);
		if (tag && !out.has(tag.toLowerCase())) out.set(tag.toLowerCase(), tag);
	}
	return [...out.values()];
}

/** The #tags written in a text, as Obsidian takes them (not only digits). */
export function hashtags(text: string): string[] {
	const out = new Set<string>();
	for (const m of text.matchAll(/(?:^|\s)#([\p{L}\p{M}\p{N}_/-]+)/gu)) if (/[^\d/_-]/.test(m[1]!)) out.add(cleanTag(m[1]!));
	out.delete("");
	return [...out];
}

/** Where a tag is: absent ids and card, the note itself. */
export interface TagAt {
	tags: string[];
	/** What is there, in words, when known. */
	text?: string;
	ids?: string[];
	card?: string;
}



export const keptTagged = (file: InkFile): InkTagged[] => {
	const list = extraOf<OpcRoot>(file).inkTagged;
	return Array.isArray(list) ? list.filter((w) => w && Array.isArray(w.ids) && Array.isArray(w.tags)) : [];
};

/** Every tag of a canvas file, with its place. Tagged strokes that were erased are left out. */
export function tagsIn(file: InkFile): TagAt[] {
	const out: TagAt[] = [];
	const own = extraOf<OpcRoot>(file).inkTags;
	if (Array.isArray(own) && own.length) out.push({ tags: own });
	const tagged = keptTagged(file);
	if (tagged.length) {
		// The stroke on screen for each one tagged: itself, or the typed words it became.
		const shown = new Map<string, string>();
		for (const n of file.nodes ?? [])
			for (const s of extraOf<OpcNode>(n).strokes ?? []) {
				if (!s) continue;
				shown.set(s.id, s.id);
				for (const w of s.typed?.was ?? []) shown.set(w.id, s.id);
			}
		const words = keptWords(file);
		for (const t of tagged) {
			const ids = [...new Set(t.ids.flatMap((id) => shown.get(id) ?? []))];
			if (!ids.length) continue;
			const of = new Set([...t.ids, ...ids]);
			const text = words.filter((w) => w.ids.some((id) => of.has(id))).map((w) => w.text).filter(Boolean).join(" ");
			out.push({ tags: t.tags, ids, ...(text ? { text } : {}) });
		}
	}
	for (const n of file.nodes ?? []) {
		if (typeof n.text !== "string" || extraOf<OpcNode>(n).kind === "ink") continue;
		const tags = hashtags(n.text);
		if (tags.length) out.push({ tags, card: n.id, text: n.text });
	}
	return out;
}

/** The entry lassoed strokes belong to: the one they share most strokes with. */
export function taggedWith(list: readonly InkTagged[], strokes: ReadonlySet<string>): InkTagged | undefined {
	let best: InkTagged | undefined;
	let most = 0;
	for (const t of list) {
		const n = t.ids.filter((id) => strokes.has(id)).length;
		if (n > most) [best, most] = [t, n];
	}
	return best;
}

/** Gives strokes these tags (none: takes them away). A part of a tagged piece changes the whole piece. */
export function tagStrokes(list: readonly InkTagged[], strokes: ReadonlySet<string>, tags: readonly string[]): InkTagged[] {
	const was = taggedWith(list, strokes);
	const ids = was && [...strokes].every((id) => was.ids.includes(id)) ? was.ids : [...strokes];
	const rest = list.filter((t) => t !== was);
	return tags.length ? [...rest, { tags: [...tags], ids }] : rest;
}

/** Whether a tag answers the one asked: itself, one inside it, or one that begins so. */
export const answers = (tag: string, asked: string): boolean => tag.toLowerCase().startsWith(asked.toLowerCase());

/** All tags of the notes, the most used first, with how many places have each. */
export function countTags(notes: readonly { tags?: TagAt[] }[]): [string, number][] {
	const out = new Map<string, [string, number]>();
	for (const n of notes)
		for (const at of n.tags ?? [])
			for (const tag of at.tags) {
				const was = out.get(tag.toLowerCase());
				if (was) was[1]++;
				else out.set(tag.toLowerCase(), [tag, 1]);
			}
	return [...out.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
