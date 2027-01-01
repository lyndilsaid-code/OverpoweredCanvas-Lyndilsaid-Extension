/**
 * From signs on paper to a formula: what stands over a line is a fraction, what sits high is a
 * power, what is inside a root's arm is its root, rows between tall brackets are a matrix.
 */
import type { MathNode } from "../../geometry/math";
import type { Bounds } from "./math-signs";

export interface Placed extends Bounds {
	t: string;
}
/** A sign, or a part already understood, standing on a line. */
interface Atom extends Bounds {
	t: string;
	node: MathNode;
	/** The middle of its line (where a minus would be). */
	mid: number;
	/** The size of its writing; 0: it says nothing of it. */
	em: number;
}

const SMALL = new Set("a c e m n o r s u v w x z \\alpha \\epsilon \\iota \\kappa \\nu \\omega \\pi \\sigma \\tau \\infty \\upsilon \\varepsilon \\vee \\wedge".split(" "));
const DEEP = new Set("g p q y \\gamma \\eta \\mu \\rho \\chi \\varphi".split(" "));
const BOTH = new Set("j \\beta \\zeta \\xi \\phi \\psi".split(" "));
const MIDDLE = new Set("- = + \\pm \\mp \\times \\cdot \\div \\rightarrow \\leftarrow \\Rightarrow \\Leftrightarrow \\leftrightarrow \\mapsto \\equiv \\approx \\sim \\simeq \\cong < > \\le \\ge \\ne \\in \\notin \\subset \\subseteq \\cup \\cap \\oplus \\otimes \\circ : * \\propto \\ll \\gg ~".split(" "));
const BRACKETS = new Set(["(", ")", "[", "]", "|", "\\{", "\\}", "\\langle", "\\rangle", "\\lfloor", "\\rfloor", "\\lceil", "\\rceil", "/", "\\|"]);
const LARGE = new Set(["\\sum", "\\prod", "\\int", "\\oint", "\\iint"]);
const OPEN: Record<string, string[]> = { "(": [")"], "[": ["]"], "\\{": ["\\}"], "|": ["|"], "\\|": ["\\|"] };
const ACCENTS: Record<string, string> = { "\\hat": "^", "\\vec": ">", "\\tilde": "~", "\\dot": "." };

/** Measured on formulas written by many people (tools/math). */
export const SHAPE = { sup: 0.413, sub: 0.378, small: -0.486, dSame: 0.198, dScript: 0.13, rSame: 0.383, rScript: 0.336, script: 0.628, pop: 0.119, odd: 4.3, digit: 4.03, d: 3.97, dot: 0.727, bulk: 0.883, plus: 0.25, rBulk: 0.601, climb: 0.343, aMid: 0.58, aEm: 1.5, gMid: 0.3, gEm: 1.05, jMid: 0.45, jEm: 0.85, iMid: 0.4, iEm: 1.1, tMid: 0.45, tEm: 1, reach: 0.6, half: 4, after: 4, bar: 2, bracket: 1.25, rowSize: 0.4, rowGap: 0 };

const cx = (b: Bounds) => (b.x0 + b.x1) / 2;
const cy = (b: Bounds) => (b.y0 + b.y1) / 2;
const wide = (b: Bounds) => b.x1 - b.x0;
const tall = (b: Bounds) => b.y1 - b.y0;
const around = (list: readonly Bounds[]): Bounds => ({ x0: Math.min(...list.map((b) => b.x0)), y0: Math.min(...list.map((b) => b.y0)), x1: Math.max(...list.map((b) => b.x1)), y1: Math.max(...list.map((b) => b.y1)) });
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

