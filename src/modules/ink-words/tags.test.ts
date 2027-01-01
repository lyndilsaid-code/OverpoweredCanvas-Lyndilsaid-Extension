import { describe, expect, it } from "vitest";
import { find } from "./find";
import { cleanTag, countTags, hashtags, readTags, tagStrokes, tagsIn } from "./tags";

const file = {
	nodes: [
		{ id: "i", type: "text", text: "", "x-opc": { kind: "ink", strokes: [{ id: "a" }, { id: "t", typed: { text: "x", was: [{ id: "b" }, { id: "c" }] } }] } },
		{ id: "card", type: "text", text: "Lesson #heart and #123" },
	],
	"x-opc": { v: 1, inkTags: ["exam"], inkTagged: [{ tags: ["todo"], ids: ["b", "c"] }, { tags: ["gone"], ids: ["z"] }], inkWords: [{ ids: ["b", "c"], text: "mitral valve" }] },
} as never;

describe("tags", () => {
	it("cleans and reads them", () => {
		expect(cleanTag(" #My  tag! ")).toBe("My-tag");
		expect(readTags("#a, b c #d, A")).toEqual(["a", "b-c", "d"]);
		expect(hashtags("# Title\n#one x#no #2026 #a/b")).toEqual(["one", "a/b"]);
	});
	it("finds where they are, also on handwriting that became typed words", () => {
		expect(tagsIn(file)).toEqual([{ tags: ["exam"] }, { tags: ["todo"], ids: ["t"], text: "mitral valve" }, { tags: ["heart"], card: "card", text: "Lesson #heart and #123" }]);
		expect(countTags([{ tags: tagsIn(file) }, { tags: [{ tags: ["Exam"] }] }])[0]).toEqual(["exam", 2]);
	});
	it("searches by tag, and for words in the notes with a tag", () => {
		const notes = [
			{ path: "1", title: "One", said: [{ text: "blood" }], tags: [{ tags: ["exam"] }, { tags: ["todo"], ids: ["t"], text: "mitral" }] },
			{ path: "2", title: "Two", said: [{ text: "blood" }], tags: [] },
		];
		expect(find(notes, "#ex").map((f) => [f.path, !!f.said])).toEqual([["1", false]]);
		expect(find(notes, "#todo")[0]!.said?.ids).toEqual(["t"]);
		expect(find(notes, "#exam #todo")).toHaveLength(2);
		expect(find(notes, "#exam blood").map((f) => f.path)).toEqual(["1"]);
		expect(find(notes, "#none")).toEqual([]);
	});
	it("changes the whole tagged piece from a part of it", () => {
		const one = tagStrokes([], new Set(["a", "b"]), ["x"]);
		expect(tagStrokes(one, new Set(["a"]), ["y"])).toEqual([{ tags: ["y"], ids: ["a", "b"] }]);
		expect(tagStrokes(one, new Set(["a", "b", "c"]), ["y"])).toEqual([{ tags: ["y"], ids: ["a", "b", "c"] }]);
		expect(tagStrokes(one, new Set(["b"]), [])).toEqual([]);
	});
});
