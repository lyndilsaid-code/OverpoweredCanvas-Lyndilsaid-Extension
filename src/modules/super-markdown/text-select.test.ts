import { describe, expect, it } from "vitest";
import { parseBlocks, replaceLines } from "./blocks";
import { copyText, cutsOf, ordered, rawRange, replaceCuts, seenText, shownAt, toggleSign } from "./text-select";

const note = ["## Title", "- First **bold** item [[Alpha|a link]] end", "\t- Child ==marked== line", "", "A paragraph with (see [[Book.pdf#page=3|📖]]) words."].join("\n");
const blocks = parseBlocks(note);
const shown = (i: number) => seenText(blocks[i]!.text).text;
const at = (i: number, word: string, end = false) => ({ i, at: shown(i).indexOf(word) + (end ? word.length : 0) });

describe("text selected across blocks", () => {
	it("reads what a block shows", () => {
		expect(blocks.map((_, i) => shown(i))).toEqual(["Title", "First bold item a link end", "Child marked line", "A paragraph with (see 📖) words."]);
	});
	it("puts the ends in reading order", () => {
		expect(ordered({ i: 2, at: 1 }, { i: 1, at: 9 }).a).toEqual({ i: 1, at: 9 });
	});
	it("takes links whole", () => {
		const t = blocks[1]!.text;
		const r = rawRange(t, shown(1), shown(1).indexOf("link"), shown(1).length)!;
		expect(t.slice(...r)).toBe("[[Alpha|a link]] end");
	});
	it("copies from the middle of a line to the middle of another", () => {
		const cuts = cutsOf(blocks, shown, { a: at(1, "item"), z: at(3, "paragraph", true) })!;
		expect(copyText(blocks, cuts)).toBe("item [[Alpha|a link]] end\n\t- Child ==marked== line\n\nA paragraph");
	});
	it("removes across blocks and joins what is left", () => {
		const cuts = cutsOf(blocks, shown, { a: at(1, "item"), z: at(3, "paragraph", true) })!;
		const r = replaceCuts(blocks, cuts)!;
		expect(replaceLines(note, r.from, r.to, r.text)).toBe("## Title\n- First **bold**  with (see [[Book.pdf#page=3|📖]]) words.");
	});
	it("removes whole blocks with their lines", () => {
		const cuts = cutsOf(blocks, shown, { a: { i: 1, at: 0 }, z: at(2, "line", true) })!;
		const r = replaceCuts(blocks, cuts)!;
		expect(replaceLines(note, r.from, r.to, r.text)).toBe("## Title\n\nA paragraph with (see [[Book.pdf#page=3|📖]]) words.");
	});
	it("keeps the look of the rest when only a part of bold words goes", () => {
		const cuts = cutsOf(blocks, shown, { a: at(1, "First"), z: { i: 1, at: shown(1).indexOf("bold") + 2 } })!;
		expect(replaceCuts(blocks, cuts)!.text).toBe("- **ld** item [[Alpha|a link]] end");
	});
	it("makes the words of every block bold, and back", () => {
		const range = { a: at(1, "item"), z: at(2, "Child", true) };
		const on = toggleSign(blocks, cutsOf(blocks, shown, range)!, "**")!;
		expect([...on.values()]).toEqual(["- First **bold** **item [[Alpha|a link]] end**", "\t- **Child** ==marked== line"]);
		const again = parseBlocks([...on.values()].join("\n"));
		const s = (i: number) => seenText(again[i]!.text).text;
		const off = toggleSign(again, cutsOf(again, s, { a: { i: 0, at: s(0).indexOf("item") }, z: { i: 1, at: 5 } })!, "**")!;
		expect([...off.values()]).toEqual(["- First **bold** item [[Alpha|a link]] end", "\t- Child ==marked== line"]);
	});
	it("finds a caret of the Markdown in the shown text", () => {
		expect(shownAt(blocks[1]!.text, shown(1), blocks[1]!.text.indexOf("item"))).toBe(shown(1).indexOf("item"));
	});
	it("refuses what it cannot match", () => {
		expect(rawRange("$$x$$ is", "∑∑∑∑ is", 0, 3)).toBeNull();
	});
});
