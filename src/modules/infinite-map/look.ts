/**
 * How the infinite map tells families apart (29 Dec): colors, dashes and thickness of the cards by
 * mother, branch, generation or tag, and an area round the cards of one mother. Only in the map:
 * nothing is written on the cards. Pure (no DOM), so it is tested alone.
 */
import { TABLE_PALETTES, type TablePalette } from "./indent-table";

export const LOOK_PAINTS = ["none", "mother", "branch", "level", "tag"] as const;
export const LOOK_ONS = ["border", "back", "both"] as const;
export const LOOK_DASHES = ["own", "mother", "dashed", "dotted"] as const;
export const LOOK_AREAS = ["none", "line", "back", "both"] as const;

export interface MapLook {
	/** What cards of one color have in common. */
	paint: (typeof LOOK_PAINTS)[number];
	/** Where the color goes. */
	on: (typeof LOOK_ONS)[number];
	palette: TablePalette;
	/** How strong a colored background is (%). */
	strength: number;
	/** Cards with a color of their own keep it. */
	keep: boolean;
	/** Borders: the card's own, one style for each mother, or all of one style. */
	dash: (typeof LOOK_DASHES)[number];
	/** Border thickness (px at 100%); 0 = the card's own. */
	width: number;
	/** Connectors take the color of the card they reach. */
	wires: boolean;
	/** Round the children of one mother: a dashed limit, a background, both. */
	area: (typeof LOOK_AREAS)[number];
	/** Room between those cards and the limit (px at their 100%). */
	areaPad: number;
	/** How strong the area's background is (%). */
	areaStrength: number;
}

export const LOOK_DEFAULTS: MapLook = { paint: "none", on: "border", palette: "bright", strength: 20, keep: false, dash: "own", width: 0, wires: true, area: "none", areaPad: 14, areaStrength: 14 };
export const LOOK_LIMITS = { strength: [5, 60], width: [0, 24], areaPad: [4, 60], areaStrength: [4, 50] } as const;

/** The look kept in the settings, or anything else: always whole and in its limits. */
export function readLook(raw: unknown): MapLook {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = LOOK_DEFAULTS;
	const one = <V extends string>(v: unknown, of: readonly V[], or: V): V => ((of as readonly unknown[]).includes(v) ? (v as V) : or);
	const num = (id: keyof typeof LOOK_LIMITS) => {
		const v = r[id];
		return typeof v === "number" && Number.isFinite(v) ? Math.min(LOOK_LIMITS[id][1], Math.max(LOOK_LIMITS[id][0], v)) : d[id];
	};
	return {
		paint: one(r.paint, LOOK_PAINTS, d.paint),
		on: one(r.on, LOOK_ONS, d.on),
		palette: one(r.palette, Object.keys(TABLE_PALETTES) as TablePalette[], d.palette),
		strength: num("strength"),
		keep: typeof r.keep === "boolean" ? r.keep : d.keep,
		dash: one(r.dash, LOOK_DASHES, d.dash),
		width: num("width"),
		wires: typeof r.wires === "boolean" ? r.wires : d.wires,
		area: one(r.area, LOOK_AREAS, d.area),
		areaPad: num("areaPad"),
		areaStrength: num("areaStrength"),
	};
}

export type BorderStyle = "solid" | "dashed" | "dotted" | "double";
const STYLES: readonly BorderStyle[] = ["solid", "dashed", "dotted", "double"];

export interface LookTree {
	roots: readonly string[];
	kids(id: string): readonly string[];
	/** The card's first tag, if it has one. */
	tag(id: string): string | null;
}

export interface CardLook {
	color: string | null;
	style: BorderStyle | null;
}

export interface Looks {
	card(id: string): CardLook;
	/** The color of a mother's children, whatever cards are painted by. */
	family(mother: string): string;
}

/**
 * The looks of a whole tree. A mother's children never have the color of the family she is in, and
 * mothers that are sisters take one color after the other. It depends only on her place among the
 * sisters that have children, so a card added elsewhere never changes the colors already learned.
 */
export function mapLooks(o: MapLook, tree: LookTree): Looks {
	const colors = TABLE_PALETTES[o.palette];
	const n = colors.length;
	const color = (i: number) => colors[((i % n) + n) % n]!;
	/** Mother → her children's color and border style, as places in their lists. */
	const fams = new Map<string, { c: number; s: number }>();
	const info = new Map<string, { mother: string | null; depth: number; branch: number }>();
	const queue: string[] = [];
	tree.roots.forEach((r, i) => {
		if (info.has(r)) return;
		info.set(r, { mother: null, depth: 0, branch: -1 });
		fams.set(r, { c: i, s: 0 });
		queue.push(r);
	});
	for (let at = 0; at < queue.length; at++) {
		const id = queue[at]!;
		const me = info.get(id)!;
		const fam = fams.get(id)!;
		let nth = 0;
		tree.kids(id).forEach((k, i) => {
			if (info.has(k)) return;
			info.set(k, { mother: id, depth: me.depth + 1, branch: me.depth ? me.branch : i });
			if (tree.kids(k).length) {
				fams.set(k, { c: fam.c + 1 + (nth % (n - 1)), s: fam.s + 1 + (nth % (STYLES.length - 1)) });
				nth++;
			} else fams.set(k, { c: fam.c + 1, s: fam.s + 1 });
			queue.push(k);
		});
	}
	const tags = [...new Set(queue.map((id) => tree.tag(id)).filter((t): t is string => !!t))].sort();
	const paint = (id: string): string | null => {
		const me = info.get(id);
		if (!me) return null;
		if (o.paint === "tag") {
			const t = tree.tag(id);
			return t ? color(tags.indexOf(t)) : null;
		}
		if (o.paint === "none" || !me.mother) return null;
		if (o.paint === "mother") return color(fams.get(me.mother)!.c);
		return color(o.paint === "branch" ? me.branch : me.depth - 1);
	};
	return {
		card: (id) => {
			const mother = info.get(id)?.mother;
			return {
				color: paint(id),
				style: o.dash === "own" ? null : o.dash !== "mother" ? o.dash : mother ? STYLES[fams.get(mother)!.s % STYLES.length]! : null,
			};
		},
		family: (mother) => color(fams.get(mother)?.c ?? 0),
	};
}

