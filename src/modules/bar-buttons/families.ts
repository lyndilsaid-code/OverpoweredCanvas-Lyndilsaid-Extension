/**
 * Tools of one kind of a view's bar, under one button (29 Dec: too many tools side by side). The
 * views draw their bars as they like; a family names its buttons by what they carry. Their order
 * on the bar is kept, and the family's button stands where its first one was.
 */
import type { I18nKey } from "../../i18n";

export interface Family {
	id: string;
	icon: string;
	label: I18nKey;
	/** CSS selectors of its buttons. */
	members: string;
}

const add: Family = { id: "add", icon: "plus", label: "barButtons.family.add", members: ".opc-toc-add, .opc-toc-bar, .opc-toc-arrow" };
const gridLook: Family = {
	id: "look",
	icon: "layout-grid",
	label: "barButtons.family.look",
	members: ".opc-toc-actual, .opc-toc-lock, .opc-toc-cascade, .opc-toc-cascade-all, .opc-toc-mode, .opc-toc-zg-options, .opc-toc-zg-table, .opc-toc-panes",
};

export const FAMILIES: Readonly<Record<string, readonly Family[]>> = {
	table: [{ id: "cells", icon: "table-properties", label: "barButtons.family.cells", members: "[data-table]" }],
	cards: [
		{ id: "cards", icon: "list-plus", label: "barButtons.family.cards", members: '[data-walk="child"], [data-walk="sister"], [data-walk="move"]' },
		{ id: "shown", icon: "sliders-horizontal", label: "barButtons.family.shown", members: '[data-walk="places"], [data-walk="grand"], [data-walk="options"], [data-look="options"]' },
	],
	grid: [add, gridLook],
	"zoom-grid": [add, gridLook],
	"grid-pages": [add, { id: "pages", icon: "file-stack", label: "barButtons.family.pages", members: ".opc-gp-mode, .opc-gp-paper, .opc-gp-single, .opc-gp-fit, .opc-gp-place-all, .opc-gp-split, .opc-gp-restart, .opc-gp-look, .opc-toc-lock" }],
	sheets: [
		{ id: "text", icon: "type-outline", label: "barButtons.family.text", members: ".opc-smd-preset-button, .opc-smd-colors-button, .opc-smd-indent-button, .opc-smd-scale-button, .opc-smd-font-button, .opc-smd-justify-button" },
		{ id: "pages", icon: "columns-2", label: "barButtons.family.pages", members: ".opc-smd-page-button, .opc-smd-width-button, .opc-smd-margins-button, .opc-smd-desk-button, .opc-smd-breaks-button" },
		{ id: "find", icon: "list-tree", label: "barButtons.family.find", members: ".opc-smd-index-button, .opc-smd-toc-button, .opc-smd-note-button, .opc-smd-conv-note-button, .opc-smd-zoom-button" },
	],
	space: [
		{ id: "shape", icon: "trees", label: "barButtons.family.shape", members: '[class*="opc-3d-variant-"]' },
		{ id: "moving", icon: "compass", label: "barButtons.family.moving", members: ".opc-3d-nav-toggle, .opc-3d-slide, .opc-3d-spin" },
	],
	flashcards: [{ id: "deck", icon: "layers", label: "barButtons.family.deck", members: ".opc-fc-grouping, .opc-fc-order, .opc-fc-layout, .opc-fc-colors, .opc-fc-map" }],
};

/** For each family with more than one of the buttons there: which ones (by their place). A button is in one family only. */
export function familiesOf<T>(id: string, buttons: readonly T[], is: (b: T, selector: string) => boolean): { family: Family; at: number[] }[] {
	const taken = new Set<number>();
	return (FAMILIES[id] ?? []).flatMap((family) => {
		const at = buttons.flatMap((b, i) => (!taken.has(i) && is(b, family.members) ? [i] : []));
		if (at.length < 2) return [];
		at.forEach((i) => taken.add(i));
		return [{ family, at }];
	});
}
