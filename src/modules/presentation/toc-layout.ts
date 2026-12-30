// The table of contents' free arrangement (pure, unit-tested).
//
// A parent's children are shown as cells in rows. Each row holds blocks; a block is one cell, or
// a cell group: cells placed beside or below each other, as a tree of rows and columns (a cell
// dropped to the right of another makes a row of the two, one dropped below makes a column), so
// cells of different sizes stay tidy (three small cells beside or below one large cell). Inside a
// group, cells can form sub-groups (a split with `group`), with outlines of their own, nested at
// any depth.

import type { TocArrangement, TocBlock, TocGroupStyle, TocSplit, TocSubGroup, TocTree } from "../../data/schema";

export type { TocArrangement, TocBlock, TocGroupStyle, TocSplit, TocSubGroup, TocTree };

/** The outline fields of a group or sub-group that are set (undefined ones left out). */
export function styleOf(s: TocGroupStyle): TocGroupStyle {
	const out: TocGroupStyle = {};
	if (s.color !== undefined) out.color = s.color;
	if (s.width !== undefined) out.width = s.width;
	if (s.line !== undefined) out.line = s.line;
	if (s.radius !== undefined) out.radius = s.radius;
	if (s.card !== undefined) out.card = s.card;
	if (s.colorSet && s.color !== undefined) out.colorSet = true;
	if (s.plain) out.plain = true;
	return out;
}

/** A block's outline and whether it is a stack (see TocBlock.stack). */
function metaOf(b: TocBlock): TocGroupStyle & { stack?: boolean } {
	return { ...styleOf(b), ...(b.stack ? { stack: true } : {}) };
}

export type Side = "left" | "right" | "top" | "bottom";

/** Where a dragged cell or group lands. */
export type TocDrop =
	/**
	 * Beside or below a cell: joins (or makes) that cell's group. With `stack`, a cell of the grid
	 * of its own gets the moved one beside or below it without becoming a group (no outline). With
	 * `plain` (here and in "sub") the two share the cell and are no group (see TocGroupStyle.plain).
	 */
	| { kind: "cell"; card: string; side: Side; stack?: boolean; plain?: boolean }
	/** Beside a sub-group, inside the group around it (between the sub-group and the border). */
	| { kind: "beside"; sub: string; side: Side }
	/** On the middle of a cell of the same group: the two make a sub-group in that group. */
	| { kind: "sub"; card: string; side: Side; plain?: boolean }
	/** Above or below a whole group (or stack) of the grid: in the same cell of the grid, without joining it. */
	| { kind: "block"; block: string; side: Side }
	/** A cell of the grid of its own: in row `row` before block `index`, or a new row there. */
	| { kind: "slot"; row: number; index: number; newRow: boolean; frame?: number };

/** What is dragged: one cell, a sub-group, or a whole block (a group). */
export type TocMoving = { kind: "card"; card: string } | { kind: "sub"; sub: string } | { kind: "block"; block: string };

/** Colors given to new groups in turn (canvas colors). */
export const GROUP_COLORS = ["5", "4", "1", "6", "3", "2"];

/** Separators (bars and arrows) are cells "sep:<id>" of the arrangement, not cards. */
export const SEP_PREFIX = "sep:";
export const isSep = (cell: string): boolean => cell.startsWith(SEP_PREFIX);
/** Double lines dividing the grid into panels (toc-divide.ts): separators drawn with the grid's own lines. */
export const DOUBLE_PREFIX = "sep:=";
export const isDouble = (cell: TocTree): boolean => typeof cell === "string" && cell.startsWith(DOUBLE_PREFIX);

/** A double line at the ends of its row or column, or next to another one, divides nothing: left out. */
export function withoutLoose<T>(items: readonly T[], isLine: (item: T) => boolean): T[] {
	const out: T[] = [];
	for (const item of items) if (!isLine(item) || (out.length && !isLine(out[out.length - 1]!))) out.push(item);
	while (out.length && isLine(out[out.length - 1]!)) out.pop();
	return out;
}

export function cardsOf(tree: TocTree): string[] {
	return typeof tree === "string" ? [tree] : tree.items.flatMap(cardsOf);
}

export function isGroup(block: TocBlock): boolean {
	return !!block.card || (typeof block.tree !== "string" && !block.stack);
}

/** Whether the innermost thing around card `id` is a cell shared by cards that are no group. */
export function sharesCell(block: TocBlock, id: string): boolean {
	let plain = isGroup(block) && !!block.plain;
	const walk = (tree: TocTree, now: boolean): boolean => {
		if (typeof tree === "string") {
			if (tree === id) plain = now;
			return tree === id;
		}
		return tree.items.some((i) => walk(i, tree.group ? !!tree.group.plain : now));
	};
	walk(block.tree, plain);
	return plain;
}

