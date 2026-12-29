/**
 * Named groups (Lyndilsaid Extension): a group of the table of contents can have a name, and the
 * name is a level of the hierarchy. On the board the group is a canvas group, its label the name,
 * holding the group's cells (see presentation/named-groups.ts). So in Markdown the name is a line
 * of the outline with the cells below it, in the column view a card, on the board a group.
 *
 * This module holds the standard name of new groups and the per-note command that names the
 * groups made before (decision A: old groups stay as they are until it is run; a backup first).
 */
import { Notice, Setting } from "obsidian";
import { defineModule } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { backupsHost } from "../backups/api";
import { formatGroupLabels } from "./board-label";
import { directionBetween } from "../mindmap/tree";
import { nodeText } from "../canvas-markdown/structure";
import { createNameBox, nameBox, namedGroupsHost, relayoutAfter, syncBoard } from "../presentation/named-groups";
import { cardsOf, isGroup, namedGroups, parentsIn, setGroupName, subGroupsOf, type TocArrangement } from "../presentation/toc-layout";
import { mutate, nodeType, randomId } from "../shared";

interface NamedGroupsSettings {
	/** The name new named groups get (a word, a symbol: ■ ● ➜ 📖). */
	defaultName: string;
}

const DEFAULTS: NamedGroupsSettings = { defaultName: "■" };

/** Every group and sub-group of `arr` without a name (a box on the board): its id and its cells. */
function unnamed(arr: TocArrangement, isBox: (id: string) => boolean): { id: string; cells: string[] }[] {
	const out: { id: string; cells: string[] }[] = [];
	for (const block of arr.rows.flat()) {
		if (isGroup(block) && !block.plain && !(block.card && isBox(block.card))) out.push({ id: block.id, cells: cardsOf(block.tree) });
		for (const split of subGroupsOf(block.tree)) if (split.group && !split.group.plain && !(split.group.card && isBox(split.group.card))) out.push({ id: split.group.id, cells: cardsOf(split) });
	}
	return out;
}

/**
 * Version 0.27.0 named a group with a text card that the group's cells hung from. Puts the cells
 * back under the level's parent (or the outer name), and removes those cards when they still
 * carry the standard name (a card with a real name stays, as a cell). Innermost first.
 */
function repairNameCards(canvas: CanvasLike, arr: TocArrangement, levelParent: string): TocArrangement {
	const parents = parentsIn(arr, levelParent);
	const cards = [...namedGroups(arr)].filter(([id]) => {
		const n = canvas.nodes.get(id);
		return n && nodeType(n) === "text";
	});
	const depth = (id: string) => {
		let d = 0;
		for (let p = parents.get(id); p && d < 64; p = parents.get(p)) d++;
		return d;
	};
	let out = arr;
	for (const [id, group] of cards.sort((a, b) => depth(b[0]) - depth(a[0]))) {
		const card = canvas.nodes.get(id)!;
		const up = canvas.nodes.get(parents.get(id) ?? "") ?? null;
		for (const e of [...canvas.getEdgesForNode(card)]) {
			if (e.from.node !== card || e.to.node === card) continue;
			const child = e.to.node;
			canvas.removeEdge(e);
			if (up) moveUnderParent(canvas, child, up);
		}
		if (nodeText(card.getData()).trim() === namedGroupsHost.defaultName().trim() || nodeText(card.getData()).trim() === "■") canvas.removeNode(card);
		out = setGroupName(out, group, undefined);
	}
	return out;
}

function moveUnderParent(canvas: CanvasLike, child: CanvasNodeLike, parent: CanvasNodeLike): void {
	if ([...canvas.getEdgesForNode(child)].some((e) => e.from.node === parent && e.to.node === child)) return;
	const dir = directionBetween(parent, child);
	const side = { right: "right", left: "left", down: "bottom", up: "top" } as const;
	const opposite = { right: "left", left: "right", down: "top", up: "bottom" } as const;
	canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parent.id, fromSide: side[dir], toNode: child.id, toSide: opposite[dir] }] }, false);
}

