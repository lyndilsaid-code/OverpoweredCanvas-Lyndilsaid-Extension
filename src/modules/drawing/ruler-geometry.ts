/** The ruler laid on the paper, in pixels of the view: where its edges are, and points led along them. */
export type RulerKind = "ruler" | "square" | "circle";
export const RULER_KINDS: readonly RulerKind[] = ["ruler", "square", "circle"];

export interface RulerAt {
	kind: RulerKind;
	/** Its middle. */
	x: number;
	y: number;
	/** Degrees, clockwise. */
	angle: number;
	/** Its length (the circle: across). */
	size: number;
}

export interface Pt {
	x: number;
	y: number;
}

/** How deep the straight ruler is. */
export const RULER_DEPTH = 92;
/** A press this near an edge draws along it: from the paper, and from the ruler itself. */
const NEAR_OUT = 26;
const NEAR_IN = 16;
const SMALLEST: Record<RulerKind, number> = { ruler: 260, square: 380, circle: 220 };

export function fitSize(kind: RulerKind, size: number): number {
	return Math.min(4000, Math.max(SMALLEST[kind], size));
}

/** The corners from its middle, clockwise, before it is turned. The set square has 30, 60 and 90 degrees. */
export function corners(r: Pick<RulerAt, "kind" | "size">): Pt[] {
	const s = r.size;
	if (r.kind === "ruler") {
		const d = RULER_DEPTH / 2;
		return [{ x: -s / 2, y: -d }, { x: s / 2, y: -d }, { x: s / 2, y: d }, { x: -s / 2, y: d }];
	}
	if (r.kind === "circle") return [];
	const h = s * Math.tan(Math.PI / 6);
	// The middle is where the circle inside touches all three sides: the buttons fit there.
	const in_ = (s + h - Math.hypot(s, h)) / 2;
	return [{ x: -in_, y: in_ - h }, { x: s - in_, y: in_ }, { x: -in_, y: in_ }];
}

function turn(p: Pt, deg: number): Pt {
	const a = (deg * Math.PI) / 180;
	return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
}

/** Leads points along one edge: a pen's line lies outside it, touching it. */
export type Along = (p: Pt) => Pt;

/**
 * The edge a press at `p` draws along, or null when it is too far from all of them. `half` is half
 * the line's width.
 */
export function grabEdge(r: RulerAt, p: Pt, half: number): Along | null {
	if (r.kind === "circle") {
		const d = Math.hypot(p.x - r.x, p.y - r.y) - r.size / 2;
		if (d > NEAR_OUT + half || d < -NEAR_IN) return null;
		return (q) => {
			const far = Math.hypot(q.x - r.x, q.y - r.y);
			if (far < 1e-6) return { x: r.x + r.size / 2 + half, y: r.y };
			const k = (r.size / 2 + half) / far;
			return { x: r.x + (q.x - r.x) * k, y: r.y + (q.y - r.y) * k };
		};
	}
	const at = corners(r).map((c) => {
		const t = turn(c, r.angle);
		return { x: t.x + r.x, y: t.y + r.y };
	});
	let best: { a: Pt; u: Pt; n: Pt; len: number; far: number } | null = null;
	const n = at.length;
	for (let i = 0; i < n; i++) {
		// The straight ruler draws along its two long edges.
		if (r.kind === "ruler" && i % 2) continue;
		const a = at[i]!;
		const b = at[(i + 1) % n]!;
		const len = Math.hypot(b.x - a.x, b.y - a.y);
		const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
		// Clockwise on a screen (y down): the outside is on the left of the way.
		const out = { x: u.y, y: -u.x };
		const along = (p.x - a.x) * u.x + (p.y - a.y) * u.y;
		const d = (p.x - a.x) * out.x + (p.y - a.y) * out.y;
		if (along < -NEAR_OUT || along > len + NEAR_OUT || d > NEAR_OUT + half || d < -NEAR_IN) continue;
		if (!best || Math.abs(d) < best.far) best = { a, u, n: out, len, far: Math.abs(d) };
	}
	if (!best) return null;
	const { a, u, n: out, len } = best;
	return (q) => {
		const t = Math.min(len, Math.max(0, (q.x - a.x) * u.x + (q.y - a.y) * u.y));
		return { x: a.x + u.x * t + out.x * half, y: a.y + u.y * t + out.y * half };
	};
}

/** An angle close to a multiple of 15 becomes it; 0–359. */
export function snapAngle(deg: number): number {
	const near = Math.round(deg / 15) * 15;
	const v = Math.abs(deg - near) <= 3 ? near : deg;
	return ((v % 360) + 360) % 360;
}

/** How far apart the marks are (mm): the numbered ones and the small ones, for this many pixels in a millimeter. */
export function tickSteps(pxPerMm: number): { label: number; small: number } {
	const least = 46 / pxPerMm;
	const ten = 10 ** Math.floor(Math.log10(least));
	const m = [1, 2, 5, 10].find((v) => v * ten >= least * 0.999) ?? 10;
	const label = m * ten;
	return { label, small: label / (m === 2 ? 4 : m === 5 ? 5 : 10) };
}

const UNITS: [string, number][] = [["km", 1e6], ["m", 1e3], ["cm", 10], ["mm", 1], ["µm", 1e-3], ["nm", 1e-6]];

/** A length in the unit that reads best: 12.4 cm, 3 mm, 1.2 km. */
export function formatLength(mm: number): string {
	if (!(mm > 0)) return "0 cm";
	const [name, one] = UNITS.find(([, v]) => mm >= v * 0.9995) ?? UNITS[UNITS.length - 1]!;
	const v = mm / one;
	return `${Number(v.toPrecision(v >= 1000 ? 4 : 3))} ${name}`;
}