/** The sub-groups in a tree, outermost first. */
export function subGroupsOf(tree: TocTree): TocSplit[] {
	if (typeof tree === "string") return [];
	const own = tree.group ? [tree] : [];
	return [...own, ...tree.items.flatMap(subGroupsOf)];
}

/** The sub-group `id`, and the block it is in. */
export function findSub(arr: TocArrangement, id: string): { block: TocBlock; split: TocSplit } | null {
	for (const block of arr.rows.flat()) {
		const split = subGroupsOf(block.tree).find((s) => s.group!.id === id);
		if (split) return { block, split };
	}
	return null;
}

/** The ids of the groups around card `id`, outermost first (the block's, then sub-groups'). */
export function groupsAround(arr: TocArrangement, id: string): string[] {
	for (const block of arr.rows.flat()) {
		if (!cardsOf(block.tree).includes(id)) continue;
		const top = isGroup(block) && !block.plain;
		const out = top ? [block.id] : [];
		const walk = (tree: TocTree): boolean => {
			if (typeof tree === "string") return tree === id;
			for (const item of tree.items) {
				if (!walk(item)) continue;
				if (tree.group && !tree.group.plain) out.splice(top ? 1 : 0, 0, tree.group.id);
				return true;
			}
			return false;
		};
		walk(block.tree);
		return out;
	}
	return [];
}

/** The cards in rows of `perRow`, each its own block: the simple grid. */
export function simpleArrangement(children: readonly string[], perRow: number): TocArrangement {
	const n = Math.max(1, Math.round(perRow));
	const rows: TocBlock[][] = [];
	children.forEach((id, i) => {
		if (i % n === 0) rows.push([]);
		rows[rows.length - 1]!.push({ id: `b-${id}`, tree: id });
	});
	return { rows };
}

/**
 * Keeps only `keep` cards, each once; containers with one item become that item (a sub-group of
 * one cell is no group), a row inside a row (or a column inside a column) is merged into it,
 * unless it is a sub-group (its outline stays).
 */
/**
 * `tree` with only the cards of `keep` (each once). A group left with one item: a split inside it
 * becomes the group's own layout (the outline stays); a single cell leaves the group, unless the
 * group is named or `keepSingles` (the middle of a move: the cell is about to get company back).
 */
function prune(tree: TocTree, keep: ReadonlySet<string>, seen: Set<string>, keepSingles = false): TocTree | null {
	if (typeof tree === "string") {
		if (!keep.has(tree) || seen.has(tree)) return null;
		seen.add(tree);
		return tree;
	}
	let items: TocTree[] = [];
	for (const item of tree.items) {
		const kept = prune(item, keep, seen, keepSingles);
		if (kept === null) continue;
		if (typeof kept !== "string" && kept.dir === tree.dir && !kept.group) items.push(...kept.items);
		else items.push(kept);
	}
	if (!keepSingles) items = withoutLoose(items, isDouble);
	if (items.length === 0) return null;
	if (items.length === 1) {
		const only = items[0]!;
		if (!tree.group) return only;
		// A group around one split: the split's layout is the group's (never lose the outline).
		if (typeof only !== "string" && !only.group) return { dir: only.dir, items: only.items, group: { ...tree.group } };
		// A named sub-group stays a group with one cell: its name is a level of the hierarchy.
		if (typeof only === "string" && !tree.group.card && !keepSingles) return only;
	}
	return tree.group ? { dir: tree.dir, items, group: { ...tree.group } } : { dir: tree.dir, items };
}

/**
 * The stored arrangement fitted to the parent's children now: cards that left are dropped, new
 * ones are added after the last cell (filling the last row up to `perRow`, then new rows), in
 * their sibling order. Nothing stored: the simple grid.
 */
/**
 * `presetColor(depth)`: the settings give groups at that depth a color (0 = groups, 1 = their
 * sub-groups, …); those get no automatic color, so the preset shows until a group picks its own.
 */
