import { describe, expect, it } from "vitest";
import { bounds, eraseFrom, hitsStroke, inPolygon, lassoed, pack, recognize, simplifyPath, strokePath, transform, unpack, type InkPoint, sampleGrid, strokeOutline, withoutRepeats, throughSamples, withoutSteps } from "./ink";

const line = (n: number, fn: (t: number) => { x: number; y: number }): { x: number; y: number }[] => Array.from({ length: n }, (_, i) => fn(i / (n - 1)));
const ink = (pts: { x: number; y: number }[]): InkPoint[] => pts.map((p) => ({ ...p, p: 0.5 }));

describe("pack / unpack", () => {
	it("round-trips with and without tilt", () => {
		const pts: InkPoint[] = [
			{ x: 1.234, y: 5.678, p: 0.512 },
			{ x: 2, y: 3, p: 1.5, tiltX: 10, tiltY: -5 },
		];
		const packed = pack(pts);
		expect(packed).toEqual({ pts: [1.2, 5.7, 0.51, 2, 3, 1], tilt: [0, 0, 10, -5] });
		expect(unpack(packed.pts, packed.tilt)).toEqual([
			{ x: 1.2, y: 5.7, p: 0.51, tiltX: 0, tiltY: 0 },
			{ x: 2, y: 3, p: 1, tiltX: 10, tiltY: -5 },
		]);
		expect(pack([{ x: 0, y: 0, p: 0.5 }])).toEqual({ pts: [0, 0, 0.5] });
	});
});

describe("strokePath", () => {
	it("produces a closed outline for every tool", () => {
		const pts = ink(line(20, (t) => ({ x: t * 100, y: Math.sin(t * 6) * 10 })));
		for (const tool of ["pen", "pencil", "marker", "highlighter"] as const) {
			const d = strokePath(pts, tool, 6);
			expect(d.startsWith("M")).toBe(true);
			expect(d.endsWith("Z")).toBe(true);
		}
	});
});

describe("hit testing and erasing", () => {
	const stroke = ink(line(11, (t) => ({ x: t * 100, y: 0 })));
	it("hits within radius plus half the stroke size", () => {
		expect(hitsStroke({ x: 50, y: 6 }, 3, stroke, 6)).toBe(true);
		expect(hitsStroke({ x: 50, y: 20 }, 3, stroke, 6)).toBe(false);
	});
	it("splits a stroke where the eraser passes", () => {
		const runs = eraseFrom(stroke, { x: 50, y: 0 }, 15);
		expect(runs).toHaveLength(2);
		expect(runs[0]!.at(-1)!.x).toBe(30);
		expect(runs[1]![0]!.x).toBe(70);
		expect(eraseFrom(stroke, { x: 500, y: 0 }, 15)).toEqual([stroke]);
		expect(eraseFrom(stroke, { x: 50, y: 0 }, 1000)).toEqual([]);
	});
});

describe("lasso and transforms", () => {
	const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
	it("point in polygon", () => {
		expect(inPolygon({ x: 50, y: 50 }, square)).toBe(true);
		expect(inPolygon({ x: 150, y: 50 }, square)).toBe(false);
	});
	it("lassoes strokes that are mostly inside", () => {
		expect(lassoed([{ x: 10, y: 10 }, { x: 20, y: 20 }, { x: 200, y: 20 }], square)).toBe(true);
		expect(lassoed([{ x: 10, y: 10 }, { x: 200, y: 20 }, { x: 300, y: 20 }], square)).toBe(false);
	});
	it("scales around an origin and translates", () => {
		expect(transform([{ x: 10, y: 10 }], 5, 0, 2, { x: 0, y: 0 })).toEqual([{ x: 25, y: 20 }]);
		expect(bounds([{ x: 1, y: 2 }, { x: 5, y: -1 }], 1)).toEqual({ minX: 0, minY: -2, maxX: 6, maxY: 3 });
	});
});

