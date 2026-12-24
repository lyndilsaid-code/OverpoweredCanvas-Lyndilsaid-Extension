import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { readInk } from "./ink";
import { readNoteAnchors, readNotes, removeNote, shownText, writeNote } from "./notes";
import { presetLook, readPreset } from "./presets";

describe("annotations (session 8)", () => {
	const note = "# Title\n\n- one [[Page|alias]] two\n- three\n";

	it("adds a hidden section at the end and reads it back", () => {
		const a = writeNote(note, "k1", "");
		expect(a).toBe("# Title\n\n- one [[Page|alias]] two\n- three\n\n%%opc-note k1\n%%\n");
		const b = writeNote(a, "k1", "My words\n\n![[Recording.webm]]");
		expect(readNotes(b).get("k1")?.body).toBe("My words\n\n![[Recording.webm]]");
		// The note's own lines never change.
		expect(b.startsWith(note.trimEnd())).toBe(true);
		// The blocks see a comment (never shown on the pages).
		const blocks = parseBlocks(b);
		expect(blocks.filter((x) => x.kind === "comment")).toHaveLength(1);
		expect(blocks.filter((x) => x.kind === "item")).toHaveLength(2);
	});

	it("keeps a %% in the text from ending the comment", () => {
		const a = writeNote(note, "k2", "50%% off\n%%");
		const found = readNotes(a).get("k2");
		expect(found?.body).toBe("50% % off\n% %");
	});

	it("rewrites one annotation and removes it without touching the others", () => {
		let t = writeNote(note, "a1", "first");
		t = writeNote(t, "b2", "second");
		t = writeNote(t, "a1", "first, changed");
		expect(readNotes(t).get("a1")?.body).toBe("first, changed");
		expect(readNotes(t).get("b2")?.body).toBe("second");
		t = removeNote(t, "a1");
		expect(readNotes(t).has("a1")).toBe(false);
		expect(readNotes(t).get("b2")?.body).toBe("second");
		expect(removeNote(t, "b2").trimEnd()).toBe(note.trimEnd());
	});

	it("words as shown: link aliases, no marks", () => {
		expect(shownText("one [[Page|alias]] **two** ==three== [x](http://a)")).toBe("one alias two three x");
		expect(shownText("[[Folder/Page#Part]]")).toBe("Part");
	});

	it("anchors kept with the ink, with their place and ink", () => {
		const ink = readInk({ v: 1, strokes: [], notes: [{ id: "k1", a: { b: "item|one", n: 0, line: 2 }, q: "two", n: 0, cam: { x: 1, y: 2, z: 1.5 }, ink: { v: 1, strokes: [] } }, { id: "BAD!", a: { b: "x" }, q: "y" }] });
		expect(ink.notes).toHaveLength(1);
		expect(ink.notes![0]!.cam).toEqual({ x: 1, y: 2, z: 1.5 });
		expect(ink.notes![0]!.ink).toEqual({ v: 1, strokes: [] });
		expect(readNoteAnchors("nope", readInk)).toEqual([]);
	});
});

describe("text looks (session 8)", () => {
	it("is off by default and for anything unknown", () => {
		expect(readPreset(undefined)).toBe("none");
		expect(readPreset("fancy")).toBe("none");
		expect(presetLook("none", 0)).toBeNull();
	});
	it("headings: first three levels as titles, then the outline from the edge", () => {
		expect(presetLook("headings", 0)).toEqual({ role: "h2", indent: 0 });
		expect(presetLook("headings", 2)).toEqual({ role: "h4", indent: 0 });
		expect(presetLook("headings", 3)).toEqual({ role: "list", indent: 0 });
		expect(presetLook("headings", 5)).toEqual({ role: "list", indent: 2 });
	});
	it("textbook, essay and notes", () => {
		expect(presetLook("textbook", 0)?.role).toBe("title");
		expect(presetLook("textbook", 1)?.role).toBe("para");
		expect(presetLook("textbook", 3)?.indent).toBeCloseTo(1.2);
		expect(presetLook("essay", 0)?.role).toBe("lead");
		expect(presetLook("essay", 4)).toEqual({ role: "para", indent: 0 });
		expect(presetLook("notes", 2)?.indent).toBeCloseTo(1.2);
	});
});

describe("deep outlines look (24 Dec)", () => {
	it("leaves a shallow section as written", () => {
		expect(presetLook("deep", 1, 2)).toBeNull();
	});
	it("lays the first levels at the edge, the rest as a real outline from the edge", () => {
		// 7 levels: three lie flat, four are an outline.
		expect(presetLook("deep", 0, 6)).toEqual({ role: "flat", indent: 0 });
		expect(presetLook("deep", 1, 6)).toEqual({ role: "mark1", indent: 0 });
		expect(presetLook("deep", 2, 6)).toEqual({ role: "mark2", indent: 0 });
		expect(presetLook("deep", 3, 6)).toEqual({ role: "list", indent: 0 });
		expect(presetLook("deep", 6, 6)).toEqual({ role: "list", indent: 3 });
		// 4 levels: only the first lies flat.
		expect(presetLook("deep", 0, 3)?.role).toBe("flat");
		expect(presetLook("deep", 1, 3)).toEqual({ role: "list", indent: 0 });
		// Very deep: past three steps, half steps.
		expect(presetLook("deep", 10, 12)).toEqual({ role: "list", indent: 5 });
	});
});
