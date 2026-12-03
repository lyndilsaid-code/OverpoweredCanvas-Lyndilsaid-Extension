import { describe, expect, it } from "vitest";
import { editStretches, markableStretches } from "./note-marks";
import { rehighlight } from "./source";

const marked = (source: string, from: number, to: number) => editStretches(source, markableStretches(source, from, to), (t, a, b) => rehighlight(t, a, b, { color: "" }));

describe("marks in a Markdown note", () => {
	it("a stretch within one line is marked as it is", () => {
		const s = "Some words here";
		expect(marked(s, 5, 10)).toBe("Some ==words== here");
	});

	it("a swipe over several lines marks each line, without bullets or heading marks", () => {
		const s = "- first line\n\t- second line\n## Title";
		expect(marked(s, 4, s.length)).toBe("- fi==rst line==\n\t- ==second line==\n## ==Title==");
	});

	it("comments and block ids at the end of a line stay out", () => {
		const s = "A line %%n:ab12%%\nNext ^blk1";
		expect(marked(s, 0, s.length)).toBe("==A line== %%n:ab12%%\n==Next== ^blk1");
	});

	it("empty lines are left alone", () => {
		const s = "one\n\ntwo";
		expect(markableStretches(s, 0, s.length)).toEqual([
			[0, 3],
			[5, 8],
		]);
	});
});
