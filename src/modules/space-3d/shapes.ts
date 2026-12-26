/**
 * Solids made of plain shapes, as the graphics card draws them (place, normal, color per corner, like
 * the walls in house.ts). Buildings and furniture are built from these, so there is no 3D file to load
 * and nothing to save. Here y grows upward from the floor; the 3D view's y grows downward (`Kit.place`).
 */
import { TUBE_STRIDE, type Rgb } from "./boxes";
import type { Vec3 } from "./layout";

type P = readonly [number, number, number];

export class Kit {
	private out = new Float32Array(1 << 14);
	private len = 0;
	/** Where the shapes stand now. */
	at: Vec3 = { x: 0, y: 0, z: 0 };
	private c = 1;
	private s = 0;
	private k = 1;

	/** `tone`: every color as the view's theme shows it. */
	constructor(private readonly tone: (c: Rgb) => Rgb = (c) => c) {}

	/** Corners written so far. */
	get count(): number {
		return this.len / TUBE_STRIDE;
	}

	data(): Float32Array {
		return this.out.slice(0, this.len);
	}

	/** What follows stands at `at` (on the floor), turned by `yaw` (0: its front looks along +z), `scale` times as large. */
	place(at: Vec3, yaw = 0, scale = 1): void {
		this.at = at;
		this.c = Math.cos(yaw);
		this.s = Math.sin(yaw);
		this.k = scale;
	}

	private world(p: P): P {
		const [x, y, z] = [p[0] * this.k, p[1] * this.k, p[2] * this.k];
		return [this.at.x + x * this.c + z * this.s, this.at.y - y, this.at.z - x * this.s + z * this.c];
	}

	/** A triangle seen from the side away from `inside` (a point within its solid). */
	private tri(a: P, b: P, c: P, inside: P, color: Rgb): void {
		const [u, v, w, m] = [this.world(a), this.world(b), this.world(c), this.world(inside)];
		const [e, f] = [[v[0] - u[0], v[1] - u[1], v[2] - u[2]], [w[0] - u[0], w[1] - u[1], w[2] - u[2]]] as [number[], number[]];
		let n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
		const l = Math.hypot(n[0]!, n[1]!, n[2]!);
		if (l < 1e-6) return;
		const away = (u[0] - m[0]) * n[0]! + (u[1] - m[1]) * n[1]! + (u[2] - m[2]) * n[2]!;
		const k = (away < 0 ? -1 : 1) / l;
		n = n.map((x) => x * k);
		if (this.len + 3 * TUBE_STRIDE > this.out.length) {
			const more = new Float32Array(this.out.length * 2);
			more.set(this.out);
			this.out = more;
		}
		const [red, green, blue] = this.tone(color);
		for (const p of away < 0 ? [u, w, v] : [u, v, w]) {
			this.out.set([p[0], p[1], p[2], n[0]!, n[1]!, n[2]!, red, green, blue], this.len);
			this.len += TUBE_STRIDE;
		}
	}

	/** A flat piece seen from one side only: the one away from `behind`. */
	sheet(a: P, b: P, c: P, d: P, behind: P, color: Rgb): void {
		this.tri(a, b, c, behind, color);
		this.tri(a, c, d, behind, color);
	}

