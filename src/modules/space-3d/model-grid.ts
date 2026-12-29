/** The grid's own arrangement of a level (rows, groups, sub-groups, names), as the 3D model lays it out. */
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { gridLookHost } from "../presentation/api";
import { levelLayout } from "../presentation/level-layout";
import { framedRows, isGroup, isSep, type TocBlock, type TocGroupStyle, type TocTree } from "../presentation/toc-layout";
import type { Rgb } from "./boxes";
import { TOP } from "./layout";
import type { ModelSplit } from "./model";

/** `color`: a group's color (a canvas color's number, or "#rrggbb") as the view shows it. */
export function gridOf(ctx: ModuleContext<object>, canvas: CanvasLike, kidsOf: (id: string) => string[], color: (c: string) => Rgb | null): (id: string, kids: readonly string[]) => ModelSplit {
	const look = gridLookHost.look?.();
	return (id, kids) => {
		const { arrangement, frames, named } = levelLayout(ctx, canvas, id === TOP ? "page:" : id, kids, kidsOf, {
			simple: look?.simple ?? false,
			perRow: look?.perRow ?? 3,
			presetColor: (d) => !!look?.levels[d]?.color,
			columns: null,
		});
		const group = (own: TocGroupStyle, gid: string, level: number): ModelSplit["group"] => {
			// A color picked by hand wins; an automatic one gives way to the level's preset, as in the grid.
			const c = (own.colorSet ? own.color : undefined) ?? look?.levels[level]?.color ?? own.color;
			return { id: gid, color: c ? color(c) : null, ...(own.card && named.has(own.card) ? { name: own.card } : {}), ...(own.width !== undefined ? { width: own.width } : {}), ...(own.line ? { line: own.line } : {}) };
		};
		const walk = (t: TocTree, level: number): string | ModelSplit | null => {
			if (typeof t === "string") return isSep(t) ? null : t;
			const items = t.items.map((i) => walk(i, level + (t.group ? 1 : 0))).filter((i): i is string | ModelSplit => i !== null);
			return items.length ? { dir: t.dir, items, ...(t.group && !t.group.plain ? { group: group(t.group, t.group.id, level) } : {}) } : null;
		};
		const block = (b: TocBlock): string | ModelSplit | null => {
			if (!isGroup(b)) return walk(b.tree, 0);
			const inner = walk(b.tree, 1);
			if (inner === null) return null;
			if (b.plain) return inner;
			const g = group(b, b.id, 0);
			return typeof inner === "string" || inner.group ? { dir: "row", items: [inner], group: g } : { ...inner, group: g };
		};
		const rows = framedRows(arrangement, frames).flatMap((f) => f.rows.map((r) => arrangement.rows[r]!));
		return { dir: "col", items: rows.map((r): ModelSplit => ({ dir: "row", items: r.map(block).filter((i): i is string | ModelSplit => i !== null) })).filter((r) => r.items.length) };
	};
}

/** The group each card of a level is in (a sub-group counts as the group around it); cards in none are left out (pure). */
export function groupOf(level: ModelSplit): Map<string, string> {
	const out = new Map<string, string>();
	const walk = (s: ModelSplit, inside: string | null) => {
		const group = inside ?? s.group?.id ?? null;
		if (group !== null && s.group?.name) out.set(s.group.name, group);
		for (const i of s.items) {
			if (typeof i !== "string") walk(i, group);
			else if (group !== null) out.set(i, group);
		}
	};
	walk(level, null);
	return out;
}
