/**
 * The 3D view's camera (23 Dec spec, session 15): an orbit around a target point, and the
 * projection of world points onto the screen. Pure math, shared by every 3D sub-mode.
 */
import type { Vec3 } from "./layout";

export interface Camera {
	/** Turn around the vertical axis (radians). */
	yaw: number;
	/** Height of the eye: positive looks down from above (radians, kept within ±1.4). */
	pitch: number;
	/** Distance from the eye to the target. */
	dist: number;
	target: Vec3;
	/** Zoomed without end: what is near is so in proportion to the distance, not in units. */
	deep?: boolean;
}

export interface Projected {
	x: number;
	y: number;
	/** Screen pixels per world unit at that point. */
	scale: number;
	/** Distance in front of the eye. */
	depth: number;
}

export const PITCH_MAX = 1.4;
export const NEAR = 40;

export function eye(c: Camera): Vec3 {
	const cp = Math.cos(c.pitch);
	return { x: c.target.x + c.dist * Math.sin(c.yaw) * cp, y: c.target.y - c.dist * Math.sin(c.pitch), z: c.target.z + c.dist * Math.cos(c.yaw) * cp };
}

/** Axes of the eye: forward, right and down (unit vectors). */
export function axes(c: Camera): { f: Vec3; r: Vec3; d: Vec3 } {
	const cp = Math.cos(c.pitch);
	const sp = Math.sin(c.pitch);
	const f = { x: -Math.sin(c.yaw) * cp, y: sp, z: -Math.cos(c.yaw) * cp };
	const r = { x: Math.cos(c.yaw), y: 0, z: -Math.sin(c.yaw) };
	// down = r × f
	const d = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
	return { f, r, d };
}

/**
 * Where a world point shows: `focal` is the screen distance (pixels) at which one world unit
 * is one pixel. Points behind the eye (or too close) give null.
 */
export function project(p: Vec3, c: Camera, cx: number, cy: number, focal: number, ax = axes(c), e = eye(c)): Projected | null {
	const dx = p.x - e.x;
	const dy = p.y - e.y;
	const dz = p.z - e.z;
	const depth = dx * ax.f.x + dy * ax.f.y + dz * ax.f.z;
	if (depth < (c.deep ? c.dist * 0.03 : NEAR)) return null;
	const scale = focal / depth;
	return { x: cx + (dx * ax.r.x + dy * ax.r.y + dz * ax.r.z) * scale, y: cy + (dx * ax.d.x + dy * ax.d.y + dz * ax.d.z) * scale, scale, depth };
}

/** The camera moved sideways on the screen by (sx, sy) pixels, at the target's distance. */
export function pan(c: Camera, sx: number, sy: number, focal: number): Camera {
	const { r, d } = axes(c);
	const k = c.dist / focal;
	return { ...c, target: { x: c.target.x - (r.x * sx + d.x * sy) * k, y: c.target.y - (r.y * sx + d.y * sy) * k, z: c.target.z - (r.z * sx + d.z * sy) * k } };
}

export function clampPitch(p: number): number {
	return Math.max(-PITCH_MAX, Math.min(PITCH_MAX, p));
}

/** In-between camera (t from 0 to 1); the shorter way round for the yaw. */
export function mix(a: Camera, b: Camera, t: number): Camera {
	let dy = b.yaw - a.yaw;
	dy = Math.atan2(Math.sin(dy), Math.cos(dy));
	const l = (x: number, y: number) => x + (y - x) * t;
	if (b.deep) {
		// Nearing a small place far off: it stays where it is on the screen while it grows.
		const dist = Math.exp(l(Math.log(a.dist), Math.log(b.dist)));
		const k = Math.abs(Math.log(a.dist / b.dist)) > 0.05 ? (dist - b.dist) / (a.dist - b.dist) : 1 - t;
		const to = (x: number, y: number) => y + (x - y) * k;
		return { yaw: a.yaw + dy * t, pitch: l(a.pitch, b.pitch), dist, target: { x: to(a.target.x, b.target.x), y: to(a.target.y, b.target.y), z: to(a.target.z, b.target.z) }, deep: true };
	}
	return { yaw: a.yaw + dy * t, pitch: l(a.pitch, b.pitch), dist: Math.exp(l(Math.log(a.dist), Math.log(b.dist))), target: { x: l(a.target.x, b.target.x), y: l(a.target.y, b.target.y), z: l(a.target.z, b.target.z) } };
}

/** Radius of the smallest sphere around `center` holding every point. */
export function reach(points: Iterable<Vec3>, center: Vec3): number {
	let r = 0;
	for (const p of points) r = Math.max(r, Math.hypot(p.x - center.x, p.y - center.y, p.z - center.z));
	return r;
}
