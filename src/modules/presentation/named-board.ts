/**
 * Named groups on the board (pure, unit-tested). A named group of the table of contents is a
 * canvas group on the board, its label the name, with the group's cells inside it. The arrows
 * stay as they are: an arrow from the parent into a card in the group counts as an arrow to the
 * group, and what is inside hangs from the group (see walk.ts, groupEdges). So moving a cell into
 * or out of a named group in the grid means moving it into or out of the box on the board.
 *
 * `planBoard` says where cards and group boxes must go so the board matches the arrangement:
 * - a card in the wrong box leaves it (placed below the outermost named group around it), and a
 *   card that belongs in a box is placed below the last card inside it;
 * - every named group then fits around its cards (inner ones first), with room at the border;
 * - a box that would hold cards that are not its own gets its cards stacked in a column, and is
 *   moved down until it holds nothing else (a card only touching the border stays where it is).
 */

export interface Box {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
	group: boolean;
}

export type Rect = Pick<Box, "x" | "y" | "width" | "height">;

/** Room between a group's border and its cards; space between stacked cards. */
export const GROUP_PAD = 16;
export const GAP = 20;

const inside = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const area = (r: Rect) => r.width * r.height;

/**
 * New rectangles (only those that change). `want`: every card and named group of the level → the
 * named group it belongs in ("" = none), in the arrangement's order. `names`: the named groups
 * (ids of group boxes on the board).
 */
export function planBoard(all: readonly Box[], want: ReadonlyMap<string, string>, names: ReadonlySet<string>): Map<string, Rect> {
	const rect = new Map<string, Rect>(all.map((b) => [b.id, { x: b.x, y: b.y, width: b.width, height: b.height }]));
	const live = [...names].filter((id) => all.some((b) => b.id === id && b.group));
	const named = new Set(live);
	const target = (id: string) => {
		const w = want.get(id) ?? "";
		return named.has(w) ? w : "";
	};
	// Depth in the named groups (outermost 0), guarded against loops.
	const depth = (id: string) => {
		let d = 0;
		for (let p = target(id); p && d < 64; p = target(p)) d++;
		return d;
	};
	const kids = (g: string) => [...want.keys()].filter((id) => id !== g && target(id) === g && rect.has(id));
	const below = (g: string): string[] => kids(g).flatMap((k) => [k, ...(named.has(k) ? below(k) : [])]);
	const moved = new Set<string>();
	const moveBy = (id: string, dx: number, dy: number) => {
		if (!dx && !dy) return;
		for (const m of [id, ...(named.has(id) ? below(id) : [])]) {
			const r = rect.get(m)!;
			rect.set(m, { ...r, x: r.x + dx, y: r.y + dy });
			moved.add(m);
		}
	};
	const moveTo = (id: string, x: number, y: number) => {
		const r = rect.get(id)!;
		moveBy(id, x - r.x, y - r.y);
	};
	/** The named groups around a box on the board now, innermost last. */
	const around = (id: string) => {
		const r = rect.get(id)!;
		return live.filter((g) => g !== id && inside(rect.get(g)!, r) && area(rect.get(g)!) > area(r)).sort((a, b) => area(rect.get(b)!) - area(rect.get(a)!));
	};

	// 1. Cards in the wrong box leave it; cards that belong in a box go into it.
	for (const id of want.keys()) {
		if (named.has(id) || !rect.has(id)) continue;
		const want = target(id);
		const boxes = around(id);
		const have = boxes.at(-1) ?? "";
		if (have === want) continue;
		if (have && !(want && boxes.includes(want) && boxes.indexOf(want) > boxes.indexOf(have))) {
			const outer = rect.get(boxes[0]!)!;
			moveTo(id, outer.x, outer.y + outer.height + GAP);
			// Clear of the other cards there.
			const free = (r: Rect) => !all.some((b) => b.id !== id && overlaps(r, rect.get(b.id)!) && !(b.group && inside(rect.get(b.id)!, r)));
			for (let tries = 0; !want && !free(rect.get(id)!) && tries < 200; tries++) moveBy(id, 0, GAP * 2);
		}
		if (want) {
			const g = rect.get(want)!;
			const bottom = Math.max(g.y + GROUP_PAD - GAP, ...kids(want).filter((k) => k !== id && inside(g, rect.get(k)!)).map((k) => rect.get(k)!.y + rect.get(k)!.height));
			moveTo(id, g.x + GROUP_PAD, bottom + GAP);
		}
	}

	// 2. Every named group around its cards, inner ones first.
	for (const g of [...live].sort((a, b) => depth(b) - depth(a))) {
		const members = kids(g);
		if (!members.length) continue;
		const own = new Set([g, ...below(g), ...ancestors(g)]);
		const fit = () => {
			const rs = members.map((m) => rect.get(m)!);
			const x = Math.min(...rs.map((r) => r.x)) - GROUP_PAD;
			const y = Math.min(...rs.map((r) => r.y)) - GROUP_PAD;
			const right = Math.max(...rs.map((r) => r.x + r.width)) + GROUP_PAD;
			const bottom = Math.max(...rs.map((r) => r.y + r.height)) + GROUP_PAD;
			return { x, y, width: right - x, height: bottom - y };
		};
		// A card that is not its own would be read as inside the box (a card only touching its
		// border is fine, and so is a group around the whole box).
		const covered = (box: Rect) => all.some((b) => !own.has(b.id) && inside(box, rect.get(b.id)!));
		let box = fit();
		if (covered(box)) {
			// Its cards one below the other, where the first one is.
			let y = Math.min(...members.map((m) => rect.get(m)!.y));
			const x = Math.min(...members.map((m) => rect.get(m)!.x));
			for (const m of members) {
				moveTo(m, x, y);
				y += rect.get(m)!.height + GAP;
			}
			box = fit();
			// Still in the way of other cards: down until it is not.
			for (let tries = 0; covered(box) && tries < 200; tries++) {
				const step = GAP * 2;
				for (const m of members) moveBy(m, 0, step);
				box = fit();
			}
		}
		const now = rect.get(g)!;
		if (now.x !== box.x || now.y !== box.y || now.width !== box.width || now.height !== box.height) {
			rect.set(g, box);
			moved.add(g);
		}
	}

	function ancestors(g: string): string[] {
		const out: string[] = [];
		for (let p = target(g); p && out.length < 64; p = target(p)) out.push(p);
		// Groups the box sits in on the board (a group around the whole map).
		return out;
	}

	const out = new Map<string, Rect>();
	for (const id of moved) {
		const before = all.find((b) => b.id === id)!;
		const r = rect.get(id)!;
		if (r.x !== before.x || r.y !== before.y || r.width !== before.width || r.height !== before.height) out.set(id, r);
	}
	return out;
}
