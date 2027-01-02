import { describe, expect, it } from "vitest";
import { emptyNote, itemOf, readNotes } from "./book-notes";

describe("notes between the lines", () => {
	it("keeps what can be used and drops the rest", () => {
		const stroke = { id: "s", tool: "pen", color: "#000", size: 2, pts: [0, 0, 0.5, 4, 4, 0.5] };
		const got = readNotes({ notes: [{ id: "a", page: 2, item: 3, words: "x", place: "side", text: "hi", ink: { w: 300, h: 100, strokes: [stroke, { id: "bad", pts: [1, null] }] }, at: 5 }, { id: "a", page: 2, item: 3 }, { id: "b", page: 0, item: 1 }, null, { id: "c", page: 1, item: 0, place: "moon" }] });
		expect(got.map((n) => [n.id, n.place])).toEqual([["a", "side"], ["c", "text"]]);
		expect(got[0]!.ink!.strokes).toEqual([stroke]);
		expect(readNotes("no")).toEqual([]);
	});

	it("finds its words again when the items of the page changed", () => {
		expect(itemOf(["a", "b", "c"], { item: 1, words: "b" })).toBe(1);
		expect(itemOf(["new", "a", "b", "c", "b"], { item: 1, words: "b" })).toBe(2);
		expect(itemOf(["a", "b"], { item: 7, words: "gone" })).toBe(1);
		expect(itemOf([], { item: 0, words: "a" })).toBe(-1);
	});

	it("an empty note is one without words and strokes", () => {
		const n = { id: "a", page: 1, item: 0, words: "", place: "text" as const, at: 0 };
		expect(emptyNote({ ...n, text: "  ", ink: { w: 1, h: 1, strokes: [] } })).toBe(true);
		expect(emptyNote({ ...n, text: "x" })).toBe(false);
	});
});
