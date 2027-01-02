import { describe, expect, it } from "vitest";
import type { Stroke } from "../../data/schema";
import { clock, heardAt, SoundMarks } from "./sound-marks";

const drawing = (...ids: string[]) => ({ strokes: ids.map((id) => ({ id }) as Stroke) });

describe("strokes written during a recording", () => {
	it("marks the new ones only, also on a page opened later", () => {
		const m = new SoundMarks();
		m.look("", [drawing("old")], 0);
		m.look("", [drawing("old", "a")], 12.34);
		m.look("p2", [drawing("there")], 20);
		m.look("p2", [drawing("there", "b")], 30);
		m.look("", [drawing("old", "a", "c")], 40);
		expect(m.said).toEqual({ a: 12.3, b: 30, c: 40 });
	});
	it("listens from a little before the first of them", () => {
		const sound = { len: 60, said: { a: 12, b: 30, c: 1 } };
		expect(heardAt(sound, ["b", "a", "x"])).toBe(9);
		expect(heardAt(sound, ["c"])).toBe(0);
		expect(heardAt(sound, ["x"])).toBeNull();
		expect(heardAt(undefined, ["a"])).toBeNull();
	});
	it("writes the time as a clock", () => {
		expect([clock(5), clock(65.9), clock(3725)]).toEqual(["0:05", "1:05", "1:02:05"]);
	});
});
