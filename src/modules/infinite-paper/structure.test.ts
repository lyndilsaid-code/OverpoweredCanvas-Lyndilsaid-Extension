import { describe, expect, it } from "vitest";
import { placeByBox, besideOf, boxesOf, frameOf, groupWith, intoFrame, levelOf, placeAt, without, type Rect } from "./structure";
import { cardsOf, isGroup, readingOrder } from "../presentation/toc-layout";

const kids = ["a", "b", "c", "d"];

describe("paper frames and groups in the grid's data", () => {
	it("grouping two cards out of any frame makes a frame of their own", () => {
		const lv = groupWith(levelOf(undefined, undefined, kids, 3), kids, "a", ["c"], "g1");
		expect(frameOf(lv, "a")).toBe(1);
		expect(frameOf(lv, "c")).toBe(1);
		expect(frameOf(lv, "b")).toBe(0);
		expect(frameOf(lv, "d")).toBe(0);
		// No group yet: the two are cells of the frame.
		expect(lv.arr.rows.flat().some(isGroup)).toBe(false);
		// The grid reads the main frame first, then frame 1.
		expect(readingOrder(lv.arr, lv.frames)).toEqual(["b", "d", "a", "c"]);
	});

	it("a second frame gets the next number, and new children stay in the main frame", () => {
		let lv = groupWith(levelOf(undefined, undefined, kids, 3), kids, "a", ["b"], "g1");
		lv = groupWith(lv, kids, "c", ["d"], "g2");
		expect(frameOf(lv, "c")).toBe(2);
		const more = levelOf(lv.arr, lv.frames, [...kids, "e"], 3);
		expect(frameOf(more, "e")).toBe(0);
	});

	it("grouping inside a frame makes a group, then a sub-group", () => {
		const five = [...kids, "e"];
		let lv = groupWith(levelOf(undefined, undefined, five, 3), five, "a", ["b"], "f");
		lv = groupWith(lv, five, "a", ["c"], "g1");
		expect(frameOf(lv, "c")).toBe(1);
		const g = lv.arr.rows.flat().find(isGroup)!;
		expect(cardsOf(g.tree).sort()).toEqual(["a", "c"]);
		lv = groupWith(lv, five, "a", ["d"], "g2");
		const g2 = lv.arr.rows.flat().find(isGroup)!;
		expect(cardsOf(g2.tree).sort()).toEqual(["a", "c", "d"]);
		const boxes = boxesOf("p", lv, (id) => ({ x: id.charCodeAt(0) * 100, y: 0, w: 50, h: 20 }));
		expect(boxes.map((b) => b.kind)).toEqual(["frame", "group", "group"]);
		expect(boxes[2]!.depth).toBe(1);
	});

	it("a group left with one card goes away", () => {
		const five = [...kids, "e"];
		let lv = groupWith(levelOf(undefined, undefined, five, 3), five, "a", ["b"], "f");
		lv = groupWith(lv, five, "a", ["c"], "g1");
		lv = without(lv, ["c"]);
		expect(lv.arr.rows.flat().some(isGroup)).toBe(false);
		expect(frameOf(lv, "a")).toBe(1);
	});

	it("placed beside a card of a sub-group, a card joins that sub-group on that side", () => {
		const six = [...kids, "e", "f"];
		let lv = groupWith(levelOf(undefined, undefined, six, 3), six, "a", ["b"], "fr");
		lv = groupWith(lv, six, "a", ["c"], "g1");
		lv = groupWith(lv, six, "a", ["d"], "g2");
		const subBefore = boxesOf("p", lv, (id) => ({ x: id.charCodeAt(0) * 100, y: 0, w: 50, h: 20 })).filter((b) => b.kind === "group" && b.depth === 1)[0]!;
		lv = placeAt(lv, six, "d", ["e"], "right", "p1");
		expect(frameOf(lv, "e")).toBe(1);
		const sub = boxesOf("p", lv, (id) => ({ x: id.charCodeAt(0) * 100, y: 0, w: 50, h: 20 })).find((b) => b.kind === "group" && b.depth === 1)!;
		expect(sub.id).toBe(subBefore.id);
		expect(sub.cards.sort()).toEqual([...subBefore.cards, "e"].sort());
		// Right of d: read just after it.
		const order = readingOrder(lv.arr, lv.frames);
		expect(order.indexOf("e")).toBe(order.indexOf("d") + 1);
		// Left of a: just before it, in the outer group.
		lv = placeAt(lv, six, "a", ["f"], "left", "p2");
		const o2 = readingOrder(lv.arr, lv.frames);
		expect(o2.indexOf("f")).toBe(o2.indexOf("a") - 1);
		expect(frameOf(lv, "f")).toBe(1);
	});

	it("placed beside a card in no group, a card stands beside it without an outline", () => {
		let lv = groupWith(levelOf(undefined, undefined, kids, 3), kids, "a", ["b"], "fr");
		lv = placeAt(lv, kids, "a", ["c"], "bottom", "p1");
		expect(frameOf(lv, "c")).toBe(1);
		expect(lv.arr.rows.flat().some(isGroup)).toBe(false);
		const o = readingOrder(lv.arr, lv.frames);
		expect(o.indexOf("c")).toBe(o.indexOf("a") + 1);
	});

	it("a sibling of a grouped card joins its group, right after it", () => {
		const five = [...kids, "e"];
		let lv = groupWith(levelOf(undefined, undefined, five, 3), five, "a", ["b"], "f");
		lv = groupWith(lv, five, "a", ["c"], "g1");
		lv = besideOf(lv, "a", ["e"], five, "bottom");
		expect(frameOf(lv, "e")).toBe(1);
		const g = lv.arr.rows.flat().find(isGroup)!;
		expect(cardsOf(g.tree).sort()).toEqual(["a", "c", "e"]);
	});

	it("a sibling of an ungrouped card in a frame stays in that frame", () => {
		let lv = groupWith(levelOf(undefined, undefined, [...kids, "e"], 3), [...kids, "e"], "a", ["b"], "f");
		lv = besideOf(lv, "b", ["e"]);
		expect(frameOf(lv, "e")).toBe(1);
		expect(lv.arr.rows.flat().some(isGroup)).toBe(false);
	});

	it("a new card put in a frame keeps the frame's groups", () => {
		const six = [...kids, "e", "x"];
		let lv = groupWith(levelOf(undefined, undefined, six, 3), six, "a", ["b"], "f");
		lv = groupWith(lv, six, "a", ["c"], "g1");
		lv = intoFrame(lv, ["x"], 1, "n");
		expect(frameOf(lv, "x")).toBe(1);
		expect(cardsOf(lv.arr.rows.flat().find(isGroup)!.tree).sort()).toEqual(["a", "c"]);
	});

	it("boxes grow around their cards, a frame with its band on top", () => {
		const lv = groupWith(levelOf(undefined, undefined, kids, 3), kids, "a", ["b"], "f");
		const rects: Record<string, Rect> = { a: { x: 0, y: 0, w: 100, h: 50 }, b: { x: 300, y: 200, w: 100, h: 50 } };
		const [frame] = boxesOf("p", lv, (id) => rects[id] ?? null);
		expect(frame!.kind).toBe("frame");
		expect(frame!.x).toBeLessThan(0);
		expect(frame!.y).toBeLessThan(-24);
		expect(frame!.x + frame!.w).toBeGreaterThan(400);
		expect(frame!.y + frame!.h).toBeGreaterThan(250);
	});

	it("small cards get thin margins", () => {
		const lv = groupWith(levelOf(undefined, undefined, kids, 3), kids, "a", ["b"], "f");
		const [frame] = boxesOf("p", lv, (id) => (id === "a" || id === "b" ? { x: 0, y: 0, w: 1e-3, h: 1e-3, s: 1e-5 } : null));
		expect(frame!.w).toBeLessThan(0.01);
	});

	it("dropped beside a sub-group or a group, a card goes just outside it (the grid's drop line)", () => {
		const six = [...kids, "e", "f"];
		const rect = (id: string) => ({ x: id.charCodeAt(0) * 100, y: 0, w: 50, h: 20 });
		let lv = groupWith(levelOf(undefined, undefined, six, 3), six, "a", ["b"], "fr");
		lv = groupWith(lv, six, "a", ["c"], "g1");
		lv = groupWith(lv, six, "a", ["d"], "g2");
		const boxes = boxesOf("p", lv, rect);
		const group = boxes.find((b) => b.kind === "group" && b.depth === 0)!;
		const sub = boxes.find((b) => b.kind === "group" && b.depth === 1)!;
		const subCard = sub.cards.find((c) => c !== "a") ?? sub.cards[0]!;
		// A card of the sub-group taken out beside it: still in the group, no longer in the sub-group.
		let out = placeByBox(lv, six, sub, [subCard], "right", "x1");
		let b2 = boxesOf("p", out, rect);
		const g2 = b2.find((b) => b.id === group.id)!;
		expect(g2.cards).toContain(subCard);
		expect(b2.find((b) => b.id === sub.id)?.cards ?? []).not.toContain(subCard);
		expect(frameOf(out, subCard)).toBe(1);
		// A card from outside beside the sub-group: joins the group, not the sub-group.
		out = placeByBox(lv, six, sub, ["e"], "bottom", "x2");
		b2 = boxesOf("p", out, rect);
		expect(b2.find((b) => b.id === group.id)!.cards).toContain("e");
		expect(b2.find((b) => b.id === sub.id)?.cards ?? []).not.toContain("e");
		// Beside the whole group: in its frame, outside the group.
		out = placeByBox(lv, six, group, ["f"], "bottom", "x3");
		b2 = boxesOf("p", out, rect);
		expect(frameOf(out, "f")).toBe(1);
		expect(b2.find((b) => b.id === group.id)!.cards).not.toContain("f");
		const order = readingOrder(out.arr, out.frames);
		expect(order).toContain("f");
		expect(new Set(order).size).toBe(order.length);
	});
});
