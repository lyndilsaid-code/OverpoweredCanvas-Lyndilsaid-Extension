import { describe, expect, it } from "vitest";
import { FURNITURE } from "./furniture";
import { type Inside, type InsideRoom, type Way, doorLeaves, insideShapes, layoutInside, throughDoor } from "./inside";
import type { SpaceTree } from "./layout";
import { allLooks, SPACE_THEMES } from "./themes";
import type { Vec3 } from "./layout";

const CARD = 220;
const edgesOf = (n: number, wide: number) => {
	const edges: Record<string, string[]> = {};
	for (let i = 1; i < n; i++) (edges[i <= wide ? "R" : `n${Math.ceil(i / wide) - 1}`] ??= []).push(`n${i}`);
	return edges;
};
const tree = (edges: Record<string, string[]>, tops = ["R"]): SpaceTree => ({ tops, kids: (id) => edges[id] ?? [] });
const lay = (edges: Record<string, string[]>, more: Partial<Parameters<typeof layoutInside>[1]> = {}, tops = ["R"]) =>
	layoutInside(tree(edges, tops), { card: CARD, high: (id) => 0.25 + (id.length % 3) * 0.4, saved: "", real: true, condensed: false, theme: "mixed", ...more });

interface Box { of: string; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
const roomBox = (r: InsideRoom): Box => {
	const [w, d] = r.turn % 2 ? [r.deep, r.wide] : [r.wide, r.deep];
	return { of: `room ${r.id}`, x0: r.x - w / 2, x1: r.x + w / 2, z0: r.z - d / 2, z1: r.z + d / 2, y0: r.floor - r.high, y1: r.floor };
};
/** The corridor of a door in short pieces, so that a climbing one takes only the space it goes through. */
const wayBoxes = (w: Way): Box[] => {
	const out: Box[] = [];
	const wide = 0.4 * CARD;
	const push = (a: Vec3, b: Vec3) => out.push({ of: `way ${w.id}`, x0: Math.min(a.x, b.x) - wide, x1: Math.max(a.x, b.x) + wide, z0: Math.min(a.z, b.z) - wide, z1: Math.max(a.z, b.z) + wide, y0: Math.min(a.y, b.y) - 1.35 * CARD, y1: Math.max(a.y, b.y) });
	const inside = (p: Vec3, to: Vec3): Vec3 => {
		const l = Math.hypot(to.x - p.x, to.z - p.z) || 1;
		return { x: p.x + ((to.x - p.x) / l) * wide * 1.02, y: p.y, z: p.z + ((to.z - p.z) / l) * wide * 1.02 };
	};
	const path = [...w.path];
	path[0] = inside(path[0]!, path[1]!);
	path[path.length - 1] = inside(path.at(-1)!, path.at(-2)!);
	for (let i = 1; i < path.length; i++) for (let k = 0; k < 40; k++) {
		const at = (t: number): Vec3 => ({ x: path[i - 1]!.x + (path[i]!.x - path[i - 1]!.x) * t, y: path[i - 1]!.y + (path[i]!.y - path[i - 1]!.y) * t, z: path[i - 1]!.z + (path[i]!.z - path[i - 1]!.z) * t });
		push(at(k / 40), at((k + 1) / 40));
	}
	return out;
};
const clashes = (s: Inside): string[] => {
	const boxes = [...[...s.sites.values()].map(roomBox), ...[...s.doorways.values()].flatMap(wayBoxes)].sort((a, b) => a.x0 - b.x0);
	const bad = new Set<string>();
	const e = 0.01 * CARD;
	for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length && boxes[j]!.x0 < boxes[i]!.x1 - e; j++) {
		const [a, b] = [boxes[i]!, boxes[j]!];
		if (a.of !== b.of && a.z0 < b.z1 - e && b.z0 < a.z1 - e && a.y0 < b.y1 - e && b.y0 < a.y1 - e) bad.add(`${a.of} / ${b.of}`);
	}
	return [...bad];
};

