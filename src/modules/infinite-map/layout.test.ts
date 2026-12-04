import { describe, expect, it } from "vitest";
import { between, cameraOn, onScreen, panBy, rebase, toAnchor, zoomAt, type Camera } from "./camera";
import { afterForDir, depthScale, layoutTree, mainGap, relOf, relative, type MapItem } from "./layout";
import { INFINITE_MAP_DEFAULTS, parseSteps, sanitizeInfiniteMap } from "./settings";

const item = (id: string, kids: string[] = [], f = 1, dir: MapItem["dir"] = "right", w = 200, h = 60): MapItem => ({ id, w, h, f, dir, kids });
const mapOf = (...items: MapItem[]) => new Map(items.map((i) => [i.id, i]));

describe("layoutTree", () => {
	it("places children to the right, centered on the parent, at their size", () => {
		const placed = layoutTree(mapOf(item("r", ["a", "b"]), item("a"), item("b")), ["r"]);
		const a = placed.get("a")!;
		const b = placed.get("b")!;
		expect(a.x).toBeCloseTo(200 + mainGap(1));
		expect(b.x).toBeCloseTo(a.x);
		// Stacked: a above b, the pair centered on r (height 60).
		expect(a.y).toBeLessThan(b.y);
		expect((a.y + b.y + 60) / 2).toBeCloseTo(30);
	});

	it("a smaller branch takes less room in its parent", () => {
		const placed = layoutTree(mapOf(item("r", ["a"]), item("a", ["c"], 0.25), item("c")), ["r"]);
		const a = placed.get("a")!;
		expect(a.f).toBe(0.25);
		// a's branch is a's box and c's, scaled by 0.25 in r's units.
		const extent = (a.sub.maxX - a.sub.minX) * a.f;
		expect(extent).toBeCloseTo((200 + mainGap(1) + 200) * 0.25);
	});

	it("branches grow in their own directions", () => {
		const placed = layoutTree(mapOf(item("r", ["u", "d", "l", "x"]), item("u", [], 1, "up"), item("d", [], 1, "down"), item("l", [], 1, "left"), item("x")), ["r"]);
		expect(placed.get("u")!.y + 60).toBeLessThan(0);
		expect(placed.get("d")!.y).toBeGreaterThan(60);
		expect(placed.get("l")!.x + 200).toBeLessThan(0);
		expect(placed.get("x")!.x).toBeGreaterThan(200);
	});

	it("skips cycles and stacks roots", () => {
		const placed = layoutTree(mapOf(item("r", ["a"]), item("a", ["r"]), item("s")), ["r", "s"]);
		expect(placed.size).toBe(3);
		expect(placed.get("s")!.y).toBeGreaterThan(placed.get("r")!.y + 60);
	});
});

describe("relative", () => {
	// A chain of 40 branches, each a quarter of the one above: 0.25^40 ≈ 8e-25.
	const deep = () => {
		const items: MapItem[] = [];
		for (let i = 0; i < 40; i++) items.push(item(`n${i}`, i < 39 ? [`n${i + 1}`] : [], 0.25));
		items.push(item("side"));
		items[0]!.kids.push("side");
		return layoutTree(mapOf(...items), ["n0"]);
	};

	it("gives each card its place in the anchor's units, both ways", () => {
		const placed = deep();
		const down = relOf(placed, "n0", "n1")!;
		expect(down.s).toBeCloseTo(0.25);
		const up = relOf(placed, "n1", "n0")!;
		expect(up.s).toBeCloseTo(4);
		// n0's point (10, 10) seen from n1, then back: the same point.
		const inN1 = { x: up.s * 10 + up.tx, y: up.s * 10 + up.ty };
		expect(down.s * inN1.x + down.tx).toBeCloseTo(10);
	});

	it("stays precise deep down the map", () => {
		const placed = deep();
		// From the deepest card, its parent is 4× its size and right next to it.
		const r = relOf(placed, "n39", "n38")!;
		expect(r.s).toBeCloseTo(4, 10);
		const p = placed.get("n39")!;
		// n39's top-left in n38's units is (x, y): seen from n39 that is (0, 0).
		expect(r.s * p.x + r.tx).toBeCloseTo(0, 9);
		expect(r.s * p.y + r.ty).toBeCloseTo(0, 9);
		expect(depthScale(placed, "n39")).toBeCloseTo(Math.pow(0.25, 39) / 1, 30);
	});

	it("does not visit a culled branch", () => {
		const placed = deep();
		const seen = relative(placed, "n0", (id) => id !== "n1");
		expect(seen.has("n1")).toBe(true);
		expect(seen.has("n2")).toBe(false);
		expect(seen.has("side")).toBe(true);
	});
});

