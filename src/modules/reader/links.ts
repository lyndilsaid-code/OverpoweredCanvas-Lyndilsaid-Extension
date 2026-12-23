/**
 * Links to places in a book (Lyndilsaid Extension). A PDF place is written exactly as PDF++ writes
 * it, so PDF++, Obsidian (which opens the page) and the reader all follow it:
 *   ([[Book.pdf#page=76&selection=15,0,19,21&color=255,212,59|📖]])the quoted text
 *   ![[Book.pdf#page=76&rect=59,611,265,728|📖]]
 * An EPUB place has the same shape with a CFI (the e-book standard for a point in its text, which
 * stays right whatever font or size the book is read in):
 *   ([[Book.epub#cfi=/6/14!/4/2/10,/3:5,/3:20&color=255,212,59|📖]])the quoted text
 */

/** Where a highlight is: the part of the link after "#", without its color. */
export type Anchor = string;

export interface LinkStyle {
	/** What the link shows (📖 by default). */
	icon: string;
	/** The link before the text, or after it. */
	position: "start" | "end";
	/** The highlight's color in the link (PDF++ shows it in that color too). */
	withColor: boolean;
}

/** "#ffd43b" → "255,212,59" (PDF++'s RGB form); anything else as it is. */
export function colorParam(color: string): string {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
	return m ? [m[1], m[2], m[3]].map((h) => parseInt(h!, 16)).join(",") : color.trim();
}

/** "255,212,59" → "#ffd43b"; a PDF++ color name stays a name (shown by its own colors). */
export function colorFromParam(param: string): string {
	const m = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(param.trim());
	if (!m) return param.trim();
	return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
}

/** Quoted text as one line of a card or bullet: breaks become spaces, no stray brackets of links. */
export function quoteText(text: string): string {
	return text.replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim();
}

/** The link to a place in a book, with the quoted text (a rect: an embed of the area). */
export function placeLink(linktext: string, anchor: Anchor, text: string, color: string | null, style: LinkStyle): string {
	const target = `${linktext}#${anchor}${color && style.withColor ? `&color=${colorParam(color)}` : ""}`;
	if (/(^|&)rect=/.test(anchor)) return `![[${target}|${style.icon}]]`;
	const link = `([[${target}|${style.icon}]])`;
	const quote = quoteText(text);
	return style.position === "end" ? `${quote}${quote ? " " : ""}${link}` : `${link}${quote}`;
}

export interface FoundLink {
	/** The link's target before "#" (as written). */
	target: string;
	anchor: Anchor;
	color: string | null;
	/** Where the whole link is in the text. */
	index: number;
	length: number;
}

const LINK = /!?\[\[([^\]|#]+)#([^\]|]+)(?:\|[^\]]*)?\]\]/g;

/** "page=3&selection=1,2,3,4&color=yellow" → its anchor and color; null when it is no place in a book. */
export function splitSubpath(subpath: string): { anchor: Anchor; color: string | null } | null {
	const params = subpath.replace(/^#/, "").split("&");
	const color = params.find((p) => p.startsWith("color="))?.slice(6) ?? null;
	const rest = params.filter((p) => p && !p.startsWith("color="));
	const anchor = rest.join("&");
	if (!/^(page=\d+&(selection=\d+,\d+,\d+,\d+|rect=-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+)|cfi=\S+)$/.test(anchor)) return null;
	return { anchor, color: color ? colorFromParam(decodeURIComponent(color)) : null };
}

/** The links to places in books in `text` (PDF++ links and ours). */
export function findPlaceLinks(text: string): FoundLink[] {
	const out: FoundLink[] = [];
	for (const m of text.matchAll(LINK)) {
		const parts = splitSubpath(m[2]!);
		if (parts) out.push({ target: m[1]!.trim(), ...parts, index: m.index ?? 0, length: m[0].length });
	}
	return out;
}

/** The page an anchor is on (PDF), or null. */
export function anchorPage(anchor: Anchor): number | null {
	const m = /(?:^|&)page=(\d+)/.exec(anchor);
	return m ? Number(m[1]) : null;
}

/** A PDF text selection: begin item, begin offset, end item, end offset (as PDF++ counts them). */
export function anchorSelection(anchor: Anchor): [number, number, number, number] | null {
	const m = /(?:^|&)selection=(\d+),(\d+),(\d+),(\d+)/.exec(anchor);
	return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
}

/** Whether two PDF text selections share letters (begin and end as anchorSelection gives them). */
type Sel = readonly [number, number, number, number];
export function selectionsOverlap(a: Sel, b: Sel): boolean {
	const before = (x0: number, x1: number, y0: number, y1: number) => x0 < y0 || (x0 === y0 && x1 < y1);
	// a starts before b ends, and b starts before a ends.
	return before(a[0], a[1], b[2], b[3]) && before(b[0], b[1], a[2], a[3]);
}

/** The smallest selection that holds all of these. */
export function selectionUnion(first: Sel, rest: readonly Sel[]): [number, number, number, number] {
	const list = [first, ...rest];
	let [a, b, c, d] = first;
	for (const s of list) {
		if (s[0] < a || (s[0] === a && s[1] < b)) [a, b] = [s[0], s[1]];
		if (s[2] > c || (s[2] === c && s[3] > d)) [c, d] = [s[2], s[3]];
	}
	return [a, b, c, d];
}

/** A PDF area in PDF units (left, bottom, right, top). */
export function anchorRect(anchor: Anchor): [number, number, number, number] | null {
	const m = /(?:^|&)rect=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)/.exec(anchor);
	return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
}

export function anchorCfi(anchor: Anchor): string | null {
	const m = /^cfi=(\S+)$/.exec(anchor);
	return m ? m[1]! : null;
}

/** A square on an arrow's way (PDF units): "page=N&relay=x,y". Never a link. */
export function anchorRelay(anchor: Anchor): [number, number] | null {
	const m = /(?:^|&)relay=(-?[\d.]+),(-?[\d.]+)/.exec(anchor);
	return m ? [Number(m[1]), Number(m[2])] : null;
}