describe("furnished rooms from inside", () => {
	const maps: [string, Record<string, string[]>][] = [["bushy", edgesOf(400, 6)], ["deep", edgesOf(120, 2)], ["wide", edgesOf(200, 14)], ["chain", edgesOf(12, 1)]];
	for (const [name, edges] of maps) for (const condensed of [false, true]) it(`a building where nothing shares space: ${name}${condensed ? ", condensed" : ""}`, () => {
		const s = lay(edges, { condensed });
		expect([...s.doorways.values()].filter((w) => !w.corridor).map((w) => w.id)).toEqual([]);
		expect(clashes(s)).toEqual([]);
	});
	it("every card hangs in a room, its mother's own", () => {
		const edges = edgesOf(300, 5);
		for (const real of [false, true]) for (const condensed of [false, true]) {
			const s = lay(edges, { real, condensed });
			for (let i = 1; i < 300; i++) {
				const id = `n${i}`;
				expect(s.pos.has(id), id).toBe(true);
				const [room, mother] = [s.roomOf.get(id)!, s.parent.get(id)!];
				// Condensed: a card whose children have none has them on a shelf of the room it is in.
				expect(room === mother || (condensed && room === s.parent.get(mother))).toBe(true);
			}
		}
	});
	it("each door's walk starts in the mother's room and ends in the child's, and back", () => {
		const s = lay(edgesOf(200, 6), { condensed: true });
		const isIn = (r: InsideRoom, x: number, z: number) => { const b = roomBox(r); return x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1; };
		for (const w of s.doorways.values()) {
			const go = throughDoor(s, w.id, false);
			const back = throughDoor(s, w.id, true);
			const eye = (c: (typeof go)[number]) => ({ x: c.target.x + Math.sin(c.yaw) * Math.cos(c.pitch) * c.dist, z: c.target.z + Math.cos(c.yaw) * Math.cos(c.pitch) * c.dist });
			const [a, b] = [eye(go[0]!), eye(go.at(-1)!)];
			expect(isIn(s.sites.get(w.mother)!, a.x, a.z), w.id).toBe(true);
			expect(isIn(s.sites.get(w.id)!, b.x, b.z), w.id).toBe(true);
			expect(eye(back[0]!).x).toBeCloseTo(b.x);
			expect(eye(back.at(-1)!).z).toBeCloseTo(a.z);
		}
	});
	it("styles change neither the objects nor where the cards are, and draw whole", () => {
		const edges = edgesOf(80, 5);
		const plain = lay(edges);
		const tone = (c: readonly [number, number, number]) => c as [number, number, number];
		for (const theme of SPACE_THEMES) {
			const s = lay(edges, { theme });
			expect([...s.loci]).toEqual([...plain.loci]);
			expect([...s.pos]).toEqual([...plain.pos]);
			const colors = { tone, dark: [0, 0, 0] as [number, number, number], of: () => [1, 0, 0] as [number, number, number] };
			expect(insideShapes(s, s.sites.keys(), colors).data.every(Number.isFinite)).toBe(true);
			expect(doorLeaves(s, [...s.doorways.keys()].map((id) => ({ id, open: 0.5 })), colors).every(Number.isFinite)).toBe(true);
		}
		const names = new Set(FURNITURE.map(([n]) => n));
		for (const l of allLooks()) for (const p of l.pieces) expect(names.has(p), `${l.name}: ${p}`).toBe(true);
	});
	it("several first cards share a hall; no cards, no rooms", () => {
		const s = lay({ A: ["a1"], B: ["b1", "b2"] }, {}, ["A", "B"]);
		expect(s.sites.size).toBe(3);
		expect(s.roomOf.get("A")).toBe(s.roomOf.get("B"));
		expect(lay({}, {}, []).sites.size).toBe(0);
	});
	it("1,500 cards are quick", () => {
		const t = performance.now();
		lay(edgesOf(1500, 5));
		expect(performance.now() - t).toBeLessThan(4000);
	});
});
