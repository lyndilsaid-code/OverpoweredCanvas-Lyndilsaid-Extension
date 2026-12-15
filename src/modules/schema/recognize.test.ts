import { describe, expect, it } from "vitest";
import type { Pt } from "./model";
import { recognizeBoxStroke, recognizeSign, snapBarEnds } from "./recognize";

/** Points along a polyline, every `step`, with a little hand wobble. */
function hand(corners: Pt[], step = 2, wobble = 1.2, seed = 1): Pt[] {
	let s = seed;
	const rnd = () => {
		s = (s * 16807) % 2147483647;
		return (s / 2147483647 - 0.5) * 2 * wobble;
	};
	const out: Pt[] = [];
	for (let i = 1; i < corners.length; i++) {
		const a = corners[i - 1]!;
		const b = corners[i]!;
		const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
		for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n + rnd(), y: a.y + ((b.y - a.y) * k) / n + rnd() });
	}
	out.push(corners[corners.length - 1]!);
	return out;
}
const p = (x: number, y: number): Pt => ({ x, y });
const ellipse = (cx: number, cy: number, rx: number, ry: number) => Array.from({ length: 80 }, (_, i) => p(cx + rx * Math.cos((i / 80) * Math.PI * 2), cy + ry * Math.sin((i / 80) * Math.PI * 2)));

describe("schema mode: box pen", () => {
	it("reads a closed stroke as a rectangle, made straight", () => {
		const r = recognizeBoxStroke(hand([p(10, 10), p(210, 12), p(208, 110), p(12, 108), p(14, 14)]), 1);
		expect(r?.kind).toBe("box");
		if (r?.kind !== "box") return;
		expect(r.form).toBe("rect");
		expect(r.pts).toHaveLength(4);
		expect(Math.abs(r.pts[0]!.y - r.pts[1]!.y)).toBeLessThan(1e-9);
	});

	it("reads an ellipse", () => {
		const r = recognizeBoxStroke(ellipse(100, 100, 90, 50), 1);
		expect(r).toMatchObject({ kind: "box", form: "ellipse" });
	});

	it("reads an L-shaped box as a polygon with right angles", () => {
		const r = recognizeBoxStroke(hand([p(0, 0), p(100, 0), p(100, 100), p(200, 100), p(200, 200), p(0, 200), p(0, 4)]), 1);
		expect(r).toMatchObject({ kind: "box", form: "poly" });
		if (r?.kind === "box") expect(r.pts).toHaveLength(6);
	});

	it("reads an open stroke as a straight bar and snaps its ends to the box it crosses", () => {
		const r = recognizeBoxStroke(hand([p(8, 50), p(195, 53)]), 1);
		expect(r?.kind).toBe("bar");
		if (r?.kind !== "bar") return;
		expect(r.pts).toHaveLength(2);
		const box = [p(0, 0), p(200, 0), p(200, 100), p(0, 100), p(0, 0)];
		const s = snapBarEnds(r.pts, [box], 20);
		expect(s[0]!.x).toBeCloseTo(0);
		expect(s[1]!.x).toBeCloseTo(200);
	});

	it("reads stepped boxes with many right angles (15 Dec drawing)", () => {
		const a = recognizeBoxStroke(hand([p(325, 322), p(685, 310), p(688, 408), p(508, 408), p(518, 545), p(335, 542), p(327, 330)], 3, 2), 1);
		expect(a).toMatchObject({ kind: "box", form: "poly" });
		if (a?.kind === "box") expect(a.pts).toHaveLength(6);
		const b = recognizeBoxStroke(hand([p(745, 303), p(822, 307), p(822, 685), p(368, 693), p(370, 598), p(568, 598), p(570, 457), p(675, 455), p(678, 527), p(745, 528), p(747, 310)], 3, 2), 1);
		expect(b).toMatchObject({ kind: "box", form: "poly" });
		if (b?.kind === "box") expect(b.pts).toHaveLength(10);
	});

	it("keeps a bar with a right-angle bend", () => {
		const r = recognizeBoxStroke(hand([p(0, 50), p(100, 50), p(100, 150)]), 1);
		expect(r?.kind).toBe("bar");
		if (r?.kind === "bar") expect(r.pts).toHaveLength(3);
	});
});