/** The first #tag written in a card. */
export function firstTag(text: string): string | null {
	const m = /(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/u.exec(text);
	return m ? m[1]!.toLowerCase() : null;
}

/** Each generation's size against its mother's: the last one given goes on for the deeper ones. */
export function levelRatio(levels: readonly number[] | undefined, all: number | undefined, depth: number): number {
	if (depth < 1) return 1;
	return levels?.length ? levels[Math.min(depth, levels.length) - 1]! : (all ?? 1);
}

// ---------- the area round sisters ----------

type Pt = readonly [number, number];
export interface AreaCard {
	x: number;
	y: number;
	w: number;
	h: number;
	/** Room round it. */
	pad: number;
	/** Its connector from the mother, and how far from it the area reaches. */
	wire: readonly Pt[];
	half: number;
}
export interface Area {
	/** Closed shapes, all turning the same way: together (nonzero) the area. */
	fill: Pt[][];
	/** Its limit, round the cards alone (lines beside every connector were too much): only the pieces not inside another card's. */
	lines: Pt[][];
}

/** The area round some cards and the connectors that join them to their mother. */
export function areaOf(cards: readonly AreaCard[]): Area {
	const inCard = (c: AreaCard, x: number, y: number, r: number) => {
		const dx = Math.max(c.x - x, 0, x - c.x - c.w);
		const dy = Math.max(c.y - y, 0, y - c.y - c.h);
		return dx * dx + dy * dy < r * r;
	};
	const fill: Pt[][] = [];
	const lines: Pt[][] = [];
	cards.forEach((c, i) => {
		const round = roundedBox(c);
		fill.push(turned(round));
		let run: Pt[] = [];
		for (const p of [...round, round[0]!]) {
			if (!cards.some((o, k) => k !== i && inCard(o, p[0], p[1], o.pad * 0.985))) run.push(p);
			else {
				if (run.length > 1) lines.push(run);
				run = [];
			}
		}
		if (run.length > 1) lines.push(run);
		if (c.wire.length < 2) return;
		const wire = dense(c.wire, Math.max(c.half * 0.6, lengthOf(c.wire) / 80));
		const [a, b] = sides(wire, c.half);
		fill.push(turned([...a, ...[...b].reverse()]));
	});
	return { fill, lines };
}

const lengthOf = (pts: readonly Pt[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]), 0);

/** The same line with a point at least every `step`. */
function dense(pts: readonly Pt[], step: number): Pt[] {
	const out: Pt[] = [pts[0]!];
	for (let i = 1; i < pts.length; i++) {
		const [ax, ay] = pts[i - 1]!;
		const [bx, by] = pts[i]!;
		const len = Math.hypot(bx - ax, by - ay);
		if (len < 1e-9) continue;
		const n = Math.max(1, Math.ceil(len / step));
		for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
	}
	return out;
}

/** The two lines that run beside another one. */
function sides(pts: readonly Pt[], d: number): [Pt[], Pt[]] {
	const a: Pt[] = [];
	const b: Pt[] = [];
	pts.forEach((p, i) => {
		const q = pts[Math.max(0, i - 1)]!;
		const r = pts[Math.min(pts.length - 1, i + 1)]!;
		const len = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1;
		const nx = (-(r[1] - q[1]) / len) * d;
		const ny = ((r[0] - q[0]) / len) * d;
		a.push([p[0] + nx, p[1] + ny]);
		b.push([p[0] - nx, p[1] - ny]);
	});
	return [a, b];
}

/** A card's box with room round it and round corners. */
function roundedBox(c: AreaCard): Pt[] {
	const r = c.pad;
	const corners: [number, number, number][] = [
		[c.x + c.w, c.y, -Math.PI / 2],
		[c.x + c.w, c.y + c.h, 0],
		[c.x, c.y + c.h, Math.PI / 2],
		[c.x, c.y, Math.PI],
	];
	const pts: Pt[] = [];
	for (const [x, y, from] of corners) for (let k = 0; k <= 5; k++) pts.push([x + r * Math.cos(from + (k / 5) * (Math.PI / 2)), y + r * Math.sin(from + (k / 5) * (Math.PI / 2))]);
	const closed = dense([...pts, pts[0]!], Math.max(r * 0.5, (c.w + c.h) / 60));
	closed.pop();
	return closed;
}

/** Every shape turning the same way, so that shapes one over the other never leave a hole. */
function turned(pts: Pt[]): Pt[] {
	let sum = 0;
	for (let i = 0; i < pts.length; i++) {
		const [ax, ay] = pts[i]!;
		const [bx, by] = pts[(i + 1) % pts.length]!;
		sum += ax * by - bx * ay;
	}
	return sum < 0 ? [...pts].reverse() : pts;
}
