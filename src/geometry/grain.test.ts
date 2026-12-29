import { describe, expect, it } from "vitest";
import { darkness, grainAreas, LEVELS, stepAlpha, TILE, tooth } from "./grain";
import type { InkPoint } from "./ink";

const line = (p: (i: number) => number, tilt = 0): InkPoint[] => Array.from({ length: 40 }, (_x, i) => ({ x: i * 4, y: Math.sin(i / 6) * 10, p: p(i), tiltX: tilt, tiltY: 0 }));
const steps = (a: number[][][]) => a.filter((r) => r.length).length;
const height = (rings: number[][]) => {
	const ys = rings.flatMap((r) => r.filter((_v, i) => i % 2));
	return Math.max(...ys) - Math.min(...ys);
};

describe("pencil grain", () => {
	it("blackens the paper evenly: each step has its share of the points", () => {
		const count = new Array<number>(LEVELS).fill(0);
		for (const v of tooth()) count[v]!++;
		for (const c of count) expect(c).toBe((TILE * TILE) / LEVELS);
	});
	it("gets darker with pressure", () => {
		expect(darkness(0.1)).toBeLessThan(darkness(0.5));
		expect(darkness(0.5)).toBeLessThan(darkness(1));
		expect(steps(grainAreas(line(() => 0.15), 6))).toBeLessThan(steps(grainAreas(line(() => 1), 6)));
	});
	it("fades at the edge: the darker the step, the narrower", () => {
		const a = grainAreas(line(() => 0.9), 6, 0).filter((r) => r.length);
		for (let i = 1; i < a.length; i++) expect(height(a[i]!)).toBeLessThan(height(a[i - 1]!));
	});
	it("shades with its side when tilted", () => {
		expect(height(grainAreas(line(() => 0.6, 65), 6)[0]!)).toBeGreaterThan(height(grainAreas(line(() => 0.6), 6)[0]!) + 6);
	});
	it("handles a dot, a stroke that turns back and one without pressure", () => {
		expect(grainAreas([{ x: 5, y: 5, p: 0.5 }, { x: 5.1, y: 5, p: 0.5 }], 6, 0)[0]!.length).toBeGreaterThan(0);
		const back = [...line(() => 0.5), ...line(() => 0.5).reverse()];
		for (const u of [true, false]) for (const rings of grainAreas(back, 6, 0, u)) for (const r of rings) expect(r.every(Number.isFinite)).toBe(true);
	});
	it("steps drawn one over the other give the average shade", () => {
		let shade = 0;
		for (let i = 0; i < 4; i++) shade += (1 - shade) * stepAlpha(i);
		expect(shade).toBeCloseTo(4 / LEVELS);
	});
});
