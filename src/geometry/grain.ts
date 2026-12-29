/**
 * The pencil with grain: graphite catches on the tooth of the paper. Pressure decides how dark the
 * pencil is, darkness how many points of the paper it blackens (as `Paper.java` and
 * `PencilEngine.java` of the Boox pencil test).
 *
 * The darkness is cut into LEVELS steps. Each step is an area of its own (the darker, the narrower: so
 * the edges are soft) and blackens its own points of the paper, those between its darkness and the
 * one before. The steps never blacken the same point, so they can be drawn in any order.
 */
import { getStrokePoints } from "perfect-freehand";
import type { Stroke } from "../data/schema";
import { BRUSHES, type InkPoint, throughSamples, unpack, withoutRepeats, withoutSteps } from "./ink";

export const LEVELS = 8;
/** Side of the repeating piece of paper, in points. */
export const TILE = 256;

const MAX_DARK = 0.9;
/** Part of the darkness that pressure decides, and of the width. */
const PRESSURE_DARK = 0.8;
const PRESSURE_WIDTH = 0.3;
/** Part of the half width over which the edge fades. */
const FADE = 0.5;

/** How dark the pencil is, 0–1. `side`: how far it lies on its side, 0–1. */
export function darkness(p: number, side = 0): number {
	const curve = Math.min(1, Math.max(0, p)) ** 1.2;
	return MAX_DARK * ((1 - PRESSURE_DARK) * 0.65 + PRESSURE_DARK * (0.12 + 0.88 * curve)) * (1 - 0.3 * side);
}

/** Nothing up to 25 degrees, all at 65. */
function sideOf(p: InkPoint): number {
	const s = Math.min(1, Math.max(0, (Math.hypot(p.tiltX ?? 0, p.tiltY ?? 0) - 25) / 40));
	return s * s * (3 - 2 * s);
}

interface Mark {
	x: number;
	y: number;
	r: number;
	dark: number;
}

/** The middle of the line with its half width and darkness. */
function marks(drawn: InkPoint[], size: number, smoothing: number | undefined, uniform: boolean): Mark[] {
	const once = withoutRepeats(drawn);
	let line: InkPoint[];
	if (smoothing === 0) line = throughSamples(withoutSteps(once, size), size);
	else {
		const smooth = getStrokePoints(once.map((p) => [p.x, p.y, p.p]), { size, streamline: BRUSHES.pencil.streamline, last: true });
		// The library may add or leave out points: tilt is taken from the same part of the stroke.
		line = smooth.map(({ point: [x = 0, y = 0], pressure }, i) => ({ ...once[Math.min(once.length - 1, Math.round((i / Math.max(1, smooth.length - 1)) * (once.length - 1)))]!, x, y, p: pressure }));
	}
	let p = line[0]?.p ?? 0.5;
	let side = line[0] ? sideOf(line[0]) : 0;
	return line.map((at) => {
		// Pens jump between pressure steps: ease towards the new value.
		p += (at.p - p) * 0.6;
		side += (sideOf(at) - side) * 0.5;
		const width = uniform ? size : size * (1 + PRESSURE_WIDTH * (p - 0.5) * 1.4) * (1 + 3 * side);
		return { x: at.x, y: at.y, r: width / 2, dark: uniform ? MAX_DARK * 0.65 : darkness(p, side) };
	});
}

/** Points of a half circle (or a whole one) around a mark, turning the way the ribbons do. */
function arc(out: number[], m: { x: number; y: number }, r: number, from: number, turn: number, steps: number): void {
	for (let i = 0; i <= steps; i++) {
		const a = from + (turn * i) / steps;
		out.push(m.x + Math.cos(a) * r, m.y + Math.sin(a) * r);
	}
}

