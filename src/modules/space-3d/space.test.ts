import { describe, expect, it } from "vitest";
import { axes, eye, mix, pan, project, type Camera } from "./camera";
import { branchOf, layoutSpace, pathTo, type SpaceTree } from "./layout";

const tree = (edges: Record<string, string[]>, tops = ["R"]): SpaceTree => ({ tops, kids: (id) => edges[id] ?? [] });
const T = tree({ R: ["A", "B", "C"], A: ["A1", "A2"], B: ["B1"] });
const O = { cardRoom: 240, levelGap: 200 };

describe("cone tree", () => {
	it("puts children one level below on a circle, the first one in front", () => {
		const p = layoutSpace(T, "cone", O);
		const R = p.pos.get("R")!;
		for (const k of ["A", "B", "C"]) expect(p.pos.get(k)!.y).toBe(R.y + 200);
		const ds = ["A", "B", "C"].map((k) => Math.hypot(p.pos.get(k)!.x - R.x, p.pos.get(k)!.z - R.z));
		expect(Math.max(...ds) - Math.min(...ds)).toBeLessThan(1e-6);
		// A faces the viewer (largest z).
		expect(p.pos.get("A")!.z).toBeGreaterThan(p.pos.get("B")!.z);
		expect(p.pos.get("A")!.z).toBeGreaterThan(p.pos.get("C")!.z);
		// A single child sits straight under its mother.
		expect(p.pos.get("B1")!.x).toBeCloseTo(p.pos.get("B")!.x);
		expect(p.pos.get("B1")!.z).toBeCloseTo(p.pos.get("B")!.z);
	});
	it("keeps sibling cards apart (circle wide enough)", () => {
		const big = tree({ R: Array.from({ length: 12 }, (_, i) => `k${i}`) });
		const p = layoutSpace(big, "cone", O);
		const pts = [...Array(12).keys()].map((i) => p.pos.get(`k${i}`)!);
		let min = Infinity;
		for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) min = Math.min(min, Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.z - pts[j]!.z));
		expect(min).toBeGreaterThan(200);
	});
	it("a spin turns a circle", () => {
		const p = layoutSpace(T, "cone", { ...O, spins: new Map([["R", Math.PI]]) });
		const q = layoutSpace(T, "cone", O);
		expect(p.pos.get("A")!.z).toBeCloseTo(-q.pos.get("A")!.z + 2 * q.pos.get("R")!.z);
	});
	it("visits each card once even with a loop", () => {
		const loop = tree({ R: ["A"], A: ["R", "B"] });
		const p = layoutSpace(loop, "cone", O);
		expect([...p.pos.keys()].sort()).toEqual(["A", "B", "R"]);
	});
	it("several roots side by side", () => {
		const p = layoutSpace(tree({ R: ["A"], S: ["B"] }, ["R", "S"]), "cone", O);
		expect(p.pos.get("R")!.y).toBe(p.pos.get("S")!.y);
		expect(Math.hypot(p.pos.get("R")!.x - p.pos.get("S")!.x, p.pos.get("R")!.z - p.pos.get("S")!.z)).toBeGreaterThan(200);
	});
});

describe("sphere", () => {
	it("root at the center, levels on growing spheres", () => {
		const p = layoutSpace(T, "sphere", O);
		const R = p.pos.get("R")!;
		expect(Math.hypot(R.x, R.y, R.z)).toBeCloseTo(0);
		const r1 = Math.hypot(...Object.values(p.pos.get("A")!));
		const r2 = Math.hypot(...Object.values(p.pos.get("A1")!));
		expect(r2).toBeGreaterThan(r1 + 100);
		expect(Math.hypot(...Object.values(p.pos.get("B")!))).toBeCloseTo(r1);
	});
});

describe("branch and path", () => {
	it("branch holds the card and everything under it; path goes from the top", () => {
		const p = layoutSpace(T, "cone", O);
		expect([...branchOf(p, "A")].sort()).toEqual(["A", "A1", "A2"]);
		expect(pathTo(p, "A2")).toEqual(["R", "A", "A2"]);
	});
});

describe("camera", () => {
	const c: Camera = { yaw: 0, pitch: 0, dist: 1000, target: { x: 0, y: 0, z: 0 } };
	it("the target shows at the center, right is right, down is down", () => {
		const p = project({ x: 0, y: 0, z: 0 }, c, 400, 300, 1000)!;
		expect(p.x).toBeCloseTo(400);
		expect(p.y).toBeCloseTo(300);
		expect(p.scale).toBeCloseTo(1);
		expect(project({ x: 100, y: 0, z: 0 }, c, 400, 300, 1000)!.x).toBeGreaterThan(400);
		expect(project({ x: 0, y: 100, z: 0 }, c, 400, 300, 1000)!.y).toBeGreaterThan(300);
		expect(project({ x: 0, y: 0, z: 200 }, c, 400, 300, 1000)!.scale).toBeGreaterThan(1);
	});
	it("points behind the eye are not shown", () => {
		expect(project({ x: 0, y: 0, z: 2000 }, c, 400, 300, 1000)).toBeNull();
	});
	it("pitch up looks down from above; axes stay unit and orthogonal", () => {
		const up = { ...c, pitch: 0.8, yaw: 1.1 };
		expect(eye(up).y).toBeLessThan(0);
		const { f, r, d } = axes(up);
		const dot = (a: typeof f, b: typeof f) => a.x * b.x + a.y * b.y + a.z * b.z;
		expect(dot(f, r)).toBeCloseTo(0);
		expect(dot(f, d)).toBeCloseTo(0);
		expect(dot(r, d)).toBeCloseTo(0);
		expect(dot(d, d)).toBeCloseTo(1);
	});
	it("pan follows the finger; mix takes the short way round", () => {
		const moved = pan(c, 100, 0, 1000);
		expect(project({ x: 0, y: 0, z: 0 }, moved, 400, 300, 1000)!.x).toBeCloseTo(500);
		const m = mix({ ...c, yaw: 3 }, { ...c, yaw: -3 }, 0.5);
		expect(Math.abs(Math.cos(m.yaw) + 1)).toBeLessThan(0.02);
	});
});