export function normalize(stored: TocArrangement | undefined, children: readonly string[], perRow: number, presetColor: (depth: number) => boolean = () => false, canFill: (row: readonly TocBlock[]) => boolean = () => true): TocArrangement {
	if (!stored) return simpleArrangement(children, perRow);
	// Separators stay where they were put (they are not children of anything).
	const keep = new Set([...children, ...stored.rows.flat().flatMap((b) => cardsOf(b.tree)).filter(isSep)]);
	const seen = new Set<string>();
	const ids = new Set<string>();
	const unique = (id: string) => {
		while (ids.has(id)) id = `${id}+`;
		ids.add(id);
		return id;
	};
	let rows: TocBlock[][] = [];
	for (const row of stored.rows) {
		const out: TocBlock[] = [];
		for (const block of row) {
			let tree = prune(block.tree, keep, seen);
			if (tree === null) continue;
			let meta = typeof tree !== "string" || block.card ? metaOf(block) : {};
			// A sub-group alone in a stack (no outline) becomes the group, with its own outline. A
			// sub-group alone in a group stays a level of its own: groups nest as deep as they go.
			if (typeof tree !== "string" && tree.group && block.stack) {
				meta = styleOf(tree.group);
				tree = { dir: tree.dir, items: tree.items };
			}
			out.push({ id: unique(block.id), tree, ...meta });
		}
		const whole = row.length > 1 ? withoutLoose(out, (b) => isDouble(b.tree)) : out;
		if (whole.length) rows.push(whole);
	}
	rows = withoutLoose(rows, (row) => row.length === 1 && isDouble(row[0]!.tree));
	// Sub-group ids are unique too (a copy pasted twice, an edit by hand).
	const reid = (tree: TocTree): TocTree => (typeof tree === "string" ? tree : { dir: tree.dir, items: tree.items.map(reid), ...(tree.group ? { group: { ...tree.group, id: unique(tree.group.id) } } : {}) });
	for (const row of rows) for (const block of row) block.tree = reid(block.tree);
	const n = Math.max(1, Math.round(perRow));
	const fresh = new Set<TocBlock[]>();
	for (const id of children) {
		if (seen.has(id)) continue;
		let last = rows[rows.length - 1];
		// A row of another frame is not filled up: a new card starts a row of the main frame.
		if (!last || last.length >= n || (!fresh.has(last) && !canFill(last))) {
			rows.push((last = []));
			fresh.add(last);
		}
		last.push({ id: unique(`b-${id}`), tree: id });
	}
	return colorGroups({ rows }, presetColor);
}

/**
 * Groups without a color get one: blocks the next one not in use, sub-groups one different from
 * every group around them (so nested outlines stay apart).
 */
function colorGroups(arr: TocArrangement, presetColor: (depth: number) => boolean = () => false): TocArrangement {
	const used = new Set(arr.rows.flat().map((b) => b.color).filter((c): c is string => !!c));
	let next = 0;
	const pick = () => {
		const free = GROUP_COLORS.find((c) => !used.has(c));
		const color = free ?? GROUP_COLORS[next++ % GROUP_COLORS.length]!;
		used.add(color);
		return color;
	};
	const paint = (tree: TocTree, around: string[], index: number, depth: number): TocTree => {
		if (typeof tree === "string") return tree;
		let group = tree.group;
		if (group && !group.plain && !group.color && !presetColor(depth)) {
			const color = GROUP_COLORS.find((c, i) => !around.includes(c) && i >= index % GROUP_COLORS.length) ?? GROUP_COLORS.find((c) => !around.includes(c)) ?? GROUP_COLORS[0]!;
			group = { ...group, color };
		}
		const inner = group?.color ? [...around, group.color] : around;
		const below = group && !group.plain ? depth + 1 : depth;
		return { dir: tree.dir, items: tree.items.map((item, i) => paint(item, inner, index + i + 1, below)), ...(group ? { group } : {}) };
	};
	return {
		rows: arr.rows.map((row) =>
			row.map((b) => {
				// A stack has no outline of its own; the sub-groups in it get colors as in a group.
				if (b.stack && typeof b.tree !== "string") return { id: b.id, tree: paint(b.tree, [], 1, 0), stack: true };
				if (!isGroup(b)) return { id: b.id, tree: b.tree };
				if (b.plain) return { ...b, tree: paint(b.tree, [], 1, 0) };
				const color = b.color ?? (presetColor(0) ? undefined : pick());
				return { ...b, ...(color ? { color } : {}), tree: paint(b.tree, color ? [color] : [], 1, 1) };
			}),
		),
	};
}

function axisOf(side: Side): "row" | "col" {
	return side === "left" || side === "right" ? "row" : "col";
}

/** Whether `item` is the cell or the sub-group a drop names. */
type Match = (item: TocTree) => boolean;
const isCell =
	(card: string): Match =>
	(item) =>
		item === card;
const isSub =
	(sub: string): Match =>
	(item) =>
		typeof item !== "string" && item.group?.id === sub;

/**
 * `tree` with `payload` put beside (left, right) or above / below (top, bottom) the item (a cell,
 * or a sub-group) that `target` matches.
 */
function insertBeside(tree: TocTree, target: Match, payload: TocTree, side: Side): TocTree {
	const dir = axisOf(side);
	const before = side === "left" || side === "top";
	if (target(tree)) return { dir, items: before ? [payload, tree] : [tree, payload] };
	if (typeof tree === "string") return tree;
	const items: TocTree[] = [];
	for (const item of tree.items) {
		if (target(item) && tree.dir === dir) {
			if (before) items.push(payload, item);
			else items.push(item, payload);
		} else items.push(insertBeside(item, target, payload, side));
	}
	return { dir: tree.dir, items, ...(tree.group ? { group: tree.group } : {}) };
}

