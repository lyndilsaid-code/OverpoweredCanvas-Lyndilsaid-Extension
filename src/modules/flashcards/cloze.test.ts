import { describe, expect, it } from "vitest";
import { pickWords, seeded } from "./cloze";

describe("flash card cover", () => {
	it("hides about a third of the longer words, the same ones every time", () => {
		const words = "The kidney filters blood and makes urine every single day".split(" ");
		const a = pickWords(words, "card-1");
		expect(a).toEqual(pickWords(words, "card-1"));
		expect(a.length).toBe(Math.round(7 * 0.3));
		for (const i of a) expect(words[i]!.length).toBeGreaterThanOrEqual(4);
	});
	it("hides at least one word, even short ones", () => {
		expect(pickWords(["a", "is", "it"], "x").length).toBe(1);
		expect(pickWords([], "x")).toEqual([]);
	});
	it("its random numbers depend on the key only", () => {
		const r1 = seeded("k");
		const r2 = seeded("k");
		expect([r1(), r1()]).toEqual([r2(), r2()]);
		expect(seeded("other")()).not.toBe(seeded("k")());
	});
});
