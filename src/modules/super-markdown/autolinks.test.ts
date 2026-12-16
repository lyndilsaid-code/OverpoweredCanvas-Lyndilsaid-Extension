import { describe, expect, it } from "vitest";
import { buildIndex, findMentions, targetBlock, writtenLinks } from "./autolinks";
import { parseBlocks } from "./blocks";

const idx = buildIndex(
	[
		{ name: "Clessidra", target: "Tools/Clessidra" },
		{ name: "Left atrium", target: "Heart/Left atrium" },
		{ name: "Atrium", target: "Atrium" },
		{ name: "Al", target: "Al" },
		{ name: "2024", target: "2024" },
		{ name: "Città", target: "Città" },
	],
	{ caseSensitive: false, minLength: 3 },
);

describe("automatic links", () => {
	it("finds whole words, longest name first, any case", () => {
		const text = "The clessidra and the LEFT ATRIUM; the atrium. Clessidras no.";
		const m = findMentions(text, idx).map((x) => [text.slice(x.start, x.end), x.target]);
		expect(m).toEqual([
			["clessidra", "Tools/Clessidra"],
			["LEFT ATRIUM", "Heart/Left atrium"],
			["atrium", "Atrium"],
		]);
	});
	it("skips short names and numbers; letters beyond ASCII", () => {
		expect(findMentions("Al 2024 la città", idx).map((x) => x.target)).toEqual(["Città"]);
	});
	it("case sensitive when asked", () => {
		const cs = buildIndex([{ name: "Clessidra", target: "C" }], { caseSensitive: true, minLength: 3 });
		expect(findMentions("clessidra Clessidra", cs).length).toBe(1);
	});
	it("reads written links and finds headings and block ids in the note", () => {
		expect(writtenLinks("see [[Heart#Valves|v]], [[#Chambers]], ![[pic.png]] and [x](Other%20note.md#Top)")).toEqual([
			{ path: "Heart", sub: "Valves" },
			{ path: "", sub: "Chambers" },
			{ path: "Other note", sub: "Top" },
		]);
		const blocks = parseBlocks("# One\n\n## Chambers\n\nText here ^abc\n");
		expect(targetBlock(blocks, "chambers")).toBe(1);
		expect(targetBlock(blocks, "^abc")).toBe(2);
		expect(targetBlock(blocks, "Nope")).toBe(-1);
	});
});