describe("camera", () => {
	const screen = { mx: 400, my: 300 };

	it("zooms around the pointer", () => {
		const cam: Camera = { anchor: "a", cx: 100, cy: 30, z: 1 };
		const before = toAnchor(cam, screen, 600, 100);
		const after = toAnchor(zoomAt(cam, screen, 600, 100, 3.7), screen, 600, 100);
		expect(after.x).toBeCloseTo(before.x);
		expect(after.y).toBeCloseTo(before.y);
	});

	it("keeps the same view when it passes to another card", () => {
		const cam: Camera = { anchor: "a", cx: 120, cy: 40, z: 0.01 };
		const rel = { s: 0.001, tx: 500, ty: -20 };
		const moved = rebase(cam, "b", rel);
		// A point of b on screen, through both cameras.
		const viaA = onScreen(cam, screen, rel);
		const viaB = onScreen(moved, screen, { s: 1, tx: 0, ty: 0 });
		expect(viaB.k).toBeCloseTo(viaA.k);
		expect(viaB.ox).toBeCloseTo(viaA.ox, 6);
		expect(viaB.oy).toBeCloseTo(viaA.oy, 6);
	});

	it("flies between two views, ending exactly on the target", () => {
		const a: Camera = { anchor: "x", cx: 0, cy: 0, z: 1e-6 };
		const b = cameraOn("x", 200, 60, 1);
		const end = between(a, b, 1);
		expect(end.z).toBeCloseTo(1);
		expect(end.cx).toBeCloseTo(100);
		expect(between(a, b, 0).z).toBeCloseTo(1e-6, 12);
		expect(panBy(b, 10, 0).cx).toBeCloseTo(90);
	});
});

describe("clockwise layout", () => {
	it("lays siblings below right to left and on the left bottom to top", () => {
		const placed = layoutTree(mapOf(item("r", ["d1", "d2", "l1", "l2"]), item("d1", [], 1, "down"), item("d2", [], 1, "down"), item("l1", [], 1, "left"), item("l2", [], 1, "left")), ["r"]);
		expect(placed.get("d1")!.x).toBeGreaterThan(placed.get("d2")!.x);
		expect(placed.get("l1")!.y).toBeGreaterThan(placed.get("l2")!.y);
	});
});

describe("afterForDir", () => {
	const sibs = [
		{ id: "u", dir: "up" as const },
		{ id: "r1", dir: "right" as const },
		{ id: "r2", dir: "right" as const },
		{ id: "d", dir: "down" as const },
	];
	it("keeps the outline clockwise: up, right, down, left", () => {
		expect(afterForDir(sibs, "up")).toBe("u");
		expect(afterForDir(sibs, "right")).toBe("r2");
		expect(afterForDir(sibs, "down")).toBe("d");
		expect(afterForDir(sibs, "left")).toBe("d");
		expect(afterForDir(sibs.slice(1), "up")).toBeNull();
		expect(afterForDir([], "right")).toBeNull();
	});
});

describe("settings", () => {
	it("reads branch sizes from text", () => {
		expect(parseSteps("75, 50;25 25 100 900 abc")).toEqual([75, 50, 25]);
		expect(parseSteps(42)).toBeNull();
	});
	it("repairs stored settings", () => {
		const s = sanitizeInfiniteMap({ steps: "x", dir: "sideways", levelStep: 500, penSize: "screen", minCard: -3 }, INFINITE_MAP_DEFAULTS);
		expect(s.steps).toEqual([]);
		expect(s.dir).toBe("right");
		expect(s.levelStep).toBe(95);
		expect(s.penSize).toBe("screen");
		expect(s.minCard).toBe(4);
		expect(sanitizeInfiniteMap(undefined, INFINITE_MAP_DEFAULTS)).toEqual(INFINITE_MAP_DEFAULTS);
		const t = sanitizeInfiniteMap({ adoptSize: false, edges: "elbow" }, INFINITE_MAP_DEFAULTS);
		expect(t.adoptSize).toBe(false);
		expect(t.edges).toBe("elbow");
		expect(sanitizeInfiniteMap({ adoptSize: "yes", edges: "zigzag" }, INFINITE_MAP_DEFAULTS)).toMatchObject({ adoptSize: true, edges: "board" });
	});
});

