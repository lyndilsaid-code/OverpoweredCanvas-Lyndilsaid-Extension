import { describe, expect, it } from "vitest";
import type { Stroke } from "../../data/schema";
import { readNode } from "../../data/validate";
import { boxPts, neaten, typedBox, unneat, writtenBehind } from "../drawing/typed";
import { rows } from "./lines";
import { alignLines, fontSize, neatLines, place, readWords, wordsOf, type Mark } from "./neat";

/** A letter like "u" or "n": down to the line, up, and down again; tall or low ones on demand. */
function letter(id: string, x: number, base: number, o: { h?: number; down?: number; w?: number } = {}): Mark {
	const h = o.h ?? 20;
	const w = o.w ?? 12;
	const pts: [number, number][] = [];
	const go = (ax: number, ay: number, bx: number, by: number) => {
		for (let i = 0; i <= 6; i++) pts.push([ax + ((bx - ax) * i) / 6, ay + ((by - ay) * i) / 6]);
	};
	go(x, base - h, x, base + (o.down ?? 0));
	go(x, base + (o.down ?? 0), x + w, base - 20);
	go(x + w, base - 20, x + w, base);
	return mark(id, pts.flat());
}
const mark = (id: string, xy: number[]): Mark => {
	const xs = xy.filter((_, i) => i % 2 === 0);
	const ys = xy.filter((_, i) => i % 2 === 1);
	return { id, xy, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
/** Words of `sizes` letters from x, on a line that climbs by `climb` and whose words jump by `jump`. */
function line(name: string, x: number, y: number, sizes: number[], climb = 0, jump: number[] = [], gap = 24): Mark[] {
	const out: Mark[] = [];
	let at = x;
	sizes.forEach((n, w) => {
		for (let i = 0; i < n; i++, at += 17) out.push(letter(`${name}${w}-${i}`, at, y + (at - x) * climb + (jump[w] ?? 0), { h: i % 3 === 0 ? 34 : 20, down: i % 5 === 4 ? 12 : 0 }));
		at += gap - 5;
	});
	return out;
}
const words = (marks: Mark[]) => wordsOf(marks).map((m) => ({ marks: m }));
/** The feet of the letters that stand on the line, once moved. */
const feet = (l: ReturnType<typeof neatLines>[number]) =>
	l.words.flatMap((w) => w.word.marks.filter((m) => !m.id.endsWith("-4")).map((m) => place(w.move, m.xy[m.xy.length - 2]!, m.xy[m.xy.length - 1]!)[1]));
const spread = (v: number[]) => Math.max(...v) - Math.min(...v);

describe("neat handwriting", () => {
	it("finds the words of a line, and as many as its text has", () => {
		const l = line("a", 0, 100, [4, 6, 2]);
		expect(wordsOf(l).map((w) => w.length)).toEqual([4, 6, 2]);
		expect(readWords(l, "uno duetre si").map((w) => [w.text, w.marks.length])).toEqual([["uno", 4], ["duetre", 6], ["si", 2]]);
		expect(readWords(l.slice(0, 1), "due parole")).toHaveLength(1);
	});
	it("makes a climbing, jumping line level", () => {
		const l = line("a", 50, 100, [5, 6, 5], 0.12, [0, 5, -4]);
		const [n] = neatLines([words(l)]);
		expect(spread(feet({ words: [{ word: { marks: l }, move: { turn: 0, k: 1, px: 0, py: 0, dx: 0, dy: 0 }, x0: 0, x1: 0 }], base: 0, core: 0, tall: 0 }))).toBeGreaterThan(25);
		expect(spread(feet(n!))).toBeLessThan(3);
		expect(n!.words[0]!.x0).toBeCloseTo(50, 0);
	});
	it("leaves a neat line where it is", () => {
		const l = line("a", 0, 100, [5, 6, 5]);
		const [n] = neatLines([words(l)]);
		for (const w of n!.words) for (const m of w.word.marks) {
			const [x, y] = place(w.move, m.xy[0]!, m.xy[1]!);
			expect(Math.hypot(x - m.xy[0]!, y - m.xy[1]!)).toBeLessThan(2);
		}
	});
	it("gives lines one under the other the same start and distance, and keeps an indent and a paragraph's space", () => {
		const ls = [line("a", 0, 100, [5, 5]), line("b", 14, 165, [5, 5]), line("c", -8, 215, [5, 5]), line("d", 120, 275, [5, 5]), line("e", 3, 430, [5, 5])];
		const out = neatLines(ls.map(words));
		expect(out.slice(0, 3).map((l) => Math.round(l.words[0]!.x0))).toEqual([out[0]!, out[0]!, out[0]!].map((l) => Math.round(l.words[0]!.x0)));
		expect(out[3]!.words[0]!.x0).toBeGreaterThan(100);
		const steps = out.slice(1).map((l, i) => l.base - out[i]!.base);
		expect(spread(steps.slice(0, 3))).toBeLessThan(0.01);
		expect(steps[3]).toBeGreaterThan(120);
	});
	it("sizes the font by the small letters", () => {
		const [n] = neatLines([words(line("a", 0, 100, [5, 5]))]);
		expect(fontSize(n!, "casa mia")).toBeGreaterThan(34);
		expect(fontSize(n!, "casa mia")).toBeLessThan(52);
	});
	it("aligns edges, middles and distances", () => {
		const b = [{ x0: 0, y0: 0, x1: 50, y1: 10 }, { x0: 10, y0: 30, x1: 100, y1: 40 }, { x0: 5, y0: 40, x1: 20, y1: 50 }];
		expect(alignLines(b, "start").map((d) => d.dx)).toEqual([0, -10, -5]);
		expect(alignLines(b, "end").map((d) => d.dx)).toEqual([50, 0, 80]);
		expect(alignLines(b, "center").map((d) => d.dx)).toEqual([25, -5, 37.5]);
		expect(alignLines(b, "even").map((d) => d.dy)).toEqual([0, -10, 0]);
	});
	it("goes on working with typed words in the lines", () => {
		const l = line("a", 0, 100, [3]);
		const box = boxPts({ x0: 70, y0: 70, x1: 160, y1: 110 });
		expect(rows([...l, mark("t", box.filter((_, i) => i % 3 < 2))])).toHaveLength(1);
	});
});

const stroke = (pts: number[], more: Partial<Stroke> = {}): Stroke => ({ id: "s", tool: "pencil", color: "#000", size: 3, grain: 1, pts, ...more });
const shifted = (s: Stroke, k: number, dx: number, dy: number): Stroke => ({ ...s, size: s.size * k, pts: s.pts.map((v, i) => (i % 3 === 0 ? v * k + dx : i % 3 === 1 ? v * k + dy : v)) });
const same = (a: number[], b: number[], near = 0.5) => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(near));

describe("the way back", () => {
	const s = stroke([10, 10, 0.3, 40, 30, 0.6, 80, 5, 0.9]);
	it("puts a neat stroke back, also neatened twice, and where it was moved and sized since", () => {
		const once = neaten(s, -0.1, 1.1, [5, -7]);
		same(unneat(once).pts, s.pts);
		const twice = neaten(once, 0.05, 0.9, [-3, 2]);
		same(unneat(twice).pts, s.pts);
		expect(unneat(twice).neat).toBeUndefined();
		same(unneat(shifted(twice, 2, 100, 50)).pts, shifted(s, 2, 100, 50).pts, 1);
	});
	it("gives the handwriting behind typed words, moved and sized with them, and a file keeps it", () => {
		const pts = boxPts({ x0: 10, y0: 0, x1: 90, y1: 40 });
		const typed = stroke(pts, { grain: undefined, typed: { text: "ciao", font: "hand", at: [10, 0, 90, 40], was: [s] } });
		expect(writtenBehind(typed)[0]!.pts).toEqual(s.pts);
		const moved = shifted(typed, 2, 100, 50);
		same(writtenBehind(moved)[0]!.pts, shifted(s, 2, 100, 50).pts);
		expect(writtenBehind(moved)[0]!.size).toBe(6);
		expect(typedBox(moved)).toEqual({ x0: 120, y0: 50, x1: 280, y1: 130 });
		const kept = readNode({ v: 1, kind: "ink", strokes: [JSON.parse(JSON.stringify(typed)), neaten(s, 0.1, 1, [1, 1])] })!.strokes!;
		expect(kept[0]!.typed!.was[0]!.pts).toEqual(s.pts);
		expect(kept[1]!.neat!.turn).toBeCloseTo(-0.1);
	});
});