	/** Two outlines, one over the other (same number of corners), closed below and above. */
	loft(low: readonly P[], high: readonly P[], color: Rgb, ends: { top?: Rgb | null; bottom?: boolean } = {}): void {
		const n = low.length;
		const all = [...low, ...high];
		const mid = all.reduce((a, p) => [a[0] + p[0] / all.length, a[1] + p[1] / all.length, a[2] + p[2] / all.length] as P, [0, 0, 0] as P);
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n;
			this.tri(low[i]!, low[j]!, high[j]!, mid, color);
			this.tri(low[i]!, high[j]!, high[i]!, mid, color);
		}
		for (let i = 1; i < n - 1; i++) {
			if (ends.top !== null) this.tri(high[0]!, high[i]!, high[i + 1]!, mid, ends.top ?? color);
			if (ends.bottom !== false) this.tri(low[0]!, low[i]!, low[i + 1]!, mid, color);
		}
	}

	/** A box, `x`, `z` its middle and `y` its underside. */
	box(x: number, y: number, z: number, w: number, h: number, d: number, color: Rgb, top?: Rgb): void {
		this.taper(x, y, z, w, d, w, d, h, color, top);
	}

	/** A box whose top has another size (0: a pyramid or, along one side, a roof). */
	taper(x: number, y: number, z: number, w0: number, d0: number, w1: number, d1: number, h: number, color: Rgb, top?: Rgb): void {
		const ring = (w: number, d: number, at: number): P[] => [[x - w / 2, at, z - d / 2], [x + w / 2, at, z - d / 2], [x + w / 2, at, z + d / 2], [x - w / 2, at, z + d / 2]];
		this.loft(ring(w0, d0, y), ring(w1, d1, y + h), color, { top });
	}

	/** A round (or `n`-sided) piece from radius `r0` below to `r1` above. */
	drum(x: number, y: number, z: number, r0: number, r1: number, h: number, color: Rgb, n = 10, top?: Rgb): void {
		const ring = (r: number, at: number): P[] => Array.from({ length: n }, (_, i) => {
			const a = ((i + 0.5) / n) * Math.PI * 2;
			return [x + Math.sin(a) * r, at, z + Math.cos(a) * r];
		});
		this.loft(ring(r0, y), ring(r1, y + h), color, { top });
	}

	/** Drums on each other: `steps` are [radius, height above y]. */
	turned(x: number, y: number, z: number, steps: readonly (readonly [number, number])[], color: Rgb, n = 10): void {
		for (let i = 1; i < steps.length; i++) this.drum(x, y + steps[i - 1]![1], z, steps[i - 1]![0], steps[i]![0], steps[i]![1] - steps[i - 1]![1], color, n);
	}

	/** Half a ball, `h` high. */
	dome(x: number, y: number, z: number, r: number, h: number, color: Rgb, n = 10): void {
		this.turned(x, y, z, [0, 0.3, 0.6, 0.85, 1].map((t) => [r * Math.sqrt(Math.max(0, 1 - t * t)), h * t] as const), color, n);
	}

	/** A round bar lying along x (or z). */
	bar(x: number, y: number, z: number, r: number, long: number, color: Rgb, along: "x" | "z" = "x", n = 8): void {
		const ring = (at: number): P[] => Array.from({ length: n }, (_, i) => {
			const a = (i / n) * Math.PI * 2;
			const [u, v] = [Math.cos(a) * r, y + Math.sin(a) * r];
			return along === "x" ? [x + at, v, z + u] : [x + u, v, z + at];
		});
		this.loft(ring(-long / 2), ring(long / 2), color);
	}

	/** A roof with a ridge along x. */
	gable(x: number, y: number, z: number, w: number, d: number, h: number, color: Rgb): void {
		this.taper(x, y, z, w, d, w, 0.01, h, color);
	}

	/** A straight deck from `a` to `b` (its upper side), `w` wide and `h` thick. */
	beam(a: P, b: P, w: number, h: number, color: Rgb): void {
		const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
		const [u, v] = [((b[2] - a[2]) / l) * (w / 2), (-(b[0] - a[0]) / l) * (w / 2)];
		const end = (p: P): P[] => [[p[0] - u, p[1] - h, p[2] - v], [p[0] + u, p[1] - h, p[2] + v], [p[0] + u, p[1], p[2] + v], [p[0] - u, p[1], p[2] - v]];
		this.loft(end(a), end(b), color);
	}
}

/** A number from a card's id: the same for as long as the card lives. */
export function hashOf(id: string): number {
	let h = 2166136261;
	for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
	h ^= h >>> 13;
	h = Math.imul(h, 0x5bd1e995);
	return (h ^ (h >>> 15)) >>> 0;
}

/**
 * One of `n` looks for each card, from its id, so a card added or moved elsewhere leaves the others as
 * they were. Among sisters none comes twice while there are looks left.
 */
export function looksFor(ids: readonly string[], n: number, salt = ""): Map<string, number> {
	const out = new Map<string, number>();
	let used = new Set<number>();
	for (const id of ids) {
		if (used.size >= n) used = new Set();
		let k = hashOf(salt + id) % n;
		while (used.has(k)) k = (k + 1) % n;
		used.add(k);
		out.set(id, k);
	}
	return out;
}
