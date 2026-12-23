import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { itemPrefix, joinDown, joinUp, neighbour, splitAt } from "./flow-edit";

const at = (text: string, line: number) => parseBlocks(text).findIndex((b) => b.from === line);

describe("writing across blocks", () => {
	it("Enter in a list item makes the next item, same indent and marker", () => {
		const note = "# T\n\n- one\n\t- two words\n- three";
		const blocks = parseBlocks(note);
		const i = at(note, 3);
		const r = splitAt(note, blocks[i]!, "\t- two words", 6);
		expect(r.text).toBe("# T\n\n- one\n\t- two\n\t- words\n- three");
		expect(r.line).toBe(4);
		expect(r.caret).toBe(3);
	});
	it("numbers count on and tasks start empty", () => {
		expect(itemPrefix("3. x")).toBe("4. ");
		expect(itemPrefix("- [x] done")).toBe("- [ ] ");
	});
	it("Enter on an empty nested item goes one level up; at the top it leaves the list", () => {
		const note = "- a\n\t- ";
		const b = parseBlocks(note);
		expect(splitAt(note, b[1]!, "\t- ", 3).text).toBe("- a\n- ");
		const top = "- a\n- ";
		const r = splitAt(top, parseBlocks(top)[1]!, "- ", 2);
		expect(r.fresh).toBe(true);
		expect(r.text).toBe("- a\n");
	});
	it("Enter in the middle of a paragraph splits it into two paragraphs", () => {
		const note = "Hello world\n\nNext";
		const r = splitAt(note, parseBlocks(note)[0]!, "Hello world", 5);
		expect(r.text).toBe("Hello\n\nworld\n\nNext");
		expect(r.line).toBe(2);
	});
	it("Enter at the end of a heading opens a new empty paragraph below", () => {
		const note = "# Title\nText";
		const r = splitAt(note, parseBlocks(note)[0]!, "# Title", 7);
		expect(r).toMatchObject({ fresh: true, line: 1, text: note });
	});
	it("Backspace at the start joins the block above (an item leaves its marker)", () => {
		const note = "- one\n- two";
		const r = joinUp(note, parseBlocks(note), 1, "- two")!;
		expect(r.text).toBe("- onetwo");
		expect(r.caret).toBe(5);
		expect(joinUp(note, parseBlocks(note), 0, "- one")).toBeNull();
	});
	it("Delete at the end joins the block below", () => {
		const note = "Para one\n\nPara two";
		const r = joinDown(note, parseBlocks(note), 0, "Para one!")!;
		expect(r.text).toBe("Para one!Para two");
		expect(r.caret).toBe(9);
	});
	it("the arrows skip code and tables", () => {
		const note = "a\n\n```\ncode\n```\n\nb";
		const b = parseBlocks(note);
		expect(neighbour(b, 0, 1)).toBe(2);
		expect(neighbour(b, 2, -1)).toBe(0);
		expect(neighbour(b, 2, 1)).toBe(-1);
	});
});
