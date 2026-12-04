/**
 * Panes: the grid of one note shown in several panes of the same tab, each at its own level and
 * zoom. This file holds the geometry (pure): where each pane sits for a layout and its splits,
 * as fractions of the board (0..1), and the lines between panes that a drag moves.
 */

import { Menu } from "obsidian";
import type { CanvasLike } from "../../internals/types";

/** For tutorials: shows a canvas's grid in a layout of panes (set while the module is on). */
export const tocPanesHost: { setLayout: ((canvas: CanvasLike, layout: PaneLayout) => void) | null } = { setLayout: null };
/** For tutorials: shows a canvas's column view in a layout of panes (set while the module is on). */
export const columnPanesHost: { setLayout: ((canvas: CanvasLike, layout: PaneLayout) => void) | null } = { setLayout: null };

export const PANE_LAYOUTS = ["1", "2v", "2h", "1+2", "3", "4"] as const;
export type PaneLayout = (typeof PANE_LAYOUTS)[number];

/** A pane's place, as fractions of the board. */
export interface PaneRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A line between panes: `axis` "x" moves left and right (a vertical line), "y" up and down. */
export interface PaneDivider extends PaneRect {
	axis: "x" | "y";
	/** The split it moves. */
	split: number;
}

/** The smallest a pane gets (fraction of the board). */
export const MIN_PANE = 0.15;

export const LAYOUT_ICONS: Record<PaneLayout, string> = { "1": "square", "2v": "columns-2", "2h": "rows-2", "1+2": "layout-panel-left", "3": "columns-3", "4": "layout-grid" };

/** The menu of layouts (the grid, the column view and the map share it). */
export function showPanesMenu(t: (key: `presentation.toc.panes.${PaneLayout}`) => string, current: PaneLayout, at: { x: number; y: number }, pick: (layout: PaneLayout) => void): void {
	const menu = new Menu();
	for (const layout of PANE_LAYOUTS)
		menu.addItem((item) =>
			item
				.setTitle(t(`presentation.toc.panes.${layout}`))
				.setIcon(LAYOUT_ICONS[layout])
				.setChecked(layout === current)
				.onClick(() => pick(layout)),
		);
	menu.showAtPosition(at);
}

export const paneCount = (layout: PaneLayout): number => ({ "1": 1, "2v": 2, "2h": 2, "1+2": 3, "3": 3, "4": 4 })[layout];

export const isPaneLayout = (v: unknown): v is PaneLayout => typeof v === "string" && (PANE_LAYOUTS as readonly string[]).includes(v);

export function defaultSplits(layout: PaneLayout): number[] {
	if (layout === "1") return [];
	if (layout === "2v" || layout === "2h") return [0.5];
	if (layout === "3") return [1 / 3, 2 / 3];
	return [0.5, 0.5];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Splits kept in range: every pane at least MIN_PANE, the two lines of "3" in order. */
export function clampSplits(layout: PaneLayout, splits: readonly number[]): number[] {
	const base = defaultSplits(layout);
	const s = base.map((d, i) => (Number.isFinite(splits[i]) ? (splits[i] as number) : d));
	if (layout === "3") {
		const a = clamp(s[0]!, MIN_PANE, 1 - 2 * MIN_PANE);
		return [a, clamp(s[1]!, a + MIN_PANE, 1 - MIN_PANE)];
	}
	return s.map((v) => clamp(v, MIN_PANE, 1 - MIN_PANE));
}

export function paneRects(layout: PaneLayout, splits: readonly number[]): PaneRect[] {
	const s = clampSplits(layout, splits);
	const a = s[0] ?? 0.5;
	const b = s[1] ?? 0.5;
	switch (layout) {
		case "1":
			return [{ x: 0, y: 0, w: 1, h: 1 }];
		case "2v":
			return [
				{ x: 0, y: 0, w: a, h: 1 },
				{ x: a, y: 0, w: 1 - a, h: 1 },
			];
		case "2h":
			return [
				{ x: 0, y: 0, w: 1, h: a },
				{ x: 0, y: a, w: 1, h: 1 - a },
			];
		case "1+2":
			return [
				{ x: 0, y: 0, w: a, h: 1 },
				{ x: a, y: 0, w: 1 - a, h: b },
				{ x: a, y: b, w: 1 - a, h: 1 - b },
			];
		case "3":
			return [
				{ x: 0, y: 0, w: a, h: 1 },
				{ x: a, y: 0, w: b - a, h: 1 },
				{ x: b, y: 0, w: 1 - b, h: 1 },
			];
		case "4":
			return [
				{ x: 0, y: 0, w: a, h: b },
				{ x: a, y: 0, w: 1 - a, h: b },
				{ x: 0, y: b, w: a, h: 1 - b },
				{ x: a, y: b, w: 1 - a, h: 1 - b },
			];
	}
}

export function paneDividers(layout: PaneLayout, splits: readonly number[]): PaneDivider[] {
	const s = clampSplits(layout, splits);
	const a = s[0] ?? 0.5;
	const b = s[1] ?? 0.5;
	const v = (x: number, split: number, y = 0, h = 1): PaneDivider => ({ axis: "x", split, x, y, w: 0, h });
	const hz = (y: number, split: number, x = 0, w = 1): PaneDivider => ({ axis: "y", split, x, y, w, h: 0 });
	switch (layout) {
		case "1":
			return [];
		case "2v":
			return [v(a, 0)];
		case "2h":
			return [hz(a, 0)];
		case "1+2":
			return [v(a, 0), hz(b, 1, a, 1 - a)];
		case "3":
			return [v(a, 0), v(b, 1)];
		case "4":
			return [v(a, 0), hz(b, 1)];
	}
}

/** The splits after the line of split `index` was dragged to `at` (fraction of the board). */
export function moveSplit(layout: PaneLayout, splits: readonly number[], index: number, at: number): number[] {
	const s = clampSplits(layout, splits);
	if (index < 0 || index >= s.length) return s;
	s[index] = at;
	return clampSplits(layout, s);
}
