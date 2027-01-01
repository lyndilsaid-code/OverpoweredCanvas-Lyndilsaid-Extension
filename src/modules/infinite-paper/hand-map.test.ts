import { describe, expect, it } from "vitest";
import { joinStrokes, readMap, sideLeft, type MapCard } from "./hand-map";

type P = { x: number; y: number };
/** A hand's line through points, a little shaky. */
const draw = (corners: P[], shake = 2, step = 6): P[] => {
	const out: P[] = [];
	for (let i = 1; i < corners.length; i++) {
		const a = corners[i - 1]!;
		const b = corners[i]!;
		const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
		for (let j = i === 1 ? 0 : 1; j <= n; j++) out.push({ x: a.x + ((b.x - a.x) * j) / n + Math.sin(out.length * 1.7) * shake, y: a.y + ((b.y - a.y) * j) / n + Math.cos(out.length * 1.3) * shake });
	}
	return out;
};
const box = (x: number, y: number, w: number, h: number, shake = 2) => draw([{ x, y }, { x: x + w, y: y + 3 }, { x: x + w - 3, y: y + h }, { x: x + 2, y: y + h - 2 }, { x: x + 3, y: y + 5 }], shake);
const A: MapCard = { id: "a", x: 0, y: 0, w: 200, h: 80 };
const B: MapCard = { id: "b", x: 400, y: 20, w: 200, h: 80 };
const none = () => false;
const some = () => true;

describe("mind maps drawn by hand", () => {
	it("a rectangle is a card, round words or empty", () => {
		const r = readMap([box(100, 300, 220, 90)], [A, B], 1, some);
		expect(r).toMatchObject({ kind: "card", parts: 1 });
		expect(readMap([box(100, 300, 220, 90)], [], 1, none)).toMatchObject({ kind: "card" });
	});

	it("is judged by its size on screen, at any zoom", () => {
		const tiny = box(0, 0, 220, 90).map((p) => ({ x: p.x / 1000, y: p.y / 1000 }));
		expect(readMap([tiny], [], 1 / 1000, none)).toMatchObject({ kind: "card" });
		expect(readMap([tiny], [], 1, none)).toBeNull();
	});

	it("a rectangle in two or four strokes", () => {
		const two = [draw([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 240, y: 100 }]), draw([{ x: 4, y: 3 }, { x: 236, y: 2 }, { x: 238, y: 96 }])];
		expect(readMap(two, [], 1, none)).toMatchObject({ kind: "card", parts: 2 });
		const four = [draw([{ x: 0, y: 0 }, { x: 240, y: 0 }]), draw([{ x: 0, y: 5 }, { x: 0, y: 100 }]), draw([{ x: 240, y: 4 }, { x: 240, y: 98 }]), draw([{ x: 3, y: 100 }, { x: 236, y: 102 }])];
		expect(readMap(four, [], 1, none)).toMatchObject({ kind: "card", parts: 4 });
		expect(joinStrokes([four[0]!, four[3]!], 20)).toBeNull();
	});

	it("letters, circles and open strokes stay drawings", () => {
		const ring = Array.from({ length: 60 }, (_, i) => ({ x: 100 + Math.cos((i / 59) * 6.28) * 90, y: 100 + Math.sin((i / 59) * 6.28) * 60 }));
		expect(readMap([ring], [], 1, some)).toBeNull();
		expect(readMap([ring], [], 1, none)).toBeNull();
		expect(readMap([box(0, 0, 34, 30, 1)], [], 1, none)).toBeNull();
		expect(readMap([draw([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 90 }])], [], 1, some)).toBeNull();
		const triangle = draw([{ x: 100, y: 0 }, { x: 200, y: 150 }, { x: 0, y: 150 }, { x: 100, y: 0 }]);
		expect(readMap([triangle], [], 1, some)).toBeNull();
	});

	it("a rectangle round or inside a card is a drawing", () => {
		expect(readMap([box(-40, -40, 300, 180)], [A], 1, some)).toBeNull();
		expect(readMap([box(40, 10, 100, 50)], [A], 1, some)).toBeNull();
	});

	it("a line from card to card is a connector, bent or not", () => {
		expect(readMap([draw([{ x: 205, y: 40 }, { x: 395, y: 60 }])], [A, B], 1, none)).toMatchObject({ kind: "link", from: "a", to: "b", parts: 1 });
		expect(readMap([draw([{ x: 390, y: 60 }, { x: 180, y: 40 }])], [A, B], 1, none)).toMatchObject({ kind: "link", from: "b", to: "a" });
		expect(readMap([draw([{ x: 100, y: 84 }, { x: 100, y: 200 }, { x: 500, y: 200 }, { x: 500, y: 104 }])], [A, B], 1, none)).toMatchObject({ kind: "link", from: "a", to: "b" });
	});

	it("an arrow in one or two strokes", () => {
		const shaft = [{ x: 205, y: 40 }, { x: 392, y: 60 }];
		const head = [{ x: 372, y: 44 }, { x: 392, y: 60 }, { x: 370, y: 72 }];
		expect(readMap([draw([...shaft, head[0]!, head[1]!, head[2]!], 1, 4)], [A, B], 1, none)).toMatchObject({ kind: "link", from: "a", to: "b" });
		// To empty paper: with a head only.
		expect(readMap([draw(shaft, 1)], [A], 1, none)).toBeNull();
		expect(readMap([draw(shaft, 1), draw(head, 0.5, 4)], [A], 1, none)).toMatchObject({ kind: "link", from: "a", to: null, parts: 2 });
		expect(readMap([draw([...shaft, head[0]!, head[1]!, head[2]!], 1, 4)], [A], 1, none)).toMatchObject({ kind: "link", from: "a", to: null, parts: 1 });
	});

	it("a head on the connector just made; on its start it turns it round", () => {
		const link = { start: { x: 205, y: 40 }, end: { x: 392, y: 60 } };
		expect(readMap([draw([{ x: 372, y: 44 }, { x: 392, y: 60 }, { x: 370, y: 72 }], 0.5, 4)], [A, B], 1, none, link)).toMatchObject({ kind: "head", flip: false });
		expect(readMap([draw([{ x: 226, y: 26 }, { x: 205, y: 40 }, { x: 224, y: 58 }], 0.5, 4)], [A, B], 1, none, link)).toMatchObject({ kind: "head", flip: true });
	});

	it("the side a line leaves a card by", () => {
		expect(sideLeft(A, [{ x: 190, y: 40 }, { x: 230, y: 45 }])).toBe("right");
		expect(sideLeft(A, [{ x: 100, y: 70 }, { x: 110, y: 120 }])).toBe("bottom");
		expect(sideLeft(B, [{ x: 395, y: 60 }, { x: 300, y: 50 }])).toBe("left");
	});
});