/** `tree` with the cell `target` and `payload` made into a new sub-group, where the cell was. */
function wrapAsSub(tree: TocTree, target: string, payload: TocTree, side: Side, id: string, plain = false): TocTree {
	if (typeof tree === "string") {
		if (tree !== target) return tree;
		const before = side === "left" || side === "top";
		return { dir: axisOf(side), items: before ? [payload, tree] : [tree, payload], group: { id, ...(plain ? { plain } : {}) } };
	}
	return { dir: tree.dir, items: tree.items.map((item) => wrapAsSub(item, target, payload, side, id, plain)), ...(tree.group ? { group: tree.group } : {}) };
}

/** Takes `cards` out of every block but `except` (groups close up; an emptied block goes away). */
function withoutCards(arr: TocArrangement, cards: ReadonlySet<string>, except?: TocBlock, keepSingles = false): TocArrangement {
	const rows = arr.rows
		.map((row) =>
			row
				.map((b) => {
					if (b === except) return b;
					const all = new Set(cardsOf(b.tree).filter((c) => !cards.has(c)));
					const tree = prune(b.tree, all, new Set(), keepSingles);
					return tree === null ? null : { ...b, tree };
				})
				.filter((b): b is TocBlock => !!b),
		)
		.filter((row) => row.length > 0);
	return { rows };
}

/**
 * `cells` (new to the level) put right below the cell `target`, in its group and sub-group
 * (a cell of its own and them become a stack). Unknown target: unchanged.
 */
export function insertCells(arr: TocArrangement, cells: readonly string[], target: string): TocArrangement {
	if (!cells.length) return arr;
	const found = findBlock(arr, (b) => cardsOf(b.tree).includes(target));
	if (!found) return arr;
	const payload: TocTree = cells.length === 1 ? cells[0]! : { dir: "col", items: [...cells] };
	const rows = arr.rows.map((row, r) =>
		r !== found.row ? row : row.map((b, i) => (i !== found.index ? b : { ...b, ...(typeof b.tree === "string" ? { stack: true } : {}), tree: insertBeside(b.tree, isCell(target), payload, "bottom") })),
	);
	return { rows };
}

/** `arr` without the cells `cards` (a card that left the level): groups keep their outline, an emptied one goes away. */
export function withoutCells(arr: TocArrangement, cards: ReadonlySet<string>): TocArrangement {
	return withoutCards(arr, cards, undefined, true);
}

function findBlock(arr: TocArrangement, pred: (b: TocBlock) => boolean): { row: number; index: number; block: TocBlock } | null {
	for (let r = 0; r < arr.rows.length; r++) {
		const row = arr.rows[r]!;
		for (let i = 0; i < row.length; i++) if (pred(row[i]!)) return { row: r, index: i, block: row[i]! };
	}
	return null;
}

/** What is moved: its tree, and the block it comes from. */
function payloadOf(arr: TocArrangement, moving: TocMoving): { tree: TocTree; block: TocBlock } | null {
	if (moving.kind === "card") {
		const found = findBlock(arr, (b) => cardsOf(b.tree).includes(moving.card));
		return found ? { tree: moving.card, block: found.block } : null;
	}
	if (moving.kind === "sub") {
		const found = findSub(arr, moving.sub);
		return found ? { tree: found.split, block: found.block } : null;
	}
	const found = findBlock(arr, (b) => b.id === moving.block);
	return found ? { tree: found.block.tree, block: found.block } : null;
}

/**
 * Moves a cell, a sub-group or a group to `drop`. `children` are the parent's children (for
 * normalizing); `newId` names a block or sub-group made by the move. Returns the arrangement
 * unchanged when the drop makes no sense (onto itself, a group into itself).
 */