/** An atom for a sign: where its line's middle is, and how large it is written. */
function atom(s: Placed): Atom {
	const h = tall(s);
	const base = { ...s, node: { k: "sym", t: s.t } as MathNode };
	if (MIDDLE.has(s.t)) return { ...base, mid: cy(s), em: 0 };
	if (BRACKETS.has(s.t) || LARGE.has(s.t)) return { ...base, mid: cy(s), em: 0 };
	if (s.t === "," || s.t === ".") return { ...base, mid: s.y0 - h * 0.2, em: 0 };
	if (s.t === "\\prime") return { ...base, mid: cy(s), em: h };
	const S = SHAPE;
	if (SMALL.has(s.t)) return { ...base, mid: s.y1 - h * S.aMid, em: Math.max(h, wide(s) * 0.5) * S.aEm };
	if (DEEP.has(s.t)) return { ...base, mid: s.y0 + h * S.gMid, em: h * S.gEm };
	if (BOTH.has(s.t)) return { ...base, mid: s.y0 + h * S.jMid, em: h * S.jEm };
	if (s.t === "i") return { ...base, mid: s.y1 - h * S.iMid, em: h * S.iEm };
	return { ...base, mid: s.y1 - h * S.tMid, em: h * S.tEm };
}

export function readTree(signs: readonly Placed[]): MathNode {
	const ref = median(signs.filter((s) => !MIDDLE.has(s.t)).map((s) => Math.max(tall(s), wide(s)))) || Math.max(1, ...signs.map(wide));
	return region(signs.map(atom), ref);
}

const row = (c: MathNode[]): MathNode => (c.length === 1 ? c[0]! : { k: "row", c });

function region(atoms: Atom[], ref: number): MathNode {
	let list = atoms;
	// The widest thing that holds others first: what it holds is a formula of its own.
	for (let guard = 0; guard < 200; guard++) {
		const next = hold(list, ref);
		if (!next) break;
		list = next;
	}
	return line(limits(accents(list, ref), ref), ref);
}

function hold(list: readonly Atom[], ref: number): Atom[] | null {
	type Found = { size: number; used: Set<Atom>; made: Atom };
	let best: Found | null = null;
	const offer = (size: number, used: Atom[], make: () => Omit<Atom, "t">) => {
		if (best && best.size >= size) return;
		best = { size, used: new Set(used), made: { t: "", ...make() } };
	};
	for (const s of list) {
		if (s.node.k !== "sym") continue;
		if (s.t === "\\sqrt") {
			const inside = list.filter((a) => a !== s && cx(a) > s.x0 + Math.min(wide(s) * 0.12, ref * 0.3) && cx(a) < s.x1 + ref * 0.15 && cy(a) > s.y0 - ref * 0.1 && cy(a) < s.y1 + ref * 0.25);
			if (!inside.length) {
				// A root without an arm holds the sign right after it.
				const next = list.filter((a) => a !== s && a.x0 > cx(s) && a.x0 < s.x1 + ref * 0.6 && cy(a) > s.y0 && cy(a) < s.y1).sort((a, b) => a.x0 - b.x0)[0];
				if (next) inside.push(next);
			}
			offer(wide(s), [s, ...inside], () => {
				const b = around([s, ...inside]);
				const body = inside.filter((a) => a.em);
				return { ...b, node: { k: "sqrt", b: region(inside, ref) }, mid: body.length ? median(body.map((a) => a.mid)) : cy(b), em: body.length ? Math.max(...body.map((a) => a.em)) : 0 };
			});
		} else if (s.t === "-") {
			const d = Math.min(wide(s) * 0.12, ref * 0.3);
			const over = list.filter((a) => a !== s && cx(a) > s.x0 - d && cx(a) < s.x1 + d);
			const up = over.filter((a) => cy(a) < cy(s) && a.y1 < cy(s) + tall(a) * 0.35);
			const down = over.filter((a) => cy(a) > cy(s) && a.y0 > cy(s) - tall(a) * 0.35);
			if (up.length && down.length) {
				// A short line: what goes on beside, clear of the line's own height, is in the fraction too.
				for (const [side, far] of [[up, (a: Atom) => a.y1 < cy(s) + tall(a) * 0.1], [down, (a: Atom) => a.y0 > cy(s) - tall(a) * 0.1]] as const)
					for (let grown = true; grown; ) {
						const b = around(side);
						const a = list.find((v) => v !== s && !side.includes(v) && v.em > 0 && far(v) && Math.max(v.x0 - b.x1, b.x0 - v.x1) < ref * SHAPE.reach && v.y0 < b.y1 && v.y1 > b.y0 && v.x0 < s.x1 + ref * 0.5 && v.x1 > s.x0 - ref * 0.5);
						grown = !!a;
						if (a) side.push(a);
					}
			}
			if (!up.length || !down.length || !up.some(solid) || !down.some(solid)) continue;
			const reach = Math.max(ref * 1.3, wide(s) * 0.5);
			if (cy(s) - Math.max(...up.map((a) => a.y1)) > reach || Math.min(...down.map((a) => a.y0)) - cy(s) > reach) continue;
			offer(wide(s), [s, ...up, ...down], () => ({ ...around([s, ...up, ...down]), node: { k: "frac", n: region(up, ref), d: region(down, ref) }, mid: cy(s), em: 0 }));
		} else if (OPEN[s.t] && tall(s) > ref * SHAPE.bracket) {
			const after = list.filter((a) => a !== s && cx(a) > cx(s) && cy(a) > s.y0 - ref * 0.3 && cy(a) < s.y1 + ref * 0.3).sort((a, b) => a.x0 - b.x0);
			const shut = after.find((a) => a.node.k === "sym" && OPEN[s.t]!.includes(a.t) && tall(a) > tall(s) * 0.55);
			const inside = shut ? after.filter((a) => a !== shut && cx(a) < cx(shut)) : s.t === "\\{" ? after : [];
			const rows = inside.length ? rowsOf(inside, ref) : null;
			if (!rows) continue;
			const all = [s, ...inside, ...(shut ? [shut] : [])];
			offer(wide(around(all)), all, () => {
				const b = around(all);
				return { ...b, node: { k: "mat", rows: table(rows, ref, shut ? 0.55 : 1.6).map((r) => r.map((c) => region(c, ref))), l: s.t, r: shut?.t ?? "" }, mid: cy(b), em: 0 };
			});
		}
	}
	const found = best as Found | null;
	return found ? [...list.filter((a) => !found.used.has(a)), found.made] : null;
}

