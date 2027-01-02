import { describe, expect, it } from "vitest";
import { noteRing, windowBox, wrapLines } from "./note-shapes";

describe("notes on the paper", () => {
	it("leaves room round the words, with round ends", () => {
		const r = noteRing({ x: 100, y: 50, w: 200, h: 40 });
		expect(r).toEqual({ x: 90, y: 40, w: 220, h: 60, r: 30 });
	});
	it("keeps the window in the middle and inside the view", () => {
		expect(windowBox(1000, 800, { w: 0.8, h: 0.5 }, 46)).toEqual({ x: 100, y: 200, w: 800, h: 400 });
		expect(windowBox(1000, 800, null, 46)).toEqual({ x: 0, y: 0, w: 1000, h: 800 });
		const tiny = windowBox(200, 150, { w: 0.4, h: 0.4 }, 46);
		expect(tiny).toEqual({ x: 0, y: 0, w: 200, h: 150 });
	});
	it("puts a mark on each line, changes one for another, and takes it off again", () => {
		const on = wrapLines("one\ntwo\nthree", 1, 5, "- ");
		expect(on.text).toBe("- one\n- two\nthree");
		expect(wrapLines(on.text, on.from, on.to, "- [ ] ").text).toBe("- [ ] one\n- [ ] two\nthree");
		expect(wrapLines(on.text, on.from, on.to, "- ").text).toBe("one\ntwo\nthree");
		expect(wrapLines("", 0, 0, "## ")).toEqual({ text: "## ", from: 3, to: 3 });
	});
});
