import { describe, expect, it } from "vitest";
import { enableAnchors } from "./anchors";

/** Just enough of a canvas, its cards and the module context for the anchored-ink wiring. */
function setup() {
	const extra = new Map<object, Record<string, unknown>>();
	const hooks = new Map<string, ((...a: unknown[]) => void)[]>();
	const el = () => ({ hasClass: () => false, getAttribute: () => null, style: { zIndex: "" } });
	const canvas = { nodes: new Map<string, Node>(), wrapperEl: { win: globalThis } } as unknown as { nodes: Map<string, Node> };
	interface Node {
		id: string;
		x: number;
		y: number;
		width: number;
		height: number;
		canvas: unknown;
		nodeEl: unknown;
		zIndex: number;
		renderZIndex(): void;
		moveTo(p: { x: number; y: number }): void;
		moveAndResize(r: { x: number; y: number; width: number; height: number }): void;
	}
	const node = (id: string, x: number, y: number, w: number, h: number, data: Record<string, unknown> = {}): Node => {
		const n: Node = {
			id,
			x,
			y,
			width: w,
			height: h,
			canvas,
			nodeEl: el(),
			zIndex: 0,
			renderZIndex() {},
			moveTo(p) {
				n.x = p.x;
				n.y = p.y;
			},
			moveAndResize(r) {
				Object.assign(n, r);
				emit("node-moved", n);
			},
		};
		extra.set(n, data);
		canvas.nodes.set(id, n);
		return n;
	};
	const emit = (name: string, ...args: unknown[]) => {
		for (const f of hooks.get(name) ?? []) f(...args);
	};
	let decorate: { apply(n: unknown, e: Record<string, unknown>): void } | null = null;
	const ctx = {
		data: { node: (n: object) => ({ get: () => extra.get(n) ?? {}, set: (p: Record<string, unknown>) => extra.set(n, { ...extra.get(n), ...p }) }) },
		decorateNodes: (d: typeof decorate) => (decorate = d),
		on: (name: string, f: (...a: unknown[]) => void) => hooks.set(name, [...(hooks.get(name) ?? []), f]),
		patch: () => {},
		onCanvas: () => {},
	};
	enableAnchors(ctx as never);
	const card = node("card", 100, 100, 200, 60);
	const ink = node("ink", 130, 120, 40, 20, { kind: "ink", anchor: "card" });
	decorate!.apply(card, {});
	decorate!.apply(ink, extra.get(ink)!);
	return { canvas, card, ink, emit };
}

describe("ink stuck to a card", () => {
	it("follows a card moved through moveAndResize", () => {
		const { card, ink } = setup();
		card.moveAndResize({ x: 300, y: 50, width: 200, height: 60 });
		expect([ink.x, ink.y]).toEqual([330, 70]);
	});

	it("follows a card moved without notice, on the next frame", () => {
		const { canvas, card, ink, emit } = setup();
		card.moveTo({ x: 110, y: 75 });
		expect([ink.x, ink.y]).toEqual([130, 120]);
		emit("canvas-frame", canvas);
		expect([ink.x, ink.y]).toEqual([140, 95]);
	});

	it("an undo that moved the card brings the ink to its spot on it", () => {
		const { canvas, card, ink, emit } = setup();
		// The step being undone held the ink where it lagged behind.
		card.moveTo({ x: 400, y: 400 });
		ink.moveTo({ x: 10, y: 10 });
		emit("history-apply", canvas, "undo");
		expect([ink.x, ink.y]).toEqual([430, 420]);
	});

	it("an undo that moved only the ink keeps it there", () => {
		const { canvas, card, ink, emit } = setup();
		ink.moveTo({ x: 150, y: 125 });
		emit("history-apply", canvas, "undo");
		expect([ink.x, ink.y]).toEqual([150, 125]);
		card.moveAndResize({ x: 200, y: 100, width: 200, height: 60 });
		expect([ink.x, ink.y]).toEqual([250, 125]);
	});
});