describe("branches hanging on a connector", () => {
	const hang = (id: string, on: string, piece: 0 | 1 | 2, t: number, dir: MapItem["dir"], kids: string[] = []): MapItem => ({ ...item(id, kids, 1, dir), hang: { on, piece, t } });
	const boxOf = (p: { x: number; y: number; f: number; w: number; h: number }) => ({ minX: p.x, minY: p.y, maxX: p.x + p.f * p.w, maxY: p.y + p.f * p.h });
	const overlap = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
	const noOverlap = (placed: Map<string, { x: number; y: number; f: number; w: number; h: number }>, ids: string[]) => {
		for (const a of ids) for (const b of ids) if (a < b) expect(overlap(boxOf(placed.get(a)!), boxOf(placed.get(b)!)), `${a} × ${b}`).toBe(false);
	};

	it("hangs above the piece into its card, and the siblings make room", () => {
		const placed = layoutTree(mapOf(item("r", ["a", "b", "k"]), item("a"), item("b"), hang("k", "b", 2, 0.5, "up")), ["r"]);
		const b = placed.get("b")!;
		const k = placed.get("k")!;
		const [, by] = [b.x, b.y + b.h / 2];
		// Its connector leaves the piece into b (at b's middle height), straight up to it.
		expect(k.from!.y).toBeCloseTo(by);
		expect(k.y + k.h).toBeLessThan(by);
		expect(k.from!.x).toBeCloseTo(k.x + k.w / 2);
		expect(k.from!.x).toBeLessThanOrEqual(b.x);
		noOverlap(placed as never, ["r", "a", "b", "k"]);
	});

	it("hangs below the piece out of the parent, between the parent and the stem", () => {
		const placed = layoutTree(mapOf(item("r", ["a", "b", "k"]), item("a"), item("b"), hang("k", "a", 0, 0.5, "down")), ["r"]);
		const r = placed.get("r")!;
		const a = placed.get("a")!;
		const k = placed.get("k")!;
		expect(k.from!.y).toBeCloseTo(r.h / 2);
		expect(k.y).toBeGreaterThan(r.h / 2);
		expect(k.x).toBeGreaterThan(r.w);
		expect(k.x + k.w).toBeLessThan(a.x);
		noOverlap(placed as never, ["r", "a", "b", "k"]);
	});

	it("hangs on the stem's inner side, growing back toward the parent", () => {
		const placed = layoutTree(mapOf(item("r", ["a", "b", "k"]), item("a"), item("b"), hang("k", "b", 1, 0.8, "left")), ["r"]);
		const r = placed.get("r")!;
		const b = placed.get("b")!;
		const k = placed.get("k")!;
		expect(k.x).toBeGreaterThan(r.w);
		expect(k.x + k.w).toBeLessThan(k.from!.x);
		expect(k.from!.x).toBeLessThan(b.x);
		noOverlap(placed as never, ["r", "a", "b", "k"]);
	});

	it("turns its own children with it", () => {
		const placed = layoutTree(mapOf(item("r", ["a", "k"]), item("a"), hang("k", "a", 2, 0.5, "down", ["c"]), item("c", [], 1, "down")), ["r"]);
		const k = placed.get("k")!;
		const c = placed.get("c")!;
		expect(c.y).toBeGreaterThan(k.h);
	});

	it("is a usual child when it cannot hang there", () => {
		const placed = layoutTree(mapOf(item("r", ["a", "k"]), item("a"), hang("k", "a", 2, 0.5, "right")), ["r"]);
		expect(placed.get("k")!.from).toBeUndefined();
	});
});
