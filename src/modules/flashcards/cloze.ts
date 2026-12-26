/**
 * Flash cards (session 13): what is covered on a card's front. What was highlighted or underlined
 * on the card is hidden; a card with nothing marked gets a few of its words hidden instead,
 * always the same ones for the same card (so a repeat asks the same thing).
 */

/** A small seeded random generator (mulberry32) from a card's id. */
export function seeded(key: string): () => number {
	let h = 1779033703 ^ key.length;
	for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
	let a = (h << 13) | (h >>> 19);
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Which of `words` to hide: about `share` of those long enough to matter, at least one. */
export function pickWords(words: readonly string[], key: string, share = 0.3): number[] {
	const able = words.map((w, i) => ({ w, i })).filter((x) => [...x.w].filter((c) => /[\p{L}\p{N}]/u.test(c)).length >= 4);
	const pool = able.length ? able : words.map((w, i) => ({ w, i })).filter((x) => /[\p{L}\p{N}]/u.test(x.w));
	if (!pool.length) return [];
	const n = Math.max(1, Math.round(pool.length * share));
	const rand = seeded(key);
	const chosen = new Set<number>();
	while (chosen.size < Math.min(n, pool.length)) chosen.add(pool[Math.floor(rand() * pool.length)]!.i);
	return [...chosen].sort((a, b) => a - b);
}

/** Marks the card shows (what the highlighter and underlines leave in the rendered text). */
export const MARKED = "mark, u, .opc-underline, [data-opc-highlight], .opc-wm:not(.is-divider)";

/**
 * Covers the front of a rendered card: its marked stretches, or else some of its words. Each
 * covered piece gets the class `opc-fc-hide`; returns how many. `how`: "marks" covers only marks
 * (nothing when there are none), "auto" falls back to words, "words" always covers words.
 */
export function cover(root: HTMLElement, key: string, how: "auto" | "marks" | "words" = "auto"): number {
	if (how !== "words") {
		const marks = Array.from(root.querySelectorAll<HTMLElement>(MARKED));
		for (const m of marks) m.addClass("opc-fc-hide");
		if (marks.length || how === "marks") return marks.length;
	}
	const doc = root.ownerDocument;
	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: (n) => (n.parentElement?.closest("a, code, .math, svg, .opc-fc-hide") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
	});
	const texts: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
	const words: { text: Text; start: number; end: number; w: string }[] = [];
	for (const t of texts) for (const m of t.data.matchAll(/\S+/g)) words.push({ text: t, start: m.index!, end: m.index! + m[0].length, w: m[0] });
	const picks = new Set(pickWords(words.map((w) => w.w), key));
	// Wrapped from the last, so the earlier offsets in the same text node stay right.
	const wrapped = [...picks].sort((a, b) => b - a);
	for (const i of wrapped) {
		const w = words[i]!;
		const r = doc.createRange();
		r.setStart(w.text, w.start);
		r.setEnd(w.text, w.end);
		const span = doc.createElement("span");
		span.className = "opc-fc-hide is-word";
		r.surroundContents(span);
	}
	return wrapped.length;
}
