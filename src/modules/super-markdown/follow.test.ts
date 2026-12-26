import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { followBlocks, followRange } from "./ink";

const follow = (a: string, b: string) => {
	const old = parseBlocks(a);
	const next = parseBlocks(b);
	return followBlocks(old, next).map((j, i) => [old[i]!.body, j < 0 ? null : next[j]!.body]);
};

describe("what is tied to a block goes with it when the text changes (26 Dec)", () => {
	it("a line changed while lines were added above it", () => {
		const r = follow("- one\n- two\n- renal stone pain\n- four", "- new a\n- new b\n- new c\n- one\n- two\n- renal stones and pain\n- four");
		expect(r[2]).toEqual(["renal stone pain", "renal stones and pain"]);
		expect(r[3]).toEqual(["four", "four"]);
	});
	it("a branch moved elsewhere", () => {
		const r = follow("- a\n- b\n- c\n- d", "- c\n- a\n- b\n- d");
		expect(r.map((x) => x[1])).toEqual(["a", "b", "c", "d"]);
	});
	it("a deleted line is gone, not given to its neighbour", () => {
		expect(follow("- alpha beta\n- gamma delta\n- eta", "- alpha beta\n- eta")[1]![1]).toBeNull();
	});
	it("a line written anew stays the same line", () => {
		expect(follow("- a\n- old words\n- c", "- a\n- something else\n- c")[1]![1]).toBe("something else");
	});
	it("a piece of a line follows changes before, after and inside it", () => {
		const piece = (was: string, now: string, q: string) => {
			const at = was.indexOf(q);
			const r = followRange(was, now, at, at + q.length);
			return r && now.slice(r[0], r[1]);
		};
		expect(piece("the renal stone hurts", "the big renal stone hurts", "renal stone")).toBe("renal stone");
		expect(piece("the renl stone hurts", "the renal stone hurts", "renl stone")).toBe("renal stone");
		expect(piece("the renal stone hurts", "the renal calcium stone hurts", "renal stone")).toBe("renal calcium stone");
		expect(piece("the renal stone hurts", "the hurts", "renal stone")).toBeNull();
		expect(piece("the kidney hurts", "the bladder hurts", "kidney")).toBe("bladder");
		expect(piece("Renl calcium stones hurt a lot", "The renal calcium stones really hurt a lot", "Renl calcium")).toBe("renal calcium");
		expect(piece("one two three four five", "nothing left", "two")).toBeNull();
	});
});
