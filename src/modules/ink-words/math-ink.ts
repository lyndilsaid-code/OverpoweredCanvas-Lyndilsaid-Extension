/** Handwriting as a formula or as a table: which strokes make it, and what it says. */
import signs from "../../assets/math/signs.bin";
import { shownAs, type MathNode } from "../../geometry/math";
import { boundsOf, bySense, findSigns, openModel, usualSize, type Bounds, type Flat, type Sign, type SignModel } from "./math-signs";
import { readTree, rowsOf, table } from "./math-tree";

let model: SignModel | null = null;
const theModel = (): SignModel => (model ??= openModel(Uint8Array.from(atob(signs), (c) => c.charCodeAt(0))));

export interface ReadMath {
	node: MathNode;
	signs: Sign[];
}
/** Reads strokes (in the order they were written) as a formula; null when there is nothing. */
export function readMath(strokes: readonly Flat[], using: SignModel = theModel()): ReadMath | null {
	const ink = strokes.filter((s) => s.length >= 2);
	// A whole page is no formula, and would keep the device busy.
	if (!ink.length || ink.length > 400) return null;
	const found = findSigns(using, ink);
	bySense(using, found);
	return { node: readTree(found), signs: found };
}

const NAMES = /sin|cos|tan|cot|log|ln|exp|lim|max|min|sup|inf|det|dim|mod|gcd|arg/g;
const TELLS = new Set("= < > \\le \\ge \\ne \\approx \\equiv \\sum \\int \\prod \\sqrt + \\times \\div \\pm \\infty \\partial \\rightarrow \\in \\cdot".split(" "));

/** Whether writing is a formula rather than words. `said`: what it reads as in a language, when something read it. */
export function isMath(m: ReadMath, said = ""): boolean {
	const words = (said.toLowerCase().replace(NAMES, " ").match(/\p{L}{3,}/gu) ?? []).length;
	if (words > 1 || (words === 1 && said.trim().split(/\s+/).length === 1 && !/[=+<>\d]/.test(said))) return false;
	let [built, tells] = [false, 0];
	const walk = (n: MathNode): void => {
		if (n.k === "sym") tells += TELLS.has(n.t) ? 1 : 0;
		else if (n.k === "row") n.c.forEach(walk);
		else {
			if (n.k !== "acc" && n.k !== "scr") built = true;
			if (n.k === "scr" && n.sup && m.signs.length < 12) tells++;
			for (const c of n.k === "frac" ? [n.n, n.d] : n.k === "mat" ? n.rows.flat() : n.k === "scr" ? [n.b, n.sup, n.sub] : [n.b]) if (c) walk(c);
		}
	};
	walk(m.node);
	const sure = m.signs.reduce((a, s) => a + s.may[0]!.p / s.strokes.length, 0) / m.signs.length;
	if (!built && !tells) return false;
	if (said) return true;
	// Nobody read it as words: letters in a row are words.
	const run = m.signs.map((s) => (/^[a-zA-Z]$/.test(s.t) ? s.t : " ")).join("").replace(NAMES, " ");
	const letters = (run.match(/[a-zA-Z]{4,}/g) ?? []).join("").length;
	return sure > -0.8 && letters < m.signs.length * 0.4;
}

/** The strokes that stand together with one: close beside it, or closer above and below. */
export function nearTo(boxes: readonly Bounds[], one: number): number[] {
	const first = boxes[one];
	if (!first) return [];
	// A fraction's line is flat: what is around it, as far as it is wide, tells the size of the writing.
	const far = Math.max((first.y1 - first.y0) * 2, first.x1 - first.x0);
	const beside = boxes.filter((b) => b.y0 < first.y1 + far && b.y1 > first.y0 - far);
	const ref = usualSize(beside);
	const found = new Set([one]);
	// A set grows while it is gone through.
	for (const n of found) {
		const a = boxes[n]!;
		boxes.forEach((b, i) => {
			if (!found.has(i) && Math.max(a.x0 - b.x1, b.x0 - a.x1) < ref * 1.8 && Math.max(a.y0 - b.y1, b.y0 - a.y1) < ref * 0.7) found.add(i);
		});
	}
	return [...found].sort((a, b) => a - b);
}

/** The cells of a table written by hand, as the strokes in each; null when it has not at least two rows and two columns. Lines drawn between the cells belong to none. */
export function cellsOf(strokes: readonly Flat[]): number[][][] | null {
	const boxes = strokes.map((s, i) => ({ ...boundsOf([s]), i }));
	if (boxes.length < 4) return null;
	const all = boundsOf(strokes);
	const [w, h] = [all.x1 - all.x0, all.y1 - all.y0];
	const wide = (b: Bounds) => b.x1 - b.x0;
	const tall = (b: Bounds) => b.y1 - b.y0;
	const rule = (b: Bounds) => (wide(b) > w * 0.5 && (tall(b) < wide(b) * 0.12 || tall(b) > h * 0.7)) || (tall(b) > h * 0.5 && wide(b) < tall(b) * 0.12 && h > usualSize(boxes) * 2);
	const ink = boxes.filter((b) => !rule(b));
	if (ink.length < 4) return null;
	const ref = usualSize(ink);
	const rows = rowsOf(ink, ref);
	if (!rows) return null;
	// Columns drawn as lines part the cells where they stand.
	const posts = boxes.filter((b) => rule(b) && tall(b) > wide(b) && b.x0 > all.x0 + w * 0.05 && b.x1 < all.x1 - w * 0.05).map((b) => (b.x0 + b.x1) / 2).sort((a, b) => a - b);
	const cells = posts.length
		? rows.map((r) => Array.from({ length: posts.length + 1 }, (_, c) => r.filter((b) => (b.x0 + b.x1) / 2 > (posts[c - 1] ?? -Infinity) && (b.x0 + b.x1) / 2 <= (posts[c] ?? Infinity))))
		: table(rows, ref, 1);
	if ((cells[0]?.length ?? 0) < 2) return null;
	return cells.map((r) => r.map((c) => c.map((b) => b.i).sort((a, b) => a - b)));
}

/** A table as a formula's tree: each cell is what it says, or a formula of its own. */
export const tableNode = (cells: readonly (readonly (string | MathNode)[])[]): MathNode => ({
	k: "mat",
	l: "",
	r: "",
	ruled: true,
	rows: cells.map((r) => r.map((c): MathNode => (typeof c === "string" ? { k: "sym", t: c.replace(/[\\{}&]/g, " ").trim() || " ", up: true } : c))),
});

/** A table's cells as text, to be corrected by hand. */
export const cellText = (n: MathNode): string => (n.k === "sym" ? (n.up ? n.t.trim() : shownAs(n.t)) : "");
