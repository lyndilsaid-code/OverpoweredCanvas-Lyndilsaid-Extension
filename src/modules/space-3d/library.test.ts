import { describe, expect, it } from "vitest";
import { insideShapes, layoutInside, levelsOf, onFoot, toRoom, feetOf, eyeAt, type Inside } from "./inside";
import { calm, floorsAt, floorSeen, GALLERY, levelsFor, settle, share, walk, wayTo, type Levels, type Spot } from "./library";
import { CAP } from "./towers";

const room: Levels = { wide: 6, deep: 6, ups: [0, 2, 4.2], run: 1.4 };
const lay = (edges: Record<string, string[]>, more = {}) => layoutInside({ tops: ["R"], kids: (id) => edges[id] ?? [] }, { card: 200, high: () => 0.4, saved: "", real: false, library: true, condensed: false, theme: "mixed", ...more });
const names = (n: number, p = "a") => Array.from({ length: n }, (_, i) => `${p}${i}`);
/** Each on foot from the one before: no step higher than a stair, none off an edge. */
const steady = (r: Levels, pts: Spot[]): string => {
	for (let i = 1; i < pts.length; i++) {
		const end = walk(r, pts[i - 1]!, pts[i]!.x, pts[i]!.z);
		if (Math.hypot(end.x - pts[i]!.x, end.z - pts[i]!.z, end.up - pts[i]!.up) > 0.15) return `${JSON.stringify(pts[i - 1])} -> ${JSON.stringify(pts[i])}: stopped at ${JSON.stringify(end)}`;
	}
	return "";
};

