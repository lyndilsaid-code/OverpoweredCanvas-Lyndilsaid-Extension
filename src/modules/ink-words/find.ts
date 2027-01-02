/** Searching the notes: their titles, cards, notes and handwriting (read by a machine, so nearly right is right). */
import { parseMath, plainMath } from "../../geometry/math";
import type { OpcNode, OpcRoot } from "../../data/schema";
import { plain } from "../note-graph/logic";
import { keptWords, type InkFile } from "./lines";
import { answers, type TagAt } from "./tags";

export interface Said {
	text: string;
	/** The same words as another language reads them. */
	alt?: string;
	/** Strokes that say it. */
	ids?: string[];
	/** The card that says it. */
	card?: string;
	/** Read by a machine: may be a little wrong. */
	read?: boolean;
}

export interface Searched {
	path: string;
	title: string;
	said: Said[];
	tags?: TagAt[];
}

export interface Found {
	path: string;
	title: string;
	/** Absent: the title itself. */
	said?: Said;
	score: number;
}

/** What a canvas file says, piece by piece. */
export function saidBy(file: InkFile): Said[] {
	const out: Said[] = keptWords(file).filter((w) => w.text || w.alt).map((w) => ({ text: w.text, ...(w.alt ? { alt: w.alt } : {}), ids: w.ids, ...(w.own ? {} : { read: true }) }));
	const data = (file["x-opc"] as Partial<OpcRoot> | undefined)?.inkData;
	if (typeof data === "string") for (const line of data.split("\n")) if (line.trim()) out.push({ text: line.trim() });
	for (const n of file.nodes ?? []) {
		const extra = (n["x-opc"] ?? {}) as Partial<OpcNode>;
		if (extra.kind !== "ink" && typeof n.text === "string" && n.text.trim()) out.push({ text: n.text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1"), card: n.id });
		if (Array.isArray(extra.strokes)) for (const s of extra.strokes) if (s?.typed?.text) out.push({ text: s.typed.math ? plainMath(parseMath(s.typed.text)) : s.typed.text, ids: [s.id] });
		if (typeof extra.inkNote?.text === "string" && extra.inkNote.text.trim()) out.push({ text: extra.inkNote.text, card: n.id });
	}
	return out;
}

/** Whether `a` becomes `b` with at most `most` letters changed, added or taken away. */
export function near(a: string, b: string, most: number): boolean {
	if (Math.abs(a.length - b.length) > most) return false;
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		let least = i;
		for (let j = 1; j <= b.length; j++) {
			const v = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
			next.push(v);
			least = Math.min(least, v);
		}
		if (least > most) return false;
		row = next;
	}
	return row[b.length]! <= most;
}

/** How well a text answers the words asked: 0 not at all, 1 all there as written. */
function fits(text: string, asked: readonly string[], loose: boolean): number {
	const clean = plain(text);
	if (!clean) return 0;
	let score = 1;
	let words: string[] | null = null;
	for (const a of asked) {
		if (` ${clean}`.includes(` ${a}`)) continue;
		if (clean.includes(a) && a.length > 2) {
			score *= 0.8;
			continue;
		}
		const most = a.length >= 8 ? 2 : a.length >= 4 ? 1 : 0;
		words ??= clean.split(" ");
		if (!loose || !most || !words.some((w) => near(a, w, most) || near(a, w.slice(0, a.length), most))) return 0;
		score *= 0.5;
	}
	return score;
}

/**
 * The notes that say all the words asked, best first. Words of a title may be nearly right too.
 * "#tag" asks for notes with that tag: alone, every place that has it.
 */
export function find(notes: readonly Searched[], query: string, most = 80): Found[] {
	const tags = [...query.matchAll(/(?:^|\s)#(\S+)/gu)].map((m) => m[1]!);
	if (tags.length) {
		const words = query.replace(/(^|\s)#\S*/gu, " ").trim();
		const with_ = notes.filter((n) => tags.every((a) => n.tags?.some((at) => at.tags.some((g) => answers(g, a)))));
		if (words) return find(with_, words, most);
		return with_
			.flatMap((n) =>
				n.tags!.flatMap((at): Found[] => {
					const mine = at.tags.filter((g) => tags.some((a) => answers(g, a)));
					if (!mine.length) return [];
					const { text, ids, card } = at;
					return [{ path: n.path, title: n.title, score: ids || card ? 1 : 2, ...(ids || card ? { said: { text: text ?? mine.map((g) => `#${g}`).join(" "), ...(ids ? { ids } : {}), ...(card ? { card } : {}) } } : {}) }];
				}),
			)
			.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
			.slice(0, most);
	}
	const asked = plain(query).split(" ").filter(Boolean);
	if (!asked.length) return [];
	const out: Found[] = [];
	for (const n of notes) {
		const title = fits(n.title, asked, true);
		if (title) out.push({ path: n.path, title: n.title, score: title + 1 });
		for (const s of n.said) {
			const score = Math.max(fits(s.text, asked, !!s.read), s.alt ? fits(s.alt, asked, true) * 0.95 : 0);
			if (score) out.push({ path: n.path, title: n.title, said: s, score });
		}
	}
	return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, most);
}

/** A piece of a text around the first word asked. */
export function around(text: string, query: string, size = 90): string {
	const one = text.replace(/\s+/g, " ").trim();
	if (one.length <= size) return one;
	const first = query.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
	const at = Math.max(0, one.toLowerCase().indexOf(first));
	const from = Math.max(0, Math.min(one.length - size, at - Math.round(size / 3)));
	return `${from ? "…" : ""}${one.slice(from, from + size).trim()}${from + size < one.length ? "…" : ""}`;
}