export function moveIn(arr: TocArrangement, moving: TocMoving, drop: TocDrop, children: readonly string[], newId: string): TocArrangement {
	const source = payloadOf(arr, moving);
	if (!source) return arr;
	let payload = source.tree;
	const moved = new Set(cardsOf(payload));
	if (drop.kind === "beside" && moving.kind === "card") {
		// A card dropped at the edge of the sub-group it is in (between its outline and its first
		// or last cell): it goes to that end inside the sub-group.
		const own = findSub(arr, drop.sub);
		const cards = own ? cardsOf(own.split).filter((c) => !moved.has(c)) : [];
		// Along the sub-group's own direction only (top or bottom of a column): a slip across it changes nothing.
		if (own && own.split.dir === axisOf(drop.side) && cards.length < cardsOf(own.split).length) {
			const anchor = drop.side === "top" || drop.side === "left" ? cards[0] : cards[cards.length - 1];
			return anchor ? moveIn(arr, moving, { kind: "cell", card: anchor, side: drop.side }, children, newId) : arr;
		}
	}
	if (drop.kind === "cell" || drop.kind === "sub" || drop.kind === "beside") {
		if (drop.kind !== "beside" && moved.has(drop.card)) return arr;
		const sub = drop.kind === "beside" ? findSub(arr, drop.sub) : null;
		if (drop.kind === "beside" && (!sub || cardsOf(sub.split).some((c) => moved.has(c)))) return arr;
		// A whole group dropped into another place keeps its cells' layout and its outline: it
		// goes in as a sub-group (it never dissolves into the cells around it).
		if (moving.kind === "block" && isGroup(source.block) && typeof payload !== "string") payload = { dir: payload.dir, items: payload.items, group: { id: source.block.id, ...styleOf(source.block) } };
		// Take it out first (cards are unique, so the target is still found by its id).
		// Groups the cell leaves keep their outline for now: dropped back beside a cell of the same
		// group, it must still be that group (normalize dissolves what is really left alone).
		const rest = moving.kind === "block" ? { rows: arr.rows.map((row) => row.filter((b) => b.id !== moving.block)).filter((row) => row.length > 0) } : withoutCards(arr, moved, undefined, true);
		const anchor = drop.kind === "beside" ? cardsOf(sub!.split)[0]! : drop.card;
		const target = findBlock(rest, (b) => cardsOf(b.tree).includes(anchor));
		if (!target) return arr;
		const inserted = payload;
		const place = (tree: TocTree) =>
			drop.kind === "sub" ? wrapAsSub(tree, drop.card, inserted, drop.side, newId, drop.plain) : insertBeside(tree, drop.kind === "beside" ? isSub(drop.sub) : isCell(drop.card), inserted, drop.side);
		// A cell of its own with a cell beside it: a stack (no outline) when asked, else a group.
		const flags = (b: TocBlock): TocBlock => (drop.kind === "cell" && drop.stack && (typeof b.tree === "string" || b.stack) ? { ...b, stack: true } : typeof b.tree === "string" ? { id: b.id, tree: b.tree, ...(drop.kind === "cell" && drop.plain ? { plain: true } : {}) } : b);
		const rows = rest.rows.map((row, r) => (r === target.row ? row.map((b, i) => (i === target.index ? { ...flags(b), tree: place(b.tree) } : b)) : row));
		return normalize({ rows }, children, Number.POSITIVE_INFINITY);
	}
	if (drop.kind === "block") {
		if (moving.kind === "block" && moving.block === drop.block) return arr;
		if (moving.kind === "block" && isGroup(source.block) && typeof payload !== "string") payload = { dir: payload.dir, items: payload.items, group: { id: source.block.id, ...styleOf(source.block) } };
		const rest = moving.kind === "block" ? { rows: arr.rows.map((row) => row.filter((b) => b.id !== moving.block)).filter((row) => row.length > 0) } : withoutCards(arr, moved, undefined, true);
		const target = findBlock(rest, (b) => b.id === drop.block);
		if (!target) return arr;
		const b = target.block;
		const before = drop.side === "top" || drop.side === "left";
		const dir = axisOf(drop.side);
		// The group keeps its outline as a sub-group of the new stack; the moved item goes beside it.
		const own: TocTree = isGroup(b) ? { dir: typeof b.tree === "string" ? "row" : b.tree.dir, items: typeof b.tree === "string" ? [b.tree] : b.tree.items, group: { id: b.id, ...styleOf(b) } } : b.tree;
		const tree: TocTree =
			b.stack && typeof b.tree !== "string" && b.tree.dir === dir ? { dir, items: before ? [payload, ...b.tree.items] : [...b.tree.items, payload] } : { dir, items: before ? [payload, own] : [own, payload] };
		const placed: TocBlock = { id: newId, tree, stack: true };
		const rows = rest.rows.map((row, r) => (r === target.row ? row.map((x, i) => (i === target.index ? placed : x)) : row));
		return normalize({ rows }, children, Number.POSITIVE_INFINITY);
	}
	// A grid cell of its own: put the new block in first (indices are the ones the drop was
	// measured on), then take the original out. A sub-group moved out becomes a group of its own.
	let placed: TocBlock;
	if (moving.kind === "block") placed = { ...source.block };
	else if (moving.kind === "sub" && typeof payload !== "string") placed = { id: newId, tree: { dir: payload.dir, items: payload.items }, ...(payload.group ? styleOf(payload.group) : {}) };
	else placed = { id: newId, tree: payload };
	const rows = arr.rows.map((row) => [...row]);
	const r = Math.max(0, Math.min(drop.row, rows.length));
	if (drop.newRow || r === rows.length) rows.splice(r, 0, [placed]);
	else rows[r]!.splice(Math.max(0, Math.min(drop.index, rows[r]!.length)), 0, placed);
	let out: TocArrangement = { rows };
	if (moving.kind === "block") out = { rows: out.rows.map((row) => row.filter((b) => b === placed || b !== source.block)).filter((row) => row.length > 0) };
	else out = withoutCards(out, moved, placed);
	const clean = { rows: out.rows.map((row) => row.map((b) => ({ id: b.id, tree: b.tree, ...metaOf(b) }))) };
	return normalize(clean, children, Number.POSITIVE_INFINITY);
}