describe("rooms on several levels (27 Dec)", () => {
	it("shares out in order and evenly", () => {
		const one = () => 1;
		expect(share(names(6), 4, one).map((g) => g.length).sort()).toEqual([1, 1, 2, 2]);
		expect(share(names(6), 4, one).flat()).toEqual(names(6));
		expect(share(names(2), 4, one)).toEqual([["a0"], ["a1"]]);
		expect(share([5, 1, 1, 1], 2, (v) => v)).toEqual([[5], [1, 1, 1]]);
		expect(share([], 4, one)).toEqual([]);
	});
	it("the stairs are walked up and down, the galleries have edges", () => {
		const foot = { x: -2.5, z: 1.6, up: 0 };
		const top = walk(room, foot, -2.5, -1.6);
		expect(top.up).toBeCloseTo(2);
		expect(walk(room, top, -2.5, 1.6).up).toBeCloseTo(0);
		// Not off the gallery, and not up the side of the stairs.
		const edge = walk(room, { x: 0, z: -2.5, up: 2 }, 0, 2.5);
		expect(edge.up).toBe(2);
		expect(edge.z).toBeLessThan(-3 + GALLERY + 0.01);
		expect(walk(room, { x: 0, z: -1, up: 0 }, -2.8, -1).x).toBeGreaterThan(-3 + GALLERY - 0.01);
		expect(floorsAt(room, 0, 0)).toEqual([0]);
		expect(settle(room, { x: 0, z: -1.4, up: 2 })).toMatchObject({ up: 2 });
	});
	it("from anywhere to anywhere on foot", () => {
		const spots: Spot[] = [];
		for (const up of [0, 1, 2]) for (const [x, z] of [[0, -2.5], [2.5, 0], [0, 2.5], [2.5, 2.5], [-2.5, -2.5], [-2.5, 2.5]] as const) spots.push({ x, z, up: room.ups[up]! });
		spots.push({ x: 0, z: 0, up: 0 });
		for (const a of spots) for (const b of spots) if (a.up || b.up) expect(steady(room, wayTo(room, a, b)), JSON.stringify([a, b])).toBe("");
	});
	it("a tap finds the floor it falls on, not one behind a gallery", () => {
		expect(floorSeen(room, { x: 0, z: 2, up: 0.95 }, { x: 0, z: -1, up: -0.5 })).toMatchObject({ up: 0 });
		expect(floorSeen(room, { x: 0, z: 2.5, up: 2.95 }, { x: 0, z: -1, up: -0.19 })).toMatchObject({ up: 2 });
		expect(floorSeen(room, { x: 0, z: -2.5, up: 0.95 }, { x: 0, z: 0.01, up: 1 })).toBeNull();
	});
	it("doors on every level and wall, the name in the middle, every room reached", () => {
		const edges: Record<string, string[]> = { R: names(18) };
		for (const k of names(18)) edges[k] = names(3, `${k}-`);
		const s: Inside = lay(edges);
		const r = s.sites.get("R")!;
		expect(r.ups.length).toBe(levelsFor(18));
		const at = new Map<string, number>();
		for (const d of r.doors) at.set(`${d.up},${d.side}`, (at.get(`${d.up},${d.side}`) ?? 0) + 1);
		expect(at.size).toBe(9);
		expect(Math.max(...at.values())).toBe(2);
		// No door on the wall of the stairs; those behind an upper door are at its height.
		expect(r.doors.some((d) => d.side === 1)).toBe(false);
		for (const d of r.doors) {
			expect(s.sites.get(d.id)!.floor).toBeCloseTo(r.floor - d.up * 200);
			const go = onFoot(s, r, { x: r.x, y: r.floor - 190, z: r.z }, { ...s.doorways.get(d.id)!.path[0]!, y: s.doorways.get(d.id)!.path[0]!.y - 190 });
			expect(steady(levelsOf(s, r), go.map((c) => feetOf(s, r, eyeAt(c))))).toBe("");
		}
		// The name: four sides round the middle, over the head, over no door.
		const signs = ["R", ...[1, 2, 3].map((k) => `${CAP}${k} R`)].map((b) => toRoom(r, s.pos.get(b)!));
		for (const p of signs) {
			expect(Math.hypot(p.x, p.z)).toBeLessThan(120);
			expect(p.y).toBeGreaterThan(1.35 * 200);
			expect(p.y).toBeLessThan(r.high);
		}
		for (const [id, w] of s.roomOf) if (!id.startsWith(CAP)) expect(s.sites.has(w), id).toBe(true);
	});
	it("a room of an ordinary note, with four to six children, has a gallery already", () => {
		for (const n of [4, 5, 6]) expect(lay({ R: names(n), ...Object.fromEntries(names(n).map((k) => [k, [`${k}-x`]])) }).sites.get("R")!.ups.length).toBe(2);
		expect(lay({ R: names(3) }).sites.get("R")!.ups.length).toBe(1);
	});
	it("a small room stays low, its bare walls hold books; all draws whole, condensed too", () => {
		const edges: Record<string, string[]> = { R: names(2), a0: names(30, "b"), a1: names(3, "c"), b1: names(2, "d") };
		expect(lay(edges).sites.get("R")!.ups).toEqual([0]);
		expect(lay(edges).sites.get("R")!.books.length).toBeGreaterThan(0);
		for (const condensed of [false, true]) {
			const s = lay(edges, { condensed });
			const { data } = insideShapes(s, s.sites.keys(), { tone: calm, dark: [0, 0, 0], of: () => [1, 0, 0] });
			expect(data.length).toBeGreaterThan(0);
			expect(data.every(Number.isFinite)).toBe(true);
			for (const id of [...edges.a0!, ...edges.a1!]) expect(s.pos.has(id)).toBe(true);
		}
	});
	it("quiet colors are quieter, and still apart", () => {
		const spread = (c: readonly number[]) => Math.max(...c) - Math.min(...c);
		const [red, green] = [calm([0.95, 0.2, 0.2]), calm([0.2, 0.8, 0.3])];
		expect(spread(red)).toBeLessThan(0.75 * 0.4);
		expect(Math.hypot(...red.map((v, i) => v - green[i]!))).toBeGreaterThan(0.2);
	});
});
