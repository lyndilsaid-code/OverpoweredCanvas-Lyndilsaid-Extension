import { describe, expect, it } from "vitest";
import { applyQuad, dropIndex, hitWall, layoutRoom, moveCard, wallPoint, wallYaw, wallsOf } from "./rooms";
import { axes, project } from "./camera";

describe("walls", () => {
	it("nothing stored: a quarter per wall, in order", () => {
		expect(wallsOf(["a", "b", "c", "d", "e", "f", "g", "h"], undefined)).toEqual([["a", "b"], ["c", "d"], ["e", "f"], ["g", "h"]]);
		expect(wallsOf(["a", "b"], undefined)).toEqual([["a"], ["b"], [], []]);
	});
	it("stored order kept; gone cards dropped; new cards on the emptiest wall", () => {
		const w = wallsOf(["a", "b", "c", "n"], [["c", "x"], ["a", "b"], [], []]);
		expect(w).toEqual([["c"], ["a", "b"], ["n"], []]);
	});
	it("moving a card to another wall, at a place", () => {
		expect(moveCard([["a", "b"], ["c"], [], []], "a", 1, 1)).toEqual([["b"], ["c", "a"], [], []]);
	});
});

describe("room layout", () => {
	const o = { cardWidth: 200, gap: 40, margin: 120 };
	it("cards on their wall, inside it, rows not overlapping", () => {
		const room = layoutRoom([["a", "b", "c", "d", "e"], ["f"], [], []], () => 100, o);
		for (const s of room.slots) {
			expect(s.u).toBeGreaterThanOrEqual(0);
			expect(s.u + s.w).toBeLessThanOrEqual(room.S);
			expect(s.v + s.h).toBeLessThanOrEqual(room.H);
		}
		const a = room.slots.filter((s) => s.wall === 0);
		for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
			const p = a[i]!;
			const q = a[j]!;
			const overlap = p.u < q.u + q.w && q.u < p.u + p.w && p.v < q.v + q.h && q.v < p.v + p.h;
			expect(overlap).toBe(false);
		}
	});
	it("the room's own card above the front wall's cards, the way back under the back wall's", () => {
		const room = layoutRoom([["a", "b"], [], ["c"], []], () => 100, o, { title: { id: "T", w: 300, h: 80 }, back: { id: "B", w: 200, h: 60 } });
		const a = room.slots.find((s) => s.id === "a")!;
		const c = room.slots.find((s) => s.id === "c")!;
		expect(room.title!.v + room.title!.h).toBeLessThan(a.v);
		expect(room.back!.v).toBeGreaterThan(c.v + c.h);
		expect(room.back!.v + room.back!.h).toBeLessThanOrEqual(room.H);
	});
	it("a crowded wall makes the room bigger", () => {
		const many = Array.from({ length: 40 }, (_, i) => `k${i}`);
		const room = layoutRoom([many, [], [], []], () => 100, o);
		expect(room.S).toBeGreaterThan(1600);
	});
	it("a drop goes before or after the nearest card", () => {
		const room = layoutRoom([["a", "b", "c"], [], [], []], () => 100, o);
		const b = room.slots.find((s) => s.id === "b")!;
		expect(dropIndex(room, 0, b.u + 10, b.v + 50, "x")).toBe(1);
		expect(dropIndex(room, 0, b.u + b.w - 10, b.v + 50, "x")).toBe(2);
		expect(dropIndex(room, 2, 0, 0, "x")).toBe(0);
	});
});

describe("walls in space", () => {
	it("looking at a wall straight, its middle is in the middle of the screen and u goes right", () => {
		const S = 2000;
		const H = 1000;
		for (let k = 0; k < 4; k++) {
			const cam = { yaw: wallYaw(k), pitch: 0, dist: 1, target: { x: 0, y: 0, z: 0 } };
			const ax = axes(cam);
			// The eye is near the middle, the target 1 unit behind it.
			const mid = project(wallPoint(k, S / 2, H / 2, S, H), cam, 400, 300, 800)!;
			expect(mid.x).toBeCloseTo(400, 0);
			expect(mid.y).toBeCloseTo(300, 0);
			const right = project(wallPoint(k, S / 2 + 200, H / 2, S, H), cam, 400, 300, 800)!;
			expect(right.x).toBeGreaterThan(mid.x);
			const down = project(wallPoint(k, S / 2, H / 2 + 200, S, H), cam, 400, 300, 800)!;
			expect(down.y).toBeGreaterThan(mid.y);
			expect(ax.f.y).toBeCloseTo(0);
		}
	});
	it("a ray straight ahead meets the wall in front, at its middle", () => {
		const S = 2000;
		const H = 1000;
		for (let k = 0; k < 4; k++) {
			const { f } = axes({ yaw: wallYaw(k), pitch: 0, dist: 1, target: { x: 0, y: 0, z: 0 } });
			const hit = hitWall({ x: 0, y: 0, z: 0 }, f, S, H)!;
			expect(hit.wall).toBe(k);
			expect(hit.u).toBeCloseTo(S / 2);
			expect(hit.v).toBeCloseTo(H / 2);
		}
	});
});

describe("flat cards on screen", () => {
	it("matrix3d maps the corners of the card onto the quad", () => {
		const quad = [
			{ x: 100, y: 50 },
			{ x: 300, y: 70 },
			{ x: 290, y: 200 },
			{ x: 110, y: 230 },
		];
		const corners: [number, number][] = [[0, 0], [200, 0], [200, 120], [0, 120]];
		corners.forEach(([x, y], i) => {
			const p = applyQuad(200, 120, quad, x, y);
			expect(p.x).toBeCloseTo(quad[i]!.x, 3);
			expect(p.y).toBeCloseTo(quad[i]!.y, 3);
		});
	});
});
