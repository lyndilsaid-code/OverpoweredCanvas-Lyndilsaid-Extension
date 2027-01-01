import { describe, expect, it, vi } from "vitest";
import { scaleBetween } from "../../geometry/frames";

vi.mock("obsidian");
const { InfinitePaper } = await import("./view");

describe("a card deep in the zoom", () => {
	const f = "-4,-1/49152,32768";
	const s = scaleBetween(f, "");
	const extra = { cardFrame: f, cardPos: [3, 4] as [number, number], cardAt: [-52 - 1e-12, -8 - 7e-13] as [number, number], cardSize: [0.008, 0.002, 0.008 * s, 0.002 * s] as [number, number, number, number] };

	it("keeps its place and size when the board rounds its box (loading, undo)", () => {
		expect(InfinitePaper.cardPlace({ x: -52, y: -8, width: 0, height: 0 }, extra)).toEqual({ x: 3, y: 4, w: 0.008, h: 0.002, f });
	});
	it("follows a move made on the board", () => {
		expect(InfinitePaper.cardPlace({ x: -51, y: -8, width: 0, height: 0 }, extra).x).toBeCloseTo(3 + 1 / s, -6);
	});
});