const solid = (a: Atom) => a.node.k !== "sym" || !(a.t === "." || a.t === "," || a.t === "\\cdot" || a.t in ACCENTS);

/** Rows of a matrix, when what is between two brackets stands in rows; else null. */
export function rowsOf<T extends Bounds & { t?: string }>(inside: readonly T[], ref: number): T[][] | null {
	const all = around(inside);
	// A fraction, or a sum with its limits, also stands in rows.
	if (inside.some((a) => (a.t === "-" && wide(a) > wide(all) * 0.55 && inside.some((b) => cy(b) < cy(a) - ref * 0.2) && inside.some((b) => cy(b) > cy(a) + ref * 0.2)) || LARGE.has(a.t ?? ""))) return null;
	const sorted = [...inside].sort((a, b) => cy(a) - cy(b));
	const rows: { y0: number; y1: number; list: T[] }[] = [];
	// Tall signs make the rows; small ones (powers, dots) go to the nearest.
	const usual = median(inside.map(tall));
	for (const a of sorted.filter((v) => tall(v) >= usual * 0.55)) {
		const core = { y0: cy(a) - tall(a) * 0.25, y1: cy(a) + tall(a) * 0.25 };
		const r = rows[rows.length - 1];
		if (r && core.y0 < r.y1) {
			r.y1 = Math.max(r.y1, core.y1);
			r.list.push(a);
		} else rows.push({ ...core, list: [a] });
	}
	// Powers and commas beside a line are no rows of their own.
	if (rows.length < 2 || rows.some((r) => r.list.every((a) => a.t === "," || a.t === "." || a.t === "-"))) return null;
	if (rows.some((r, i) => i > 0 && around(r.list).y0 - around(rows[i - 1]!.list).y1 < ref * SHAPE.rowGap)) return null;
	for (const a of sorted) {
		if (tall(a) >= usual * 0.55) continue;
		const far = (r: { y0: number; y1: number }) => Math.max(0, r.y0 - cy(a), cy(a) - r.y1);
		rows.reduce((p, r) => (far(r) < far(p) ? r : p)).list.push(a);
	}
	// A row of powers alone is no row.
	const sizes = rows.map((r) => median(r.list.map(tall)));
	return Math.min(...sizes) > Math.max(...sizes) * SHAPE.rowSize ? rows.map((r) => r.list) : null;
}

