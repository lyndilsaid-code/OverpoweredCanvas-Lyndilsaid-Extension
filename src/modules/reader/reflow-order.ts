/**
 * What the PDF itself says about its text (Lyndilsaid Extension, 31 Dec): the structure tags, when
 * there are any and they can be trusted, and the order of two columns written line by line across
 * the page. Items keep their numbers whatever is read here.
 */
import type { FlowItem } from "./reflow";

/** The paragraph an item is in, as the PDF's tags say: its number, and the level of a heading. */
export interface FlowTag {
	block: number;
	/** 1-6 for a heading, 0 for anything else. */
	head: number;
	/** A point of a list. */
	point: boolean;
}

export interface TagNode {
	role?: string;
	type?: string;
	id?: string;
	children?: TagNode[];
}

/** What `getTextContent({ includeMarkedContent: true })` gives: words, and where tagged parts begin and end. */
export interface MarkedItem {
	str?: string;
	type?: string;
	id?: string;
}

const BLOCK = /^(P|H[1-6]?|LI|LBody|Lbl|TD|TH|Caption|BlockQuote|Note|Title|TOCI|BibEntry|Code|Formula|Figure|Index)$/;
/** Longest paragraph believed, in letters: a whole page in one tag says nothing. */
const LONGEST = 3500;

/**
 * The tag of each item (by its number), or null when the page has none worth believing. The two
 * readings of the page may cut its words differently, so they are matched letter by letter.
 */
