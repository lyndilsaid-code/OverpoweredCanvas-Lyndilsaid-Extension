import { describe, expect, it } from "vitest";
import { findQuote, occurrenceAt, recognize, type WordBox } from "./smart-pen";

// "The quick brown fox" on one line, "jumps over" on the next (16 px text, words 20 px tall).
const text = "The quick brown fox jumps over";
const at = (word: string, x: number, y: number, w: number): WordBox => ({ start: text.indexOf(word), end: text.indexOf(word) + word.length, x, y, w, h: 20 });
const words = [at("The", 0, 0, 30), at("quick", 38, 0, 45), at("brown", 91, 0, 50), at("fox", 149, 0, 28), at("jumps", 0, 24, 50), at("over", 58, 24, 40)];
const all = { box: true, underline: true, divider: true };
const loop = (cx: number, cy: number, rx: number, ry: number, square = false) =>
	Array.from({ length: 41 }, (_, i) => {
		const a = (i / 40) * Math.PI * 2;
		if (!square) return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
		const c = Math.cos(a);
		const s = Math.sin(a);
		const k = 1 / Math.max(Math.abs(c), Math.abs(s));
		return { x: cx + c * k * rx, y: cy + s * k * ry };
	});
const line = (x0: number, x1: number, y: number) => Array.from({ length: 20 }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / 19, y: y + (i % 2) * 0.5 }));

describe("pen on the text", () => {
	it("a round loop round two words is an ellipse round them", () => {
		const r = recognize(loop(90, 10, 60, 16), words, 16, all);
		expect(r && [r.kind, text.slice(r.from, r.to)]).toEqual(["ellipse", "quick brown"]);
	});
	it("a square loop is a box", () => {
		const r = recognize(loop(118, 10, 32, 14, true), words, 16, all);
		expect(r && [r.kind, text.slice(r.from, r.to)]).toEqual(["box", "brown"]);
	});
	it("a line under words underlines them, through them too (26 Dec: the pen never highlights)", () => {
		const u = recognize(line(40, 140, 21), words, 16, all);
		expect(u && [u.kind, text.slice(u.from, u.to)]).toEqual(["underline", "quick brown"]);
		const h = recognize(line(40, 140, 10), words, 16, all);
		expect(h && [h.kind, text.slice(h.from, h.to)]).toEqual(["underline", "quick brown"]);
	});
	it("a long line may slope, and lie well under big words", () => {
		const slope = Array.from({ length: 20 }, (_, i) => ({ x: 2 + (170 * i) / 19, y: 12 + (20 * i) / 19 }));
		expect(recognize(slope, words.slice(0, 4), 16, all)?.kind).toBe("underline");
		const big = [{ start: 0, end: 3, x: 0, y: 0, w: 90, h: 50 }];
		expect(recognize(line(0, 90, 70), big, 16, all)?.kind).toBe("underline");
	});
	it("between two lines, the words above are the ones underlined", () => {
		const r = recognize(line(0, 100, 23), words, 16, all);
		expect(r && text.slice(r.from, r.to)).toBe("The quick brown");
	});
	it("a scribble over words stays a free stroke", () => {
		const pts = Array.from({ length: 30 }, (_, i) => ({ x: 2 + (i % 2 ? 90 : 0) + i, y: 28 + (i % 3) * 4 }));
		const r = recognize(pts, words, 16, all);
		expect(r).toBeNull();
	});
	it("a zig-zag down across a line is a divider between two words", () => {
		const pts = Array.from({ length: 12 }, (_, i) => ({ x: 87 + (i % 2) * 5, y: -6 + i * 3 }));
		const r = recognize(pts, words, 16, all);
		expect(r).toEqual({ kind: "divider", from: text.indexOf("quick") + 5, to: text.indexOf("quick") + 5 });
	});
	it("kinds turned off are left as free strokes; a doodle away from words too", () => {
		expect(recognize(line(40, 140, 21), words, 16, { ...all, underline: false })).toBeNull();
		expect(recognize(loop(400, 300, 30, 30), words, 16, all)).toBeNull();
	});
	it("quotes are found again by their place among the same", () => {
		const t = "a cat, a cat, a dog";
		expect(occurrenceAt(t, "a cat", 7)).toBe(1);
		expect(findQuote(t, "a cat", 1)).toBe(7);
		expect(findQuote("A Cat here", "a cat", 0)).toBe(0);
		expect(findQuote(t, "cow", 0)).toBe(-1);
	});
});

describe("half box (session 9)", () => {
	const bracket = (x0: number, x1: number, top: number, bottom: number) => [
		...Array.from({ length: 6 }, (_, i) => ({ x: x0, y: bottom - ((bottom - top) * i) / 5 })),
		...Array.from({ length: 10 }, (_, i) => ({ x: x0 + ((x1 - x0) * (i + 1)) / 10, y: top })),
		...Array.from({ length: 6 }, (_, i) => ({ x: x1, y: top + ((bottom - top) * (i + 1)) / 6 })),
	];
	it("up, across above words and down is a half box round them", () => {
		const r = recognize(bracket(34, 145, -5, 19), words, 16, all);
		expect(r && [r.kind, text.slice(r.from, r.to)]).toEqual(["halfbox", "quick brown"]);
	});
	it("a closed loop is still a box, and the half box needs the box kind on", () => {
		expect(recognize(loop(118, 10, 32, 14, true), words, 16, all)?.kind).toBe("box");
		expect(recognize(bracket(34, 145, -5, 19), words, 16, { ...all, box: false })?.kind).not.toBe("halfbox");
	});
	it("an underline is not taken for a half box", () => {
		expect(recognize(line(40, 140, 21), words, 16, all)?.kind).toBe("underline");
	});
});

import { loopShape } from "./smart-pen";
describe("loopShape (23 Dec: rectangles came out as ellipses)", () => {
	const rect = (w: number, h: number, round: number) => {
		// A hand-drawn rectangle: straight sides, corners rounded a little, a small overshoot.
		const pts: { x: number; y: number }[] = [];
		const side = (x0: number, y0: number, x1: number, y1: number) => {
			for (let i = 0; i <= 10; i++) pts.push({ x: x0 + ((x1 - x0) * i) / 10, y: y0 + ((y1 - y0) * i) / 10 });
		};
		side(round, 0, w - round, 0);
		side(w, round, w, h - round);
		side(w - round, h, round, h);
		side(0, h - round, 0, round);
		pts.push({ x: round + 4, y: -1 });
		return pts;
	};
	const ellipse = (w: number, h: number) => Array.from({ length: 41 }, (_, i) => ({ x: w / 2 + (w / 2) * Math.cos((i / 40) * Math.PI * 2), y: h / 2 + (h / 2) * Math.sin((i / 40) * Math.PI * 2) }));
	it("a rectangle with slightly rounded corners is a box", () => {
		expect(loopShape(rect(200, 50, 8))).toBe("box");
		expect(loopShape(rect(120, 40, 5))).toBe("box");
	});
	it("an ellipse stays an ellipse", () => {
		expect(loopShape(ellipse(200, 50))).toBe("ellipse");
		expect(loopShape(ellipse(80, 60))).toBe("ellipse");
	});
});