/** Each row's cells: columns are parted by gaps that go through every row. */
export function table<T extends Bounds>(rows: readonly (readonly T[])[], ref: number, gap = 0.55): T[][][] {
	const all = rows.flat().sort((a, b) => a.x0 - b.x0);
	const cuts: number[] = [];
	let end = all[0]!.x1;
	for (const a of all) {
		if (a.x0 - end > ref * gap) cuts.push((a.x0 + end) / 2);
		end = Math.max(end, a.x1);
	}
	return rows.map((r) => Array.from({ length: cuts.length + 1 }, (_, i) => r.filter((a) => cx(a) > (cuts[i - 1] ?? -Infinity) && cx(a) <= (cuts[i] ?? Infinity))));
}

/** Hats, arrows and lines over a letter. */
function accents(list: readonly Atom[], ref: number): Atom[] {
	let out = [...list];
	for (const s of [...list].sort((a, b) => wide(a) - wide(b))) {
		const mark = s.node.k === "sym" ? (ACCENTS[s.t] ?? (s.t === "-" ? "-" : s.t === "\\rightarrow" ? ">" : undefined)) : undefined;
		if (!mark || !out.includes(s)) continue;
		const d = mark === "-" ? ref * 0.15 : Math.max(ref * 0.2, wide(s) * 0.2);
		const line = mark === "-" || mark === ">";
		const over = (a: Atom) => (line ? cx(a) > s.x0 - d && cx(a) < s.x1 + d : Math.min(a.x1, s.x1 + ref * 0.3) > Math.max(a.x0, s.x0 - ref * 0.3));
		const under = out.filter((a) => a !== s && over(a) && cy(a) > cy(s) && a.y0 > cy(s) - tall(a) * 0.5 && a.y0 - s.y1 < ref * 0.9 && solid(a) && !MIDDLE.has(a.t) && !LARGE.has(a.t));
		if (!under.length) continue;
		const on = line ? under : [under.reduce((a, b) => (Math.abs(cx(a) - cx(s)) < Math.abs(cx(b) - cx(s)) ? a : b))];
		const body = on.filter((a) => a.em);
		out = out.filter((a) => a !== s && !on.includes(a));
		out.push({ ...around(on), t: "", node: { k: "acc", a: mark, b: region(on, ref) }, mid: median((body.length ? body : on).map((a) => a.mid)), em: body.length ? Math.max(...body.map((a) => a.em)) : 0 });
	}
	return out;
}

/** What stands over and under a sum (and the like) are its limits. */
function limits(list: readonly Atom[], ref: number): Atom[] {
	let out = [...list];
	for (const s of list) {
		if (s.node.k !== "sym" || !LARGE.has(s.t) || !out.includes(s)) continue;
		const pick = (side: 1 | -1): Atom[] => {
			const there = out.filter((a) => a !== s && !LARGE.has(a.t) && (side > 0 ? cy(a) > s.y1 - tall(s) * 0.08 && a.y0 > cy(s) : cy(a) < s.y0 + tall(s) * 0.08 && a.y1 < cy(s)));
			const got = there.filter((a) => cx(a) > s.x0 - wide(s) * 0.25 && cx(a) < s.x1 + wide(s) * 0.25);
			if (!got.length) return [];
			// And what goes on with them on the same line.
			for (let grown = true; grown; ) {
				grown = false;
				const b = around(got);
				for (const a of there)
					if (!got.includes(a) && Math.max(a.x0 - b.x1, b.x0 - a.x1) < ref * 0.35 && a.y0 < b.y1 && a.y1 > b.y0) {
						got.push(a);
						grown = true;
						break;
					}
			}
			return got;
		};
		const [sup, sub] = [pick(-1), pick(1)];
		if (!sup.length && !sub.length) continue;
		out = out.filter((a) => a !== s && !sup.includes(a) && !sub.includes(a));
		out.push({ ...s, t: "", x0: Math.min(s.x0, ...[...sup, ...sub].map((a) => a.x0)), x1: s.x1, node: { k: "scr", b: s.node, ...(sup.length ? { sup: region(sup, ref) } : {}), ...(sub.length ? { sub: region(sub, ref) } : {}) } });
	}
	return out;
}

