import { describe, expect, it } from "vitest";
import { clampSpeed, panFake, pinchFake, speedLabel } from "./gain";

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("nav speed", () => {
	it("moves one finger k times as far", () => {
		expect(panFake({ x: 10, y: 10 }, { x: 10, y: 10 }, { x: 20, y: 5 }, 2)).toEqual({ x: 30, y: 0 });
		expect(panFake({ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 4, y: 0 }, 1)).toEqual({ x: 9, y: 5 });
	});

	it("starts a pinch where the views saw the fingers", () => {
		const a = { x: 0, y: 0 };
		const b = { x: 100, y: 0 };
		const fa = { x: 10, y: 0 };
		const [p, q] = pinchFake(a, b, fa, b, a, b, 3);
		expect(p.x).toBeCloseTo(10);
		expect(q.x).toBeCloseTo(100);
	});

	it("zooms ratio ** k and pans as far as the fingers", () => {
		const [p, q] = pinchFake({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: -50, y: 10 }, { x: 150, y: 10 }, 2);
		expect(dist(p, q)).toBeCloseTo(400);
		expect((p.y + q.y) / 2).toBeCloseTo(10);
		expect((p.x + q.x) / 2).toBeCloseTo(50);
	});

	it("keeps the turn of the fingers", () => {
		const [p, q] = pinchFake({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: -50 }, { x: 50, y: 50 }, 2);
		expect(p.x).toBeCloseTo(50);
		expect(q.y - p.y).toBeCloseTo(100);
	});

	it("is the plain gesture at speed 1", () => {
		const [p, q] = pinchFake({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 3 }, { x: 140, y: 9 }, 1);
		expect(p.x).toBeCloseTo(10);
		expect(p.y).toBeCloseTo(3);
		expect(q.x).toBeCloseTo(140);
		expect(q.y).toBeCloseTo(9);
	});

	it("keeps the setting in range", () => {
		expect(clampSpeed(9)).toBe(4);
		expect(clampSpeed("x")).toBe(1);
		expect(clampSpeed(1.5)).toBe(1.5);
		expect(speedLabel(1.5)).toBe("×1.5");
	});
});