describe("shape recognition", () => {
	const jitter = (pts: { x: number; y: number }[]) => pts.map((p, i) => ({ x: p.x + Math.sin(i * 1.7) * 1.5, y: p.y + Math.cos(i * 2.3) * 1.5 }));

	it("recognizes a circle", () => {
		const pts = jitter(line(60, (t) => ({ x: 100 + Math.cos(t * Math.PI * 2) * 80, y: 100 + Math.sin(t * Math.PI * 2) * 60 })));
		expect(recognize(pts)?.kind).toBe("ellipse");
	});

	it("recognizes a rectangle", () => {
		const corners = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 120 }, { x: 0, y: 120 }, { x: 0, y: 0 }];
		const pts: { x: number; y: number }[] = [];
		for (let i = 1; i < corners.length; i++) for (let k = 0; k < 15; k++) pts.push({ x: corners[i - 1]!.x + ((corners[i]!.x - corners[i - 1]!.x) * k) / 15, y: corners[i - 1]!.y + ((corners[i]!.y - corners[i - 1]!.y) * k) / 15 });
		expect(recognize(jitter(pts))?.kind).toBe("rectangle");
	});

	it("recognizes a triangle", () => {
		const corners = [{ x: 100, y: 0 }, { x: 200, y: 170 }, { x: 0, y: 170 }, { x: 100, y: 0 }];
		const pts: { x: number; y: number }[] = [];
		for (let i = 1; i < corners.length; i++) for (let k = 0; k < 15; k++) pts.push({ x: corners[i - 1]!.x + ((corners[i]!.x - corners[i - 1]!.x) * k) / 15, y: corners[i - 1]!.y + ((corners[i]!.y - corners[i - 1]!.y) * k) / 15 });
		expect(recognize(jitter(pts))?.kind).toBe("triangle");
	});

	it("recognizes lines and arrows", () => {
		expect(recognize(jitter(line(30, (t) => ({ x: t * 300, y: t * 40 }))))?.kind).toBe("line");
		const shaft = line(30, (t) => ({ x: t * 300, y: 0 }));
		const hook = [...line(8, (t) => ({ x: 300 - t * 40, y: -t * 30 })), ...line(8, (t) => ({ x: 260 + t * 40, y: -30 + t * 30 })), ...line(8, (t) => ({ x: 300 - t * 40, y: t * 30 }))];
		const arrow = recognize([...shaft, ...hook]);
		expect(arrow?.kind).toBe("arrow");
	});

	it("rejects scribbles and tiny strokes", () => {
		expect(recognize([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 1 }, { x: 5, y: 5 }])).toBeNull();
		const scribble = line(80, (t) => ({ x: t * 200, y: Math.sin(t * 40) * 60 }));
		expect(recognize(scribble)).toBeNull();
	});

	it("simplifies paths", () => {
		expect(simplifyPath(line(10, (t) => ({ x: t * 10, y: 0 })), 1)).toHaveLength(2);
	});
});