export const namedGroupsModule = defineModule<NamedGroupsSettings>({
	id: "named-groups",
	name: "namedGroups.name",
	description: "namedGroups.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings: (raw, defaults) => {
		const r = (raw ?? {}) as Partial<NamedGroupsSettings>;
		const name = typeof r.defaultName === "string" ? r.defaultName.trim().slice(0, 200) : "";
		return { defaultName: name || defaults.defaultName };
	},

	enable(ctx) {
		const t = ctx.t;
		namedGroupsHost.defaultName = () => ctx.settings.defaultName;
		namedGroupsHost.enabled = true;
		ctx.register(() => {
			namedGroupsHost.enabled = false;
			namedGroupsHost.defaultName = () => DEFAULTS.defaultName;
		});

		/** Names every group of every table of contents of `canvas` that has none. One undo step. */
		const convert = async (canvas: CanvasLike) => {
			const file = canvas.view.file;
			if (!file || canvas.readonly) return;
			const isBox = (id: string) => !!nameBox(canvas, id);
			const layouts = ctx.data.root(canvas).get().tocLayouts ?? {};
			const todo = Object.entries(layouts).filter(([, arr]) => unnamed(arr, isBox).length);
			if (!todo.length) {
				new Notice(t("namedGroups.nothing"));
				return;
			}
			// The work must never get lost: a copy first, or nothing changes.
			if (backupsHost.api && !(await backupsHost.api.snapshot(file, "before-convert", canvas.view.getViewData()))) {
				new Notice(t("backups.copyFailed"));
				return;
			}
			let count = 0;
			const changed: string[] = [];
			const ok = mutate(ctx, canvas, () => {
				const all = { ...(ctx.data.root(canvas).get().tocLayouts ?? {}) };
				for (const [key, before] of todo) {
					// The level: a card's grid (its id), or the top of a page ("page:<id>").
					let arr = repairNameCards(canvas, before, key.startsWith("page:") ? "" : key);
					for (const group of unnamed(arr, isBox)) {
						const cells = group.cells.map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
						const box = createNameBox(canvas, cells);
						if (!box) continue;
						arr = setGroupName(arr, group.id, box.id);
						count++;
					}
					all[key] = arr;
					if (syncBoard(canvas, arr, before) && !key.startsWith("page:")) changed.push(key);
				}
				ctx.data.root(canvas).set({ tocLayouts: all });
			});
			if (!ok) return;
			for (const key of changed) relayoutAfter(ctx, canvas, key);
			new Notice(t("namedGroups.converted", { count }));
		};

		ctx.addCommand({
			id: "convert",
			name: t("namedGroups.convert"),
			icon: "heading",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) void convert(canvas).catch((e) => logError("[overpowered-canvas] named groups: convert", e));
				return true;
			},
		});
		// Without a keyboard: the canvas's menu (⋮ in the tab header).
		ctx.registerEvent(
			ctx.app.workspace.on("file-menu", (menu, file) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly || canvas.view.file !== file) return;
				menu.addItem((item) =>
					item
						.setTitle(t("namedGroups.convert"))
						.setIcon("heading")
						.onClick(() => void convert(canvas).catch((e) => logError("[overpowered-canvas] named groups: convert", e))),
				);
			}),
		);
		/**
		 * The board follows the grid: a card of a named group moved out of its box by hand goes back
		 * in, a card that is not the group's moved into the box goes out again. Runs when a drag ends,
		 * in the same undo step as the drag. To move a card to another group, use the grid.
		 */
		const keepInSync = (canvas: CanvasLike) => {
			if (canvas.readonly) return;
			const layouts = ctx.data.root(canvas).get().tocLayouts ?? {};
			let changed = false;
			for (const arr of Object.values(layouts)) if (namedGroups(arr).size && syncBoard(canvas, arr)) changed = true;
			if (!changed) return;
			canvas.requestSave();
			canvas.overrideHistory();
		};
		/** Per canvas: a press is going on, and something moved during it. */
		const presses = new WeakMap<CanvasLike, { pressed: boolean; moved: boolean }>();
		ctx.on("node-moved", (node) => {
			const p = presses.get(node.canvas);
			if (p?.pressed) p.moved = true;
		});
		ctx.onCanvas((canvas) => {
			const win = canvas.wrapperEl.win;
			const p = { pressed: false, moved: false };
			presses.set(canvas, p);
			const onDown = () => {
				p.pressed = true;
				p.moved = false;
			};
			const onUp = () => {
				if (!p.pressed) return;
				p.pressed = false;
				if (!p.moved) return;
				p.moved = false;
				// After the core has finished the drag.
				win.setTimeout(() => {
					try {
						keepInSync(canvas);
					} catch (e) {
						logError("[overpowered-canvas] named groups: keeping the board in sync", e);
					}
				}, 30);
			};
			canvas.wrapperEl.addEventListener("pointerdown", onDown, true);
			win.addEventListener("pointerup", onUp, true);
			win.addEventListener("pointercancel", onUp, true);
			return () => {
				presses.delete(canvas);
				canvas.wrapperEl.removeEventListener("pointerdown", onDown, true);
				win.removeEventListener("pointerup", onUp, true);
				win.removeEventListener("pointercancel", onUp, true);
			};
		});
		// Last: registering draws the groups already open (see CLAUDE.md).
		formatGroupLabels(ctx);
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("namedGroups.defaultName.name"))
			.setDesc(ctx.t("namedGroups.defaultName.desc"))
			.addText((text) =>
				text.setValue(ctx.settings.defaultName).onChange((v) => {
					if (v.trim()) void ctx.updateSettings({ defaultName: v.trim() });
				}),
			);
	},
});