describe("schema mode: sign pen", () => {
	it("reads dots", () => {
		const dots = [10, 20, 30].map((x) => [p(x, 5), p(x + 1, 5.5)]);
		expect(recognizeSign(dots, 1)).toMatchObject({ kind: "dots" });
	});

	it("reads + and ++", () => {
		const plus = (x: number) => [hand([p(x, 10), p(x + 20, 10)], 2, 0.5), hand([p(x + 10, 0), p(x + 10, 20)], 2, 0.5)];
		expect(recognizeSign(plus(0), 1)).toMatchObject({ kind: "plus", level: 1 });
		expect(recognizeSign([...plus(0), ...plus(30)], 1)).toMatchObject({ kind: "plus", level: 2 });
	});

	it("reads an H in three strokes and in one", () => {
		const three = [hand([p(0, 0), p(0, 30)], 2, 0.5), hand([p(20, 0), p(20, 30)], 2, 0.5), hand([p(0, 15), p(20, 15)], 2, 0.5)];
		expect(recognizeSign(three, 1)).toMatchObject({ kind: "head" });
		const one = hand([p(0, 0), p(0, 30), p(0, 15), p(20, 15), p(20, 0), p(20, 30)], 2, 0.4);
		expect(recognizeSign([one], 1)).toMatchObject({ kind: "head" });
	});

	it("reads an arrow in one stroke and in two, with the side it points to", () => {
		const one = hand([p(0, 0), p(0, 60), p(-10, 48), p(0, 60), p(10, 48)], 2, 0.5);
		const a = recognizeSign([one], 1);
		expect(a?.kind).toBe("arrow");
		if (a?.kind === "arrow") expect(a.toward.y).toBeGreaterThan(60);
		const two = [hand([p(100, 0), p(0, 0)], 2, 0.5), hand([p(12, -10), p(0, 0), p(12, 10)], 2, 0.4)];
		const b = recognizeSign(two, 1);
		expect(b?.kind).toBe("arrow");
		if (b?.kind === "arrow") expect(b.toward.x).toBeLessThan(0);
	});

	it("reads a short bar with an arrow across its middle", () => {
		const s = recognizeSign([hand([p(0, 0), p(0, 80)], 2, 0.4), hand([p(4, 30), p(16, 40), p(4, 50)], 1, 0.3)], 1);
		expect(s?.kind).toBe("crossbar");
		if (s?.kind === "crossbar") expect(s.toward.x).toBeGreaterThan(16);
	});

	it("reads a curly brace pointing right", () => {
		const brace = hand([p(0, 0), p(8, 6), p(8, 40), p(18, 50), p(8, 60), p(8, 94), p(0, 100)], 2, 0.4);
		const s = recognizeSign([brace], 1);
		expect(s?.kind).toBe("brace");
		if (s?.kind === "brace") expect(s.toward.x).toBeGreaterThan(18);
	});

	it("reads an arrow head alone", () => {
		expect(recognizeSign([hand([p(0, 0), p(10, 10), p(0, 20)], 1, 0.3)], 1)).toMatchObject({ kind: "chevron" });
	});

	it("reads a bar with a tick at each end, in three strokes and in one", () => {
		const three = [hand([p(0, 50), p(300, 52)], 3, 0.6), hand([p(2, 38), p(2, 62)], 2, 0.4), hand([p(298, 40), p(298, 64)], 2, 0.4)];
		expect(recognizeSign(three, 1)).toMatchObject({ kind: "bracket" });
		const one = hand([p(0, 38), p(0, 62), p(0, 50), p(300, 50), p(300, 38), p(300, 62)], 2, 0.4);
		expect(recognizeSign([one], 1)).toMatchObject({ kind: "bracket" });
	});

	it("reads an I-shaped bar with an arrow from its middle (15 Dec 19:00)", () => {
		const bar = hand([p(1590, 542), p(1670, 542), p(1625, 542), p(1625, 770), p(1595, 770), p(1670, 770)], 3, 0.8);
		const arrow = hand([p(1625, 655), p(1715, 660), p(1680, 635), p(1715, 660), p(1665, 685)], 3, 0.8);
		const s = recognizeSign([bar, arrow], 1);
		expect(s?.kind).toBe("crossbar");
		if (s?.kind === "crossbar") expect(s.toward.x).toBeGreaterThan(1715);
	});

	it("reads an arrow with a bend (down, then left)", () => {
		const s = recognizeSign([hand([p(1838, 815), p(1838, 990), p(1710, 980), p(1745, 950), p(1710, 980), p(1745, 1010)], 3, 0.8)], 1);
		expect(s?.kind).toBe("arrow");
		if (s?.kind === "arrow") expect(s.toward.x).toBeLessThan(1710);
	});

	it("reads a scribble as nothing", () => {
		const scribble = hand([p(0, 0), p(40, 30), p(5, 35), p(45, 2), p(20, 50)], 2, 0.5);
		expect(recognizeSign([scribble], 1)).toBeNull();
	});
});
