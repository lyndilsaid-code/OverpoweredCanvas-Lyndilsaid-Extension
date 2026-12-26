import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { branchOut, plainWords } from "./branch-note";

describe("a branch taken out into a note of its own", () => {
	const note = "# Stones\n\n- **Causes** ([[Book.pdf#page=2|📖]])\n\t- Diet [[Salt]]\n\t\t- Salty food\n\t- Heat\n- Signs\n";
	const blocks = parseBlocks(note);
	it("keeps the line word for word, with the links both ways", () => {
		const r = branchOut(note, blocks, 1, "ab1")!;
		expect(r.name).toBe("Causes");
		expect(r.note("Causes")).toBe("# Stones\n\n- **Causes** ([[Book.pdf#page=2|📖]]) [[Causes|↗]] ^ab1\n- Signs\n");
		expect(r.content(`[[Kidney${r.backTo}|↩ Kidney]]`)).toBe("# **Causes** ([[Book.pdf#page=2|📖]])\n\n[[Kidney#^ab1|↩ Kidney]]\n\n- Diet [[Salt]]\n\t- Salty food\n- Heat\n");
	});
	it("uses the line's own id", () => {
		const t = "- One ^mine\n\t- Two\n";
		const r = branchOut(t, parseBlocks(t), 0, "x")!;
		expect(r.backTo).toBe("#^mine");
		expect(r.note("N")).toBe("- One [[N|↗]] ^mine\n");
	});
	it("is nothing for a line with no lines under it", () => {
		expect(branchOut(note, blocks, 5, "x")).toBeNull();
	});
	it("takes a heading's section", () => {
		const t = "# A\n\n## B\n\ntext\n\n- x\n## C\n";
		expect(branchOut(t, parseBlocks(t), 1, "q")!.note("B")).toBe("# A\n\n## B [[B|↗]] ^q\n\n## C\n");
	});
	it("reads a name", () => expect(plainWords("a ==b== [c](d.md) %%x%%")).toBe("a b c"));
});
