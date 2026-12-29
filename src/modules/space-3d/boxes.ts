/**
 * The 3D map's solids (26 Dec): each card a block with six faces, each connector a thin round
 * branch. Pure math: faces and their axes, which face a child's branch leaves from, the vertices
 * the graphics card draws (gl.ts), and which block a finger touches.
 */
import type { Vec3 } from "./layout";

/** Half sizes of a block. */
export interface Half {
	x: number;
	y: number;
	z: number;
}

/** A face: its way out, and its right and down as seen from outside. 0 front, 1 right, 2 back, 3 left, 4 top, 5 bottom. */
export const FACES: readonly { n: Vec3; u: Vec3; v: Vec3 }[] = [
	{ n: { x: 0, y: 0, z: 1 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 } },
	{ n: { x: 1, y: 0, z: 0 }, u: { x: 0, y: 0, z: -1 }, v: { x: 0, y: 1, z: 0 } },
	{ n: { x: 0, y: 0, z: -1 }, u: { x: -1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 } },
	{ n: { x: -1, y: 0, z: 0 }, u: { x: 0, y: 0, z: 1 }, v: { x: 0, y: 1, z: 0 } },
	{ n: { x: 0, y: -1, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: 1 } },
	{ n: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: -1 } },
];

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const along = (half: Half, a: Vec3) => Math.abs(half.x * a.x + half.y * a.y + half.z * a.z);

/** The face that looks the most along `d`. */
export function faceToward(d: Vec3): number {
	let best = 0;
	for (let f = 1; f < 6; f++) if (dot(FACES[f]!.n, d) > dot(FACES[best]!.n, d) + 1e-9) best = f;
	return best;
}

/** A child's place on its mother's block: a cell of a face cut in `cols` × `rows`. */
export interface Cell {
	face: number;
	col: number;
	row: number;
	cols: number;
	rows: number;
}

/**
 * One face for each child, those along `grow` first and the one its own branch comes in by last;
 * with more than six children the faces are cut into cells.
 */
export function faceCells(n: number, grow: Vec3): Cell[] {
	const order = [0, 1, 2, 3, 4, 5].sort((a, b) => dot(FACES[b]!.n, grow) - dot(FACES[a]!.n, grow) || a - b);
	const out: Cell[] = [];
	for (let i = 0; i < 6 && out.length < n; i++) {
		const here = Math.floor(n / 6) + (i < n % 6 ? 1 : 0);
		const cols = Math.ceil(Math.sqrt(here));
		const rows = Math.ceil(here / cols);
		for (let k = 0; k < here; k++) out.push({ face: order[i]!, col: k % cols, row: Math.floor(k / cols), cols, rows });
	}
	return out;
}

/** The direction a child leaves in from its cell. */
export function cellDirection(c: Cell): Vec3 {
	const { n, u, v } = FACES[c.face]!;
	const a = ((c.col + 0.5) / c.cols - 0.5) * 1.5;
	const b = ((c.row + 0.5) / c.rows - 0.5) * 1.5;
	const d = { x: n.x + u.x * a + v.x * b, y: n.y + u.y * a + v.y * b, z: n.z + u.z * a + v.z * b };
	const l = Math.hypot(d.x, d.y, d.z);
	return { x: d.x / l, y: d.y / l, z: d.z / l };
}

/** A point of a face, in space: (a, b) from 0 to 1 along its right and down. */
export function facePoint(p: Vec3, half: Half, face: number, a = 0.5, b = 0.5): Vec3 {
	const { n, u, v } = FACES[face]!;
	const [hn, hu, hv] = [along(half, n), along(half, u) * (2 * a - 1), along(half, v) * (2 * b - 1)];
	return { x: p.x + n.x * hn + u.x * hu + v.x * hv, y: p.y + n.y * hn + u.y * hu + v.y * hv, z: p.z + n.z * hn + u.z * hu + v.z * hv };
}

/** Numbers per vertex of a block: place 3, normal 3, place on the face 2, size of the face 2, fill 3, edge 3, place in the texture 2, width of the edge line 1. */
export const BOX_STRIDE = 19;
export const BOX_VERTS = 36;
export type Rgb = readonly [number, number, number];

/** Writes a block's 36 vertices at `at`; `uv(face)`: where the face's text is in the card's texture. */
export function writeBox(out: Float32Array, at: number, p: Vec3, half: Half, fill: Rgb, edge: Rgb, uv: (face: number) => readonly [number, number, number, number], line = 4): void {
	let i = at;
	for (let f = 0; f < 6; f++) {
		const { n, u, v } = FACES[f]!;
		const [w, h] = [along(half, u) * 2, along(half, v) * 2];
		const [u0, v0, u1, v1] = uv(f);
		for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
			const q = facePoint(p, half, f, a, b);
			out.set([q.x, q.y, q.z, n.x, n.y, n.z, a, b, w, h, ...fill, ...edge, u0 + (u1 - u0) * a, v0 + (v1 - v0) * b, line], i);
			i += BOX_STRIDE;
		}
	}
}

