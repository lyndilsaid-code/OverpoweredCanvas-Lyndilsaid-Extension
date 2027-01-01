/**
 * Cards that come to a level from elsewhere, next to one of its cards: in the grid of that level
 * they stand in the same group and sub-group, right below it. Without this the grid, that did not
 * know them, put them in a cell of their own at its end (1 Jan).
 */
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { cardsOf, insertCells, withoutCells } from "./toc-layout";

/** Inside the caller's undo step. A level never arranged by hand needs nothing: its grid follows the order. */
export function keepBeside(ctx: ModuleContext<object>, canvas: CanvasLike, ids: readonly string[], beside: string): void {
	const root = ctx.data.root(canvas);
	const all = root.get().tocLayouts ?? {};
	const key = Object.keys(all).find((k) => all[k]!.rows.some((row) => row.some((b) => cardsOf(b.tree).includes(beside))));
	if (!key || !ids.length || ids.includes(beside)) return;
	root.set({ tocLayouts: { ...all, [key]: insertCells(withoutCells(all[key]!, new Set(ids)), ids, beside) } });
}
