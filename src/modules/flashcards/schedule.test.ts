import { describe, expect, it } from "vitest";
import { MIN_EASE, fresh, isDue, isKnown, schedule } from "./schedule";

describe("flash card schedule", () => {
	it("grows the interval when known and starts again when forgotten", () => {
		let s = schedule(undefined, "good", 100);
		expect(s).toMatchObject({ due: 101, ivl: 1, reps: 1 });
		s = schedule(s, "good", 101);
		expect(s).toMatchObject({ due: 104, ivl: 3, reps: 2 });
		s = schedule(s, "good", 104);
		expect(s.ivl).toBe(Math.round(3 * 2.5));
		const forgot = schedule(s, "again", 112);
		expect(forgot).toMatchObject({ due: 112, ivl: 0, reps: 0, lapses: 1 });
		expect(forgot.ease).toBeCloseTo(2.3);
	});
	it("easy goes further than good, hard less", () => {
		const base = schedule(schedule(undefined, "good", 0), "good", 1);
		const hard = schedule(base, "hard", 4).ivl;
		const good = schedule(base, "good", 4).ivl;
		const easy = schedule(base, "easy", 4).ivl;
		expect(hard).toBeLessThan(good);
		expect(good).toBeLessThan(easy);
	});
	it("a deck done again the same day does not push its cards away; forgetting still counts", () => {
		const s = schedule(undefined, "good", 10);
		expect(schedule(schedule(s, "good", 10), "easy", 10)).toEqual(s);
		expect(schedule(s, "again", 10)).toMatchObject({ due: 10, lapses: 1 });
		expect(schedule(s, "good", 11).ivl).toBe(3);
	});
	it("never lets the ease fall under its floor", () => {
		let s = fresh(0);
		for (let i = 0; i < 20; i++) s = schedule(s, "again", i);
		expect(s.ease).toBe(MIN_EASE);
	});
	it("knows what is due and what is known", () => {
		expect(isDue(undefined, 5)).toBe(true);
		const s = schedule(undefined, "good", 5);
		expect(isDue(s, 5)).toBe(false);
		expect(isKnown(s, 5)).toBe(true);
		expect(isDue(s, 6)).toBe(true);
	});
});
