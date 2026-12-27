import { describe, expect, it } from "vitest";
import { penSamples, repeated } from "./pen-samples";

const s = (x: number, y = 0, p = 0.5) => ({ x, y, p });
const move = (timeStamp: number, xs: number[], pointerId = 1) => {
	const of = (x: number) => ({ clientX: x, clientY: 0, pressure: 0.5, pointerId, timeStamp });
	return { ...of(xs.at(-1)!), getCoalescedEvents: () => xs.map(of) } as unknown as PointerEvent;
};
const xs = (evt: PointerEvent) => penSamples(evt).map((e) => e.clientX);

describe("pen samples", () => {
	it("counts how much of the new ones only repeats the last ones", () => {
		expect(repeated([s(1), s(2), s(3)], [s(2), s(3), s(4)])).toBe(2);
		expect(repeated([s(1), s(2)], [s(3)])).toBe(0);
		expect(repeated([s(1), s(2)], [s(2, 0, 0.6)])).toBe(0);
		expect(repeated([], [s(1)])).toBe(0);
	});

	it("an event that hands the samples of the last one over again brings only the new ones", () => {
		expect(xs(move(10, [104, 106, 108, 110]))).toEqual([104, 106, 108, 110]);
		expect(xs(move(20, [104, 106, 108, 110]))).toEqual([]);
		expect(xs(move(30, [104, 106, 108, 110, 112, 114]))).toEqual([112, 114]);
		// Going back over the line for real is kept.
		expect(xs(move(40, [112, 110, 108]))).toEqual([112, 110, 108]);
		// Another pen, or after a pause: from the start.
		expect(xs(move(41, [112, 110, 108], 2))).toEqual([112, 110, 108]);
		expect(xs(move(900, [108]))).toEqual([108]);
	});

	it("works without coalesced events", () => {
		const e = { clientX: 5, clientY: 5, pressure: 1, pointerId: 9, timeStamp: 1 } as PointerEvent;
		expect(penSamples(e)).toEqual([e]);
	});
});