/** Changes the sub-groups of a tree by `fn` (null: the sub-group goes, its cells stay in its place). */
function mapSubs(tree: TocTree, id: string, fn: (g: TocSubGroup) => TocSubGroup | null): TocTree {
	if (typeof tree === "string") return tree;
	const items = tree.items.map((item) => mapSubs(item, id, fn));
	if (tree.group?.id !== id) return { dir: tree.dir, items, ...(tree.group ? { group: tree.group } : {}) };
	const group = fn(tree.group);
	return group ? { dir: tree.dir, items, group } : { dir: tree.dir, items };
}

/**
 * Changes a group's or sub-group's outline: the fields given (undefined: back to the default; for
 * the color, an automatic one).
 */
export function restyle(arr: TocArrangement, id: string, patch: TocGroupStyle): TocArrangement {
	return {
		rows: arr.rows.map((row) =>
			row.map((b) => {
				if (b.id === id) return { id: b.id, tree: b.tree, ...styleOf({ ...styleOf(b), ...patch }) };
				return { ...b, tree: mapSubs(b.tree, id, (g) => ({ id: g.id, ...styleOf({ ...styleOf(g), ...patch }) })) };
			}),
		),
	};
}

/** A group's or sub-group's outline color (undefined: back to an automatic one). */
export function recolor(arr: TocArrangement, id: string, color: string | undefined): TocArrangement {
	return restyle(arr, id, { color });
}

/** The outline of group or sub-group `id` as stored. */
export function styleOfGroup(arr: TocArrangement, id: string): TocGroupStyle | null {
	const block = arr.rows.flat().find((b) => b.id === id);
	if (block) return styleOf(block);
	const sub = findSub(arr, id);
	return sub?.split.group ? styleOf(sub.split.group) : null;
}

/**
 * Breaks a group up: a block's cells become cells of the grid of their own, in its place; a
 * sub-group's cells stay where they are in the group around it.
 */
export function ungroup(arr: TocArrangement, id: string): TocArrangement {
	return {
		rows: arr.rows.map((row) =>
			row.flatMap((b): TocBlock[] => {
				if (b.id === id) return cardsOf(b.tree).map((card, i) => ({ id: i === 0 ? b.id : `${b.id}-${i}`, tree: card }));
				const tree = mapSubs(b.tree, id, () => null);
				// The freed split merges into a parent running the same way.
				return [{ ...b, tree: prune(tree, new Set(cardsOf(tree)), new Set()) ?? tree }];
			}),
		),
	};
}

// ---------- named groups (Lyndilsaid Extension) ----------

/** The cards that name groups in `arr`, with the id of the group or sub-group each names. */
export function namedGroups(arr: TocArrangement | undefined): Map<string, string> {
	const out = new Map<string, string>();
	for (const block of arr?.rows.flat() ?? []) {
		if (block.card) out.set(block.card, block.id);
		for (const split of subGroupsOf(block.tree)) if (split.group?.card) out.set(split.group.card, split.group.id);
	}
	return out;
}

/**
 * The cells a level shows: the parent's children, a card that names a group replaced by its own
 * children (at any depth: a named group in a named group).
 */
export function levelCells(children: readonly string[], named: ReadonlyMap<string, string>, kidsOf: (id: string) => string[]): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const add = (id: string) => {
		if (seen.has(id)) return;
		seen.add(id);
		if (named.has(id)) for (const kid of kidsOf(id)) add(kid);
		else out.push(id);
	};
	for (const id of children) add(id);
	return out;
}

/** The tree of group or sub-group `id`, and the block it is in. */
function groupTree(arr: TocArrangement, id: string): { block: TocBlock; tree: TocTree } | null {
	const block = arr.rows.flat().find((b) => b.id === id);
	if (block) return { block, tree: block.tree };
	const sub = findSub(arr, id);
	return sub ? { block: sub.block, tree: sub.split } : null;
}

/** `tree` with `cell` added at the end of the group or sub-group `id`. */
function appendTo(arr: TocArrangement, id: string, cell: string): TocArrangement {
	const grow = (tree: TocTree): TocTree => (typeof tree === "string" ? { dir: "row", items: [tree, cell] } : { dir: tree.dir, items: [...tree.items, cell], ...(tree.group ? { group: tree.group } : {}) });
	return {
		rows: arr.rows.map((row) =>
			row.map((b) => {
				if (b.id === id) return { ...b, tree: grow(b.tree) };
				return { ...b, tree: withSub(b.tree, id, grow) };
			}),
		),
	};
}