/** A branch: from a point leaving along `na` to a point reached against `nb`, thinner at its end. */
export interface Tube {
	a: Vec3;
	na: Vec3;
	b: Vec3;
	nb: Vec3;
	ra: number;
	rb: number;
	color: Rgb;
}
/** Numbers per vertex of a branch: place 3, normal 3, color 3. */
export const TUBE_STRIDE = 9;
export const tubeVerts = (segs: number, sides: number) => segs * sides * 6;

export function writeTube(out: Float32Array, at: number, t: Tube, segs: number, sides: number): void {
	const len = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y, t.b.z - t.a.z);
	const k = len * 0.42;
	const c1 = { x: t.a.x + t.na.x * k, y: t.a.y + t.na.y * k, z: t.a.z + t.na.z * k };
	const c2 = { x: t.b.x + t.nb.x * k, y: t.b.y + t.nb.y * k, z: t.b.z + t.nb.z * k };
	// One side vector for the whole branch, the axis its line follows the least.
	const [dx, dy, dz] = [Math.abs(t.b.x - t.a.x), Math.abs(t.b.y - t.a.y), Math.abs(t.b.z - t.a.z)];
	const ref = dx <= dy && dx <= dz ? { x: 1, y: 0, z: 0 } : dy <= dz ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
	const rings: { p: Vec3; n: Vec3 }[][] = [];
	for (let s = 0; s <= segs; s++) {
		const q = s / segs;
		const m = 1 - q;
		const [w0, w1, w2, w3] = [m * m * m, 3 * m * m * q, 3 * m * q * q, q * q * q];
		const p = { x: t.a.x * w0 + c1.x * w1 + c2.x * w2 + t.b.x * w3, y: t.a.y * w0 + c1.y * w1 + c2.y * w2 + t.b.y * w3, z: t.a.z * w0 + c1.z * w1 + c2.z * w2 + t.b.z * w3 };
		const [d0, d1, d2] = [m * m, 2 * m * q, q * q];
		const g = { x: (c1.x - t.a.x) * d0 + (c2.x - c1.x) * d1 + (t.b.x - c2.x) * d2, y: (c1.y - t.a.y) * d0 + (c2.y - c1.y) * d1 + (t.b.y - c2.y) * d2, z: (c1.z - t.a.z) * d0 + (c2.z - c1.z) * d1 + (t.b.z - c2.z) * d2 };
		let sx = g.y * ref.z - g.z * ref.y;
		let sy = g.z * ref.x - g.x * ref.z;
		let sz = g.x * ref.y - g.y * ref.x;
		const sl = Math.hypot(sx, sy, sz) || 1;
		[sx, sy, sz] = [sx / sl, sy / sl, sz / sl];
		const gl = Math.hypot(g.x, g.y, g.z) || 1;
		const [ox, oy, oz] = [(sy * g.z - sz * g.y) / gl, (sz * g.x - sx * g.z) / gl, (sx * g.y - sy * g.x) / gl];
		const r = t.ra + (t.rb - t.ra) * q;
		rings.push(
			Array.from({ length: sides }, (_, i) => {
				const a = (i / sides) * 2 * Math.PI;
				const [c, z] = [Math.cos(a), Math.sin(a)];
				const n = { x: sx * c + ox * z, y: sy * c + oy * z, z: sz * c + oz * z };
				return { p: { x: p.x + n.x * r, y: p.y + n.y * r, z: p.z + n.z * r }, n };
			}),
		);
	}
	let i = at;
	for (let s = 0; s < segs; s++)
		for (let j = 0; j < sides; j++) {
			const j2 = (j + 1) % sides;
			const quad = [rings[s]![j]!, rings[s + 1]![j]!, rings[s + 1]![j2]!, rings[s]![j]!, rings[s + 1]![j2]!, rings[s]![j2]!];
			for (const q of quad) {
				out.set([q.p.x, q.p.y, q.p.z, q.n.x, q.n.y, q.n.z, ...t.color], i);
				i += TUBE_STRIDE;
			}
		}
}

/** How far along a ray from `o` a block is met (null: not at all). */
export function hitBox(o: Vec3, dir: Vec3, p: Vec3, half: Half): number | null {
	let near = -Infinity;
	let far = Infinity;
	for (const a of ["x", "y", "z"] as const) {
		if (Math.abs(dir[a]) < 1e-9) {
			if (Math.abs(o[a] - p[a]) > half[a]) return null;
			continue;
		}
		const t1 = (p[a] - half[a] - o[a]) / dir[a];
		const t2 = (p[a] + half[a] - o[a]) / dir[a];
		near = Math.max(near, Math.min(t1, t2));
		far = Math.min(far, Math.max(t1, t2));
	}
	return near <= far && far > 0 ? Math.max(0, near) : null;
}
