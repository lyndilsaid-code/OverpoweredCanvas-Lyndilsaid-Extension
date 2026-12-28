import { describe, expect, it } from "vitest";
import { applyQuad, carry, carryBack, common, dropIndex, fromWall, hitWall, layoutOneWall, layoutRoom, moveCard, passage, wallPoint, wallYaw, wallsOf } from "./rooms";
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
	it("the room's own card above the front wall's boards; the way back a door in the back wall", () => {
		const room = layoutRoom([["a", "b"], [], ["c", "d"], []], () => 100, o, { title: { id: "T", w: 300, h: 80 }, back: { id: "B", w: 200, h: 60 } });
		const a = room.slots.find((s) => s.id === "a")!;
		expect(room.title!.v).toBeGreaterThan(0);
		expect(room.title!.v + room.title!.h).toBeLessThan(a.v);
		const way = room.doors.find((d) => d.id === "B")!;
		expect(way.wall).toBe(2);
		expect(way.v + way.h).toBe(room.H);
		expect(room.back!.v + room.back!.h).toBeLessThan(way.v);
	});
	it("like the grid: cards in a row share a board and a height, a card with children is a box with its doorway", () => {
		const room = layoutRoom([["a", "b", "k", "c"], [], [], []], (id) => (id === "b" ? 180 : 100), o, { isDoor: (id) => id === "k" });
		expect(room.boards.map((b) => b.id)).toEqual([undefined, "k", undefined]);
		const [a, b, k, c] = ["a", "b", "k", "c"].map((id) => room.slots.find((s) => s.id === id)!) as [never, never, never, never] as { u: number; v: number; w: number; h: number }[];
		expect(a!.h).toBe(180);
		expect(b!.h).toBe(180);
		expect(a!.u < b!.u && b!.u < k!.u && k!.u < c!.u).toBe(true);
		expect(room.doors.map((d) => d.id)).toEqual(["k"]);
		const box = room.boards[1]!;
		const d = room.doors[0]!;
		expect(box.v + box.h).toBe(room.H);
		expect(d.u > box.u && d.u + d.w < box.u + box.w && d.v >= k!.v + k!.h).toBe(true);
		for (let i = 1; i < 3; i++) expect(room.boards[i]!.u).toBeGreaterThan(room.boards[i - 1]!.u + room.boards[i - 1]!.w);
	});
	it("all on one wall: one grid, and under it a door with a name plate for every card with children", () => {
		const ids = Array.from({ length: 14 }, (_, i) => `k${i}`);
		const doors = ids.filter((_, i) => i % 2);
		const room = layoutOneWall(ids, (id) => (id === "k3" ? 260 : 100), o, { isDoor: (id) => doors.includes(id), title: { id: "T", w: 300, h: 80 }, back: { id: "B", w: 200, h: 60 } });
		expect(room.slots.map((s) => s.id)).toEqual(ids);
		expect(room.doors.map((d) => d.id)).toEqual([...doors, "B"]);
		const front = [...room.slots, ...room.plates!, ...room.doors.filter((d) => d.wall === 0), room.title!];
		for (const [i, p] of front.entries()) {
			expect(p.wall).toBe(0);
			expect(p.u >= 0 && p.v >= 0 && p.u + p.w <= room.S && p.v + p.h <= room.H + 1e-6).toBe(true);
			for (const q of front.slice(i + 1)) expect(p.u < q.u + q.w && q.u < p.u + p.w && p.v < q.v + q.h && q.v < p.v + p.h, `${p.id} over ${q.id}`).toBe(false);
		}
		const low = Math.max(...room.slots.map((s) => s.v + s.h));
		for (const p of room.plates!) {
			const d = room.doors.find((x) => x.id === p.id)!;
			expect(p.v).toBeGreaterThan(low);
			expect(d.v).toBeGreaterThan(p.v);
			expect(d.v + d.h).toBeCloseTo(room.H);
		}
		expect(room.doors.at(-1)!.wall).toBe(2);
	});
	it("a crowded wall makes the room bigger", () => {
		const many = Array.from({ length: 40 }, (_, i) => `k${i}`);
		const room = layoutRoom([many, [], [], []], () => 100, o);
		expect(room.S).toBeGreaterThan(1240);
	});
	it("a drop goes before or after the nearest card", () => {
		const room = layoutRoom([["a", "b", "c"], [], [], []], () => 100, o);
		const b = room.slots.find((s) => s.id === "b")!;
		expect(dropIndex(room, 0, b.u + 10, b.v + 50, "x")).toBe(1);
		expect(dropIndex(room, 0, b.u + b.w - 10, b.v + 50, "x")).toBe(2);
		expect(dropIndex(room, 2, 0, 0, "x")).toBe(0);
	});
});

describe("through a doorway", () => {
	const o = { cardWidth: 200, gap: 40, margin: 120 };
	const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-6;
	it("walking straight in from any wall, you come out of the next room's back wall facing its front, and back again", () => {
		for (let k = 0; k < 4; k++) {
			const a = layoutRoom([0, 1, 2, 3].map((i) => (i === k ? ["x", "d"] : [])), () => 100, o, { isDoor: (id) => id === "d" });
			const b = layoutRoom([["y"], [], [], []], () => 700, o, { back: { id: "B", w: 200, h: 60 } });
			const da = a.doors[0]!;
			const db = b.doors[0]!;
			const p = passage(a, da, b, db);
			const at = { me: wallPoint(k, da.u + da.w / 2, a.H - 100, a.S, a.H, 45), yaw: wallYaw(k), pitch: 0.1 };
			expect(fromWall(k, at.me, a.S)).toBeCloseTo(45);
			const into = carry(p, at);
			expect(Math.cos(into.yaw)).toBeCloseTo(1);
			expect(fromWall(2, into.me, b.S)).toBeCloseTo(-85);
			expect(into.me.y).toBeCloseTo(b.H / 2 - 100);
			expect(near(carryBack(p, into).me, at.me)).toBe(true);
			expect(near(carry(passage(b, db, a, da), into).me, at.me)).toBe(true);
		}
	});
	it("the opening seen is what two outlines share", () => {
		const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
		const c = common(sq(0, 0, 10), sq(5, 5, 10).reverse());
		expect(Math.min(...c.map((p) => p.x))).toBe(5);
		expect(Math.max(...c.map((p) => p.x))).toBe(10);
		expect(common(sq(0, 0, 10), sq(20, 0, 5))).toEqual([]);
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
