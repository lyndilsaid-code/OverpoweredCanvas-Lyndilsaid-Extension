/**
 * Enhanced Markdown, phase 6: automatic links (pure, unit-tested). A word or words that are the
 * name of a note (or one of its aliases) are shown as a link to it. Only what is shown changes:
 * the note's text stays as it is. Mentions are found by whole words, the longest name first
 * ("Left atrium" before "Atrium"), never inside a word.
 */

export interface LinkName {
	/** What is written (a note's name or alias). */
	name: string;
	/** Where the link goes (the note's link text). */
	target: string;
}

export interface LinkIndex {
	map: Map<string, string>;
	maxWords: number;
	caseSensitive: boolean;
}

const WORD = /[\p{L}\p{N}_]+/gu;

function fold(text: string, caseSensitive: boolean): string {
	const t = text.replace(/\s+/g, " ").trim();
	return caseSensitive ? t : t.toLocaleLowerCase();
}

/** The names to look for (shorter than `minLength` letters, or only digits, are left out; the first target of a name wins). */
export function buildIndex(names: readonly LinkName[], opts: { caseSensitive: boolean; minLength: number }): LinkIndex {
	const map = new Map<string, string>();
	let maxWords = 1;
	for (const n of names) {
		const words = n.name.match(WORD);
		if (!words || n.name.trim().length < opts.minLength || words.every((w) => /^\d+$/.test(w))) continue;
		const key = fold(n.name, opts.caseSensitive);
		if (map.has(key)) continue;
		map.set(key, n.target);
		maxWords = Math.max(maxWords, words.length);
	}
	return { map, maxWords: Math.min(maxWords, 12), caseSensitive: opts.caseSensitive };
}

export interface Mention {
	start: number;
	end: number;
	target: string;
}

/** Where names are mentioned in a text (longest first, never overlapping). */
export function findMentions(text: string, index: LinkIndex): Mention[] {
	if (!index.map.size) return [];
	const words = [...text.matchAll(WORD)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
	const out: Mention[] = [];
	for (let i = 0; i < words.length; ) {
		let found = 0;
		for (let n = Math.min(index.maxWords, words.length - i); n >= 1; n--) {
			const start = words[i]!.start;
			const end = words[i + n - 1]!.end;
			const target = index.map.get(fold(text.slice(start, end), index.caseSensitive));
			if (target !== undefined) {
				out.push({ start, end, target });
				found = n;
				break;
			}
		}
		i += found || 1;
	}
	return out;
}

/** Internal links written in a block's Markdown: `[[target#part|shown]]` and `[shown](target.md#part)` (embeds left out). */
export function writtenLinks(markdown: string): { path: string; sub: string }[] {
	const out: { path: string; sub: string }[] = [];
	for (const m of markdown.matchAll(/(!?)\[\[([^\]|]*?)(?:\|[^\]]*)?\]\]/g)) {
		if (m[1]) continue;
		const [path = "", ...rest] = m[2]!.split("#");
		out.push({ path: path.trim(), sub: rest.join("#").trim() });
	}
	for (const m of markdown.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)) {
		if (m[1] || /^[a-z][a-z0-9+.-]*:/i.test(m[2]!)) continue;
		const raw = decodeURIComponent(m[2]!);
		const [path = "", ...rest] = raw.split("#");
		if (path && !/\.md$/i.test(path)) continue;
		out.push({ path: path.replace(/\.md$/i, ""), sub: rest.join("#") });
	}
	return out;
}

/** The block a link inside the note goes to: a heading by its text, a block by its ^id (-1 when there is none). */
export function targetBlock(blocks: readonly { kind: string; body: string; text: string }[], sub: string): number {
	if (!sub) return -1;
	if (sub.startsWith("^")) {
		const id = sub.slice(1);
		return blocks.findIndex((b) => new RegExp(`\\^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`).test(b.text));
	}
	const want = sub.split("#").pop()!.trim().toLocaleLowerCase();
	return blocks.findIndex((b) => b.kind === "heading" && b.body.replace(/\s+/g, " ").trim().toLocaleLowerCase() === want);
}