export function tagsOf(items: readonly FlowItem[], marked: readonly MarkedItem[], tree: TagNode | null | undefined): Map<number, FlowTag> | null {
	if (!tree) return null;
	const byId = new Map<string, FlowTag>();
	let count = 0;
	const walk = (node: TagNode, mine: FlowTag | null): void => {
		if (node.type === "content") {
			if (node.id && mine) byId.set(node.id, mine);
			return;
		}
		const role = node.role ?? "";
		let tag = mine;
		if (BLOCK.test(role)) {
			const head = role === "H" || role === "Title" ? 1 : /^H[1-6]$/.test(role) ? Number(role[1]) : 0;
			// A point's label, body and plain paragraph are the point itself.
			if (mine?.point && !head && /^(P|LBody|Lbl)$/.test(role)) tag = mine;
			else tag = { block: count++, head, point: role === "LI" };
		} else if (role === "L") tag = null;
		for (const c of node.children ?? []) walk(c, tag);
	};
	walk(tree, null);
	if (!byId.size) return null;

	const bare = (s: string) => s.replace(/\s+/g, "");
	const letters: { n: number; tag: FlowTag | null }[] = [];
	const open: (FlowTag | null)[] = [];
	let all = "";
	for (const m of marked) {
		if (m.type === "beginMarkedContentProps") open.push((m.id && byId.get(m.id)) || open.at(-1) || null);
		else if (m.type === "beginMarkedContent") open.push(open.at(-1) ?? null);
		else if (m.type === "endMarkedContent") open.pop();
		else if (m.str) {
			const s = bare(m.str);
			if (!s) continue;
			all += s;
			letters.push({ n: s.length, tag: open.at(-1) ?? null });
		}
	}
	const out = new Map<number, FlowTag>();
	const size = new Map<number, number>();
	const rows = new Map<number, Set<number>>();
	let [at, run, used, tagged] = [0, 0, 0, 0];
	for (const it of items) {
		const s = bare(it.str);
		if (!s) continue;
		// (Words read from pictures come after all the page's own.)
		if (at >= all.length) break;
		if (all.slice(at, at + s.length) !== s) return null;
		while (run < letters.length - 1 && at >= used + letters[run]!.n) used += letters[run++]!.n;
		const tag = letters[run]!.tag;
		at += s.length;
		if (!tag) continue;
		out.set(it.i, tag);
		tagged += s.length;
		size.set(tag.block, (size.get(tag.block) ?? 0) + s.length);
		rows.set(tag.block, (rows.get(tag.block) ?? new Set()).add(Math.round(it.y / 3)));
	}
	if (at !== all.length || tagged < at * 0.7) return null;
	if ([...size.values()].some((n) => n > LONGEST)) return null;
	// Every line a paragraph of its own: made by a converter that did not know.
	const lines = new Set(items.filter((it) => it.str.trim()).map((it) => Math.round(it.y / 3))).size;
	if (lines > 8 && ![...rows.values()].some((r) => r.size > 1)) return null;
	return out;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/g;

/**
 * Two columns written line by line across the page (left, right, left, right…) are read one after
 * the other; what goes over both parts them. Any other page keeps the order it is written in,
 * which is nearly always the right one.
 */
export function inOrder(items: readonly FlowItem[], width: number, body: number): FlowItem[] {
	const words = items.filter((it) => it.str.trim() && !it.turned);
	if (words.length < 12) return [...items];
	// Pieces of lines, as they are written: a wide gap on the same baseline parts them.
	interface Piece { items: FlowItem[]; x: number; r: number; y: number; n: number }
	const pieces: Piece[] = [];
	let ground: FlowItem[] = [];
	for (const it of items) {
		const last = pieces.at(-1);
		if (!it.str.trim() || it.turned) {
			(last?.items ?? ground).push(it);
			continue;
		}
		if (last && Math.abs(it.y - last.y) <= body * 0.45 && it.x >= last.r - body * 0.3 && it.x - last.r < body * 1.1) {
			last.items.push(it);
			last.r = Math.max(last.r, it.x + it.w);
			last.n += it.str.length;
		} else {
			pieces.push({ items: [...ground, it], x: it.x, r: it.x + it.w, y: it.y, n: it.str.length });
			ground = [];
		}
	}
	const gutter = (a: Piece, b: Piece): boolean => Math.abs(a.y - b.y) <= body * 0.45 && b.x - a.r >= body * 0.9;
	// Where the two sides part: the middle of what most of the pairs leave free.
	const pairs: { from: number; to: number; a: Piece; b: Piece }[] = [];
	for (let k = 1; k < pieces.length; k++) {
		const [p, q] = [pieces[k - 1]!, pieces[k]!];
		const [a, b] = p.x < q.x ? [p, q] : [q, p];
		if (gutter(a, b)) pairs.push({ from: a.r, to: b.x, a, b });
	}
	if (pairs.length < 5) return [...items];
	// The right column begins at the same place again and again.
	const starts = new Map<number, number>();
	for (const p of pairs) starts.set(Math.round(p.to / 4), (starts.get(Math.round(p.to / 4)) ?? 0) + 1);
	const [start] = [...starts].reduce((a, b) => (b[1] > a[1] ? b : a));
	const at = start * 4 - body * 0.4;
	if (at < width * 0.3 || at > width * 0.7) return [...items];
	const side = (p: Piece): -1 | 0 | 1 => (p.r <= at + body * 0.2 ? -1 : p.x >= at - body * 0.2 ? 1 : 0);
	const cut = pairs.filter((p) => side(p.a) === -1 && side(p.b) === 1);
	// Prose fills its column, a table's cells do not.
	const long = cut.filter((p) => p.a.n >= 22 && p.b.n >= 22).length;
	if (cut.length < 5 || long < cut.length * 0.6 || pieces.filter((p) => !side(p)).length > cut.length) return [...items];
	const said = words.map((it) => it.str).join("");
	const first = (said.match(RTL)?.length ?? 0) > said.length / 2 ? 1 : -1;
	const out: Piece[] = [];
	let band: Piece[] = [];
	const flush = (): void => {
		out.push(...band.filter((p) => side(p) === first), ...band.filter((p) => side(p) !== first));
		band = [];
	};
	for (const p of pieces) {
		if (side(p)) band.push(p);
		else {
			flush();
			out.push(p);
		}
	}
	flush();
	return [...out.flatMap((p) => p.items), ...ground];
}