/** The areas of each step of darkness: closed outlines, flat [x, y, …], in the points' units. */
export function grainAreas(points: InkPoint[], size: number, smoothing?: number, uniform = false): number[][][] {
	const line = marks(points, size, smoothing, uniform);
	const angle = line.map((_m, i) => {
		const a = line[Math.max(0, i - 1)]!;
		const b = line[Math.min(line.length - 1, i + 1)]!;
		return b.x === a.x && b.y === a.y ? 0 : Math.atan2(b.y - a.y, b.x - a.x);
	});
	return Array.from({ length: LEVELS }, (_x, step) => {
		const level = (step + 0.5) / LEVELS;
		const r = line.map((m) => (m.dark <= level ? 0 : m.r * (1 - FADE * (1 - Math.sqrt(1 - level / m.dark)))));
		const out: number[][] = [];
		for (let i = 0; i < line.length; i++) {
			if (!r[i]) continue;
			let end = i;
			while (end + 1 < line.length && r[end + 1]) end++;
			const ring: number[] = [];
			for (let k = i; k <= end; k++) ring.push(line[k]!.x + Math.sin(angle[k]!) * r[k]!, line[k]!.y - Math.cos(angle[k]!) * r[k]!);
			arc(ring, line[end]!, r[end]!, angle[end]! - Math.PI / 2, Math.PI, 6);
			for (let k = end; k >= i; k--) ring.push(line[k]!.x - Math.sin(angle[k]!) * r[k]!, line[k]!.y + Math.cos(angle[k]!) * r[k]!);
			arc(ring, line[i]!, r[i]!, angle[i]! + Math.PI / 2, Math.PI, 6);
			out.push(ring);
			// Where the line turns back on itself the ribbon folds: a round there keeps it whole.
			for (let k = i + 1; k < end; k++) {
				const [a, b, c] = [line[k - 1]!, line[k]!, line[k + 1]!];
				const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y];
				if (ux * vx + uy * vy > 0.5 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) continue;
				const round: number[] = [];
				arc(round, b, r[k]!, 0, Math.PI * 2, 12);
				out.push(round);
			}
			i = end;
		}
		return out;
	});
}

const areas = new WeakMap<Stroke, number[][][]>();
/** A saved stroke's areas, worked out once. */
export function strokeGrain(s: Stroke): number[][][] {
	let a = areas.get(s);
	if (!a) areas.set(s, (a = grainAreas(unpack(s.pts, s.tilt), s.size, s.smoothing, s.uniform)));
	return a;
}

export function areaPath(rings: number[][]): string {
	const n = (v: number) => Math.round(v * 100) / 100;
	return rings.map((r) => {
		let d = "";
		for (let i = 0; i < r.length; i += 2) d += `${i ? "L" : "M"}${n(r[i]!)} ${n(r[i + 1]!)}`;
		return `${d}Z`;
	}).join("");
}

/** Without grain (points too small to see): how much a step covers what the steps before left. */
export const stepAlpha = (step: number) => 1 / (LEVELS - step);

let paper: Uint8Array | null = null;
/** The paper's tooth: which step of darkness blackens each point of the tile. Spread evenly. */
export function tooth(): Uint8Array {
	if (paper) return paper;
	const n = TILE * TILE;
	const mask = TILE - 1;
	let seed = 20261227;
	// Always the same paper: a stroke keeps its points.
	const random = () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const noise = () => Float32Array.from({ length: n }, () => random() - 0.5);
	// Wraps around the edges, so the tile repeats without a seam.
	const blur = (src: Float32Array, r: number) => {
		const pass = (from: Float32Array, at: (x: number, y: number, d: number) => number) => {
			const to = new Float32Array(n);
			for (let y = 0; y < TILE; y++)
				for (let x = 0; x < TILE; x++) {
					let sum = 0;
					for (let d = -r; d <= r; d++) sum += from[at(x, y, d)]!;
					to[y * TILE + x] = sum / (2 * r + 1);
				}
			return to;
		};
		return pass(pass(src, (x, y, d) => y * TILE + ((x + d) & mask)), (x, y, d) => ((y + d) & mask) * TILE + x);
	};
	const even = (v: Float32Array) => {
		const mean = v.reduce((a, b) => a + b, 0) / n;
		const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / n) || 1;
		return v.map((x) => (x - mean) / sd);
	};
	const white = noise();
	const slow = blur(white, 1);
	const fine = even(white.map((v, i) => v - slow[i]!));
	const ridges = even(blur(noise(), 1));
	const height = fine.map((v, i) => v * 0.7 + ridges[i]! * 0.5);
	const order = Uint32Array.from({ length: n }, (_x, i) => i).sort((a, b) => height[a]! - height[b]!);
	paper = new Uint8Array(n);
	order.forEach((at, i) => (paper![at] = Math.floor((i * LEVELS) / n)));
	return paper;
}