describe("strokes as the iPad sends them (27 Dec)", () => {
	// A slow curve in whole pixels, some stretches handed over twice.
	const curve = Array.from({ length: 160 }, (_, i) => ({ x: i * 1.3, y: 40 * Math.sin(i / 30) }));
	const grid = curve.map((c) => ({ x: Math.round(c.x), y: Math.round(c.y), p: 0.3 }));
	const twice = [...grid.slice(0, 60), ...grid.slice(48, 100), ...grid.slice(92)];
	const away = (p: { x: number; y: number }) => Math.min(...curve.map((c, i) => (i ? segment(p, curve[i - 1]!, c) : Infinity)));
	const segment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
		return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
	};
	const turning = (pts: { x: number; y: number }[]) => {
		let sum = 0;
		for (let i = 2; i < pts.length; i++) {
			const [a, b, c] = [pts[i - 2]!, pts[i - 1]!, pts[i]!];
			sum += Math.abs(Math.atan2((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x), (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)));
		}
		return sum;
	};

	it("a stretch traced twice is drawn once", () => {
		expect(withoutRepeats(twice)).toEqual(grid);
		expect(withoutRepeats(grid)).toBe(grid);
	});

	it("the pixels' staircase goes, the line stays where it was drawn", () => {
		expect(sampleGrid(grid, 3)).toBe(1);
		const even = withoutSteps(grid, 3);
		for (const p of even) expect(away(p)).toBeLessThan(0.9);
		expect(turning(even)).toBeLessThan(turning(grid) / 8);
		expect(even[0]).toMatchObject({ x: grid[0]!.x, y: grid[0]!.y });
		expect(even.at(-1)).toMatchObject({ x: grid.at(-1)!.x, y: grid.at(-1)!.y });
	});

	it("a corner stays a corner", () => {
		const corner = [...Array.from({ length: 40 }, (_, i) => ({ x: i * 2, y: 0, p: 0.5 })), ...Array.from({ length: 40 }, (_, i) => ({ x: 78, y: (i + 1) * 2, p: 0.5 }))];
		const near = Math.min(...withoutSteps(corner, 3).map((p) => Math.hypot(p.x - 78, p.y)));
		expect(near).toBeLessThan(2);
	});

	it("positions finer than a pixel, and shapes drawn point by point, are left alone", () => {
		const fine = curve.map((c) => ({ ...c, y: c.y + Math.sin(c.x * 7) * 0.05, p: 0.3 }));
		expect(withoutSteps(fine, 3)).toBe(fine);
		const far = Array.from({ length: 12 }, (_, i) => ({ x: i * 30, y: i % 2 ? 30 : 0, p: 0.5 }));
		expect(withoutSteps(far, 3)).toBe(far);
	});

	it("with smoothing 0 the outline has no gaps along the line", () => {
		const o = strokeOutline(twice, "pen", 2.5, 0);
		const inside = (x: number, y: number) => {
			let w = 0;
			o.forEach((a, i) => {
				const b = o[(i + 1) % o.length]!;
				const c = (b[0]! - a[0]!) * (y - a[1]!) - (x - a[0]!) * (b[1]! - a[1]!);
				if (a[1]! <= y) w += b[1]! > y && c > 0 ? 1 : 0;
				else w -= b[1]! <= y && c < 0 ? 1 : 0;
			});
			return w !== 0;
		};
		const line = withoutSteps(grid, 2.5);
		for (let i = 3; i < line.length - 1; i++) expect(inside(line[i]!.x, line[i]!.y), `point ${i}`).toBe(true);
		// Its two edges run along the line once, without going back or up and down the pixels.
		const long = (pts: { x: number; y: number }[]) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0), 0);
		const edge = o.map(([x, y]) => ({ x: x!, y: y! }));
		expect(long(edge) / long(curve)).toBeLessThan(2.15);
		expect(turning(edge)).toBeLessThan(40); // 208 before the fix
	});

	// 28 Dec: smoothing 0 still changed the strokes, small and fast writing most.
	const nearest = (o: number[][], p: { x: number; y: number }) => Math.min(...o.map((a, i) => segment(p, { x: a[0]!, y: a[1]! }, { x: o[(i + 1) % o.length]![0]!, y: o[(i + 1) % o.length]![1]! })));
	const covers = (o: number[][], x: number, y: number) => {
		let w = 0;
		o.forEach((a, i) => {
			const b = o[(i + 1) % o.length]!;
			const c = (b[0]! - a[0]!) * (y - a[1]!) - (x - a[0]!) * (b[1]! - a[1]!);
			if (a[1]! <= y) w += b[1]! > y && c > 0 ? 1 : 0;
			else w -= b[1]! <= y && c < 0 ? 1 : 0;
		});
		return w !== 0;
	};

	it("smoothing 0: the start of a small letter is not left out", () => {
		// A pen of 8: 4 px to the right and back, then down. The tip reaches half a pen beyond.
		const hook = [0, 1, 2, 3, 4, 3, 2, 1].map((x) => ({ x, y: 0, p: 0.5 })).concat(Array.from({ length: 30 }, (_, i) => ({ x: 0, y: i, p: 0.5 })));
		const o = strokeOutline(hook, "ballpoint", 8, 0, true);
		expect(covers(o, 7, 0.3)).toBe(true);
		expect(covers(o, 0, 32)).toBe(true);
	});

	it("smoothing 0: written fast, the line goes through every sample", () => {
		const loop = Array.from({ length: 24 }, (_, i) => ({ x: 20 * Math.cos(i * 0.9) + i * 3, y: 20 * Math.sin(i * 0.9), p: 0.5 }));
		const through = throughSamples(loop, 2);
		for (const p of loop) expect(through).toContainEqual(expect.objectContaining({ x: p.x, y: p.y }));
		// Between two samples it follows the bend instead of cutting it.
		const mid = (i: number) => ({ x: 20 * Math.cos((i + 0.5) * 0.9) + (i + 0.5) * 3, y: 20 * Math.sin((i + 0.5) * 0.9) });
		for (let i = 2; i < 20; i++) expect(Math.min(...through.map((p) => Math.hypot(p.x - mid(i).x, p.y - mid(i).y)))).toBeLessThan(1.5);
		// (A wave: the loops above cross themselves.)
		const wave = Array.from({ length: 24 }, (_, i) => ({ x: i * 12, y: 20 * Math.sin(i * 0.9), p: 0.5 }));
		const o = strokeOutline(wave, "ballpoint", 2, 0, true);
		for (const p of wave) expect(nearest(o, p)).toBeGreaterThan(0.7);
	});

	// 28 Dec, fourth report: small letters came out smaller, their points rounded off.
	describe("smoothing 0 keeps small writing as it was written", () => {
		const loops = (u: number) => ({ x: 100.3 + 4 * Math.cos(u * 6.283) + u * 6.4, y: 300.2 - 4 * Math.sin(u * 6.283) });
		const points = (u: number) => ({ x: 100.3 + u * 12.6, y: 300.2 - 14 * Math.abs(Math.sin(u * Math.PI)) });
		const fine = (f: typeof loops, step: number) => Array.from({ length: Math.ceil(6 / step) }, (_, i) => f(i * step));
		const off = (f: typeof loops, step: number) => {
			const line = withoutSteps(fine(f, step).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), p: 0.5 })), 2);
			const all = fine(f, 0.004).slice(3, -20).map((p) => Math.min(...line.map((b, i) => (i ? segment(p, line[i - 1]!, b) : Infinity))));
			return { mean: all.reduce((a, b) => a + b, 0) / all.length, most: Math.max(...all) };
		};
		it("loops of 8 px keep their size", () => expect(off(loops, 0.017).mean).toBeLessThan(0.2)); // 0.45 before
		it("points stay points", () => expect(off(points, 0.014).most).toBeLessThan(1)); // 1.8 before
	});

	it("smoothing 0: what is drawn stays while the pen goes on", () => {
		const whole = withoutSteps(grid, 3);
		for (let k = 30; k < grid.length; k += 7) {
			const part = withoutSteps(grid.slice(0, k), 3);
			for (let i = 0; i < part.length - 12; i++) expect(Math.hypot(part[i]!.x - whole[i]!.x, part[i]!.y - whole[i]!.y)).toBeLessThan(1e-6);
		}
	});

	it("smoothing 0: a stroke takes no more path than its samples need (the live stroke is redrawn at every move)", () => {
		const n = strokeOutline(grid, "pen", 2, 0).length;
		expect(n).toBeLessThan(grid.length * 3); // more than 5 times before
	});
});