const CLOSED: Record<string, string> = { ")": "(", "]": "[", "\\}": "\\{", "\\rangle": "\\langle" };
const RELATION = new Set("= < > \\le \\ge \\ne \\equiv \\approx \\rightarrow \\Rightarrow \\in \\sim".split(" "));
/** Whether a bracket was opened on this line and not shut yet. */
const waits = (l: Level, t: string): boolean => {
	let n = 0;
	for (const { a } of l.atoms) n += a.t === t ? 1 : CLOSED[a.t] === t ? -1 : 0;
	return n > 0;
};

/** A digit right after a letter: an index far more often than a factor. */
const follows = (last: { a: Atom; sup?: Level; sub?: Level }, a: Atom): boolean => /^\d$/.test(a.t) && !last.sub && !last.sup && (last.a.node.k === "acc" || /^([a-zA-Z]|\\(alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|nu|xi|rho|sigma|tau|phi|varphi|psi|omega|Gamma|Delta|Lambda|Sigma|Phi|Psi|Omega))$/.test(last.a.t));

interface Level {
	atoms: { a: Atom; sup?: Level; sub?: Level }[];
	mid: number;
	em: number;
}

/** Signs along a line, with what sits higher (powers) and lower (indices). */
function line(list: readonly Atom[], ref: number): MathNode {
	const sorted = [...list].sort((a, b) => a.x0 + wide(a) * 0.25 - (b.x0 + wide(b) * 0.25));
	if (!sorted.length) return { k: "row", c: [] };
	const S = SHAPE;
	const main: Level = { atoms: [], mid: 0, em: 0 };
	let open: Level[] = [main];
	const put = (l: Level, a: Atom) => {
		l.atoms.push({ a });
		// The line may climb: where it is now, more than where it began.
		const sure = a.em > 0 || MIDDLE.has(a.t) || a.node.k === "frac";
		l.mid = l.atoms.length === 1 ? a.mid : sure ? l.mid * (1 - SHAPE.climb) + a.mid * SHAPE.climb : l.mid;
		if (a.em) l.em = l.em ? l.em * 0.6 + a.em * 0.4 : a.em;
	};
	for (const a of sorted) {
		const shut = CLOSED[a.t];
		if (!main.atoms.length) {
			put(main, a);
			continue;
		}
		let best: { cost: number; go: () => void } | null = null;
		const offer = (cost: number, go: () => void) => {
			if (!best || cost < best.cost) best = { cost, go };
		};
		open.forEach((l, depth) => {
			const em = l.em || ref;
			const d = (l.mid - a.mid) / em;
			const r = a.em ? Math.log(a.em / em) : null;
			const big = BRACKETS.has(a.t) || a.node.k !== "sym" || LARGE.has(a.t);
			// Something without a size of its own still shows whether it is small.
			const bulk = a.em ? null : a.t === "," || a.t === "." ? null : Math.log(Math.max(tall(a), MIDDLE.has(a.t) ? wide(a) : 0, em * 0.05) / em / (MIDDLE.has(a.t) ? S.plus : S.bulk));
			const point = a.t === "," || a.t === ".";
			if (point) {
				// Commas and dots stand on the line of their level.
				const off = (l.mid + S.dot * em - (a.t === "," ? a.y0 : a.y1)) / em;
				offer((off / (S.dSame * 1.3)) ** 2 + (open.length - 1 - depth) * S.pop, () => {
					open = open.slice(0, depth + 1);
					put(l, a);
				});
				return;
			}
			const same = (d / (S.dSame * (big ? 1.5 : 1))) ** 2 + (r !== null ? (r / S.rSame) ** 2 : bulk !== null ? (Math.min(0, bulk) / S.rBulk) ** 2 * 0.5 : 0) + (open.length - 1 - depth) * S.pop + (shut ? (waits(l, shut) ? 0 : S.odd) : 0) + (follows(l.atoms[l.atoms.length - 1]!, a) ? S.after : 0) + (l.atoms[l.atoms.length - 1]!.a.node.k === "acc" && a.node.k === "sym" && /^[a-z]$|^\\[a-z]{2,}$/.test(a.t) && !MIDDLE.has(a.t) ? S.bar : 0);
			offer(same, () => {
				open = open.slice(0, depth + 1);
				put(l, a);
			});
			const last = l.atoms[l.atoms.length - 1]!;
			if (last.a.node.k === "sym" && (MIDDLE.has(last.a.t) || last.a.t === "," || last.a.t === "(" || last.a.t === "[" || last.a.t === "/")) return;
			const plain = last.a.node.k === "sym" || last.a.node.k === "acc";
			const own = last.a.em || (plain ? em : Math.max(em, tall(last.a) * 0.8));
			// Seen from the sign it hangs on, when that one is tall.
			const high = plain && last.a.t !== ")" ? (last.a.mid - a.mid) / own : Math.max((l.mid - a.mid) / em - Math.max(0, (tall(last.a) - em) / 2 / em), (l.mid - a.mid) / own);
			const low = plain ? (last.a.mid - a.mid) / own : Math.min((l.mid - a.mid) / em + Math.max(0, (tall(last.a) - em) / 2 / em), (l.mid - a.mid) / own);
			const size = r !== null ? ((r - S.small) / S.rScript) ** 2 : bulk !== null && a.node.k !== "frac" ? (Math.max(0, bulk - S.small) / S.rBulk) ** 2 : 0.5;
			const start = (kind: "sup" | "sub") => () => {
				const level: Level = { atoms: [], mid: 0, em: 0 };
				last[kind] = level;
				open = [...open.slice(0, depth + 1), level];
				put(level, a);
			};
			// A power seldom begins with an equals sign, and never with a closing bracket.
			const odd = (RELATION.has(a.t) ? S.odd : 0) + (shut ? S.odd * 3 : 0) + (a.t === "," ? S.odd : 0);
			const base = last.a.node.k === "sym" ? last.a.t : "";
			const dx = base === "d" || base === "\\partial" ? S.d : 0;
			const digit = /^\d$/.test(base) ? S.digit : 0;
			// What goes on after an integral is as tall as it; its limits stay in their own half.
			const core = last.a.node.k === "scr" ? last.a.node.b : last.a.node;
			const large = core.k === "sym" && LARGE.has(core.t);
			// Two fractions beside each other are on one line, however they lean.
			const pair = last.a.node.k === "frac" && a.node.k === "frac" ? S.odd * 2 : 0;
			const far = odd + dx + pair + Math.max(0, (a.x0 - last.a.x1) / em - 0.5) * 2;
			if (!last.sup) offer((Math.min(0, high - S.sup) / S.dScript) ** 2 + (Math.max(0, high - S.sup) / (S.dScript * 2)) ** 2 + size + S.script + far + (large && a.y1 > last.a.mid ? S.half : 0), start("sup"));
			if (!last.sub && a.t !== "\\prime") offer((Math.max(0, low + S.sub) / S.dScript) ** 2 + (Math.min(0, low + S.sub) / (S.dScript * 2)) ** 2 + size + S.script + far + digit + (large && a.y0 < last.a.mid ? S.half : 0), start("sub"));
		});
		best!.go();
	}
	const build = (l: Level): MathNode =>
		row(
			l.atoms.map(({ a, sup, sub }) => {
				if (!sup && !sub) return a.node;
				const own = a.node.k === "scr" ? a.node : { k: "scr" as const, b: a.node };
				return { ...own, ...(sup ? { sup: own.sup ? row([own.sup, build(sup)]) : build(sup) } : {}), ...(sub ? { sub: own.sub ? row([own.sub, build(sub)]) : build(sub) } : {}) };
			}),
		);
	return build(main);
}