function withSub(tree: TocTree, id: string, fn: (t: TocTree) => TocTree): TocTree {
	if (typeof tree === "string") return tree;
	if (tree.group?.id === id) return fn(tree);
	return { dir: tree.dir, items: tree.items.map((item) => withSub(item, id, fn)), ...(tree.group ? { group: tree.group } : {}) };
}

/**
 * Keeps each named group holding its name card's children: a child shown elsewhere in the level
 * (a card added under the name on the board, in the column view or in Markdown) moves into it.
 */
export function placeNamed(arr: TocArrangement, named: ReadonlyMap<string, string>, kidsOf: (id: string) => string[]): TocArrangement {
	let out = arr;
	for (const [card, id] of named) {
		const found = groupTree(out, id);
		if (!found) continue;
		const inside = new Set(cardsOf(found.tree));
		for (const kid of kidsOf(card)) {
			if (named.has(kid) || inside.has(kid)) continue;
			if (!out.rows.flat().some((b) => cardsOf(b.tree).includes(kid))) continue;
			out = appendTo(withoutCards(out, new Set([kid])), id, kid);
			inside.add(kid);
		}
	}
	return out;
}

/**
 * Where each card of a level belongs in the hierarchy: under the card naming the innermost named
 * group around it, else under the level's parent ("" at a page's top). Name cards are included:
 * under the name of the group around theirs.
 */
export function parentsIn(arr: TocArrangement, levelParent: string): Map<string, string> {
	const out = new Map<string, string>();
	const walk = (tree: TocTree, parent: string) => {
		if (typeof tree === "string") return void out.set(tree, parent);
		let inner = parent;
		if (tree.group?.card) {
			out.set(tree.group.card, parent);
			inner = tree.group.card;
		}
		for (const item of tree.items) walk(item, inner);
	};
	for (const block of arr.rows.flat()) {
		if (block.card) {
			out.set(block.card, levelParent);
			walk(block.tree, block.card);
		} else walk(block.tree, levelParent);
	}
	return out;
}

/** Gives group or sub-group `id` the name card `card` (undefined: takes the name away). */
export function setGroupName(arr: TocArrangement, id: string, card: string | undefined): TocArrangement {
	return {
		rows: arr.rows.map((row) =>
			row.map((b) => {
				if (b.id === id) {
					const { card: _old, ...rest } = b;
					return card ? { ...rest, card } : rest;
				}
				return {
					...b,
					tree: mapSubs(b.tree, id, (g) => {
						const { card: _old, ...rest } = g;
						return card ? { ...rest, card } : rest;
					}),
				};
			}),
		),
	};
}

// ---------- frames ----------
//
// A level's cells can be shown in several frames side by side, all named after the level's card
// (a card dragged out of the frame starts a new one). The hierarchy does not change: it is only
// where the rows are shown. Which frame each row is in is stored apart from the arrangement, by
// cell (`tocFrames`), so every change of the arrangement keeps it: a row is in the frame of its
// first cell, frame 0 when it has none.

/** Frames are laid out in lines: frame number = line * FRAME_LINE + place in the line. */
export const FRAME_LINE = 100;
export const MAX_FRAME_LINES = 10;
export const frameLine = (frame: number): number => Math.floor(frame / FRAME_LINE);

/**
 * The cells of a level in reading order: frame by frame (left to right, line by line), and in
 * each frame row by row. This is the order of the cards among their siblings.
 */
export function readingOrder(arr: TocArrangement, frames: TocFrames): string[] {
	const out: string[] = [];
	for (const { rows } of framedRows(arr, frames)) for (const r of rows) for (const b of arr.rows[r]!) out.push(...cardsOf(b.tree));
	return out;
}

/** Frame of each cell of a level (cells of frame 0 are left out). */
export type TocFrames = Record<string, number>;

/** The frame row `row` is shown in. */
export function rowFrame(row: readonly TocBlock[], frames: TocFrames): number {
	const first = row[0] ? cardsOf(row[0].tree)[0] : undefined;
	return (first !== undefined && frames[first]) || 0;
}

/** The frames shown (0 always, then the others in order), each with its rows' indices. */
export function framedRows(arr: TocArrangement, frames: TocFrames): { frame: number; rows: number[] }[] {
	const by = new Map<number, number[]>([[0, []]]);
	arr.rows.forEach((row, i) => {
		const f = rowFrame(row, frames);
		by.set(f, [...(by.get(f) ?? []), i]);
	});
	return [...by.entries()].filter(([f, rows]) => f === 0 || rows.length).sort((a, b) => a[0] - b[0]).map(([frame, rows]) => ({ frame, rows }));
}

/** The frame a drop lands in (decided before the move). */
export function frameOfDrop(arr: TocArrangement, frames: TocFrames, drop: TocDrop): number {
	if (drop.kind === "slot") return drop.frame ?? (arr.rows[drop.row] ? rowFrame(arr.rows[drop.row]!, frames) : 0);
	const has = (row: TocBlock[]) =>
		drop.kind === "block" ? row.some((b) => b.id === drop.block) : drop.kind === "beside" ? row.some((b) => subGroupsOf(b.tree).some((g) => g.group?.id === drop.sub)) : row.some((b) => cardsOf(b.tree).includes(drop.card));
	const row = arr.rows.find(has);
	return row ? rowFrame(row, frames) : 0;
}

/**
 * The frames after `cells` moved into frame `frame` of `arr` (the arrangement after the move):
 * every row then takes the frame of its first cell, so a row is never split between frames.
 */
export function withFrame(arr: TocArrangement, frames: TocFrames, cells: readonly string[], frame: number): TocFrames {
	const set: TocFrames = { ...frames };
	for (const c of cells) set[c] = frame;
	const out: TocFrames = {};
	for (const row of arr.rows) {
		const f = rowFrame(row, set);
		if (f) for (const b of row) for (const c of cardsOf(b.tree)) out[c] = f;
	}
	return out;
}

/** `tree` with the first of `cells` replaced by `split` and the other cells left out (null when empty). */
function gatherCells(tree: TocTree, cells: ReadonlySet<string>, split: TocSplit, state: { placed: boolean }): TocTree | null {
	if (typeof tree === "string") {
		if (!cells.has(tree)) return tree;
		if (state.placed) return null;
		state.placed = true;
		return split;
	}
	const items = tree.items.map((t) => gatherCells(t, cells, split, state)).filter((t): t is TocTree => t !== null);
	if (!items.length) return null;
	return { ...tree, items };
}

/**
 * The cells `cells` made into a group where the first of them is: a sub-group when they all are
 * in the same group (and are not the whole group), else a new group of the grid (in the cell of
 * the grid of the first one). `children` as for moveIn. Unchanged when fewer than two cells.
 */
export function groupCells(arr: TocArrangement, cells: readonly string[], children: readonly string[], newId: string): TocArrangement {
	const all = arr.rows.flatMap((row) => row.flatMap((b) => cardsOf(b.tree)));
	const ordered = all.filter((c) => cells.includes(c));
	if (ordered.length < 2) return arr;
	const set = new Set(ordered);
	const first = findBlock(arr, (b) => cardsOf(b.tree).includes(ordered[0]!));
	if (!first) return arr;
	const own = cardsOf(first.block.tree);
	const sameBlock = ordered.every((c) => own.includes(c));
	if (sameBlock && isGroup(first.block) && own.length > ordered.length) {
		const split: TocSplit = { dir: "col", items: [...ordered], group: { id: newId } };
		const tree = gatherCells(first.block.tree, set, split, { placed: false });
		if (!tree) return arr;
		const rows = arr.rows.map((row, r) => (r !== first.row ? row : row.map((b, i) => (i === first.index ? { ...b, tree } : b))));
		return normalize({ rows }, children, Number.POSITIVE_INFINITY);
	}
	// The chosen cells keep how they were arranged (15 Dec: grouping everything undid every group and
	// sub-group and lost the layout): a group chosen whole becomes a sub-group of the new group with
	// its outline and arrangement, the cells of a group chosen in part keep its sub-groups, and the
	// grid's rows stay rows.
	const keep = (t: TocTree): TocTree | null => {
		if (typeof t === "string") return set.has(t) ? t : null;
		const items = t.items.map(keep).filter((x): x is TocTree => x !== null);
		if (!items.length) return null;
		if (items.length === 1 && !t.group) return items[0]!;
		return { ...t, items };
	};
	const lines: TocTree[] = [];
	for (const row of arr.rows) {
		const line: TocTree[] = [];
		for (const b of row) {
			const cs = cardsOf(b.tree);
			if (!cs.some((c) => set.has(c))) continue;
			const tree = keep(b.tree);
			if (!tree) continue;
			if (isGroup(b) && cs.every((c) => set.has(c))) {
				const split: TocSplit = typeof tree === "string" ? { dir: "col", items: [tree] } : { ...tree };
				line.push({ ...split, group: { id: b.id, ...styleOf(b) } });
			} else if (typeof tree !== "string" && !tree.group && tree.dir === "row") line.push(...tree.items);
			else line.push(tree);
		}
		if (line.length) lines.push(line.length === 1 ? line[0]! : { dir: "row", items: line });
	}
	const placed: TocBlock = { id: newId, tree: lines.length === 1 && typeof lines[0] !== "string" && !lines[0]!.group ? lines[0]! : { dir: "col", items: lines.length ? lines : [...ordered] } };
	const rows = arr.rows.map((row) => [...row]);
	rows[first.row]!.splice(first.index, 0, placed);
	const out = withoutCards({ rows }, set, placed);
	const clean = { rows: out.rows.map((row) => row.map((b) => ({ id: b.id, tree: b.tree, ...metaOf(b) }))) };
	return normalize(clean, children, Number.POSITIVE_INFINITY);
}
