/**
 * Named groups (Lyndilsaid Extension): a group of the table of contents can have a name, and the
 * name is a level of the hierarchy. The name is a real card of the map; the group's cells are its
 * children (see presentation/named-groups.ts). So in Markdown the name is a line of the outline
 * with the cells below it, in the column view a card, on the board a card with its branch.
 *
 * This module holds the standard name of new groups and the per-note command that names the
 * groups made before (decision A: old groups stay as they are until it is run; a backup first).
 */
import { Notice, Setting } from "obsidian";
import { defineModule } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { backupsHost } from "../backups/api";
import { pagesHost } from "../pages/api";
import { createNameCard, namedGroupsHost, syncHierarchy } from "../presentation/named-groups";
import { cardsOf, isGroup, setGroupName, subGroupsOf, type TocArrangement } from "../presentation/toc-layout";
import { canvasDirection, mutate } from "../shared";

interface NamedGroupsSettings {
	/** The name new named groups get (a word, a symbol: ■ ● ➜ 📖). */
	defaultName: string;
}

const DEFAULTS: NamedGroupsSettings = { defaultName: "■" };

/** Every group and sub-group of `arr` without a name: its id and its cells. */
function unnamed(arr: TocArrangement): { id: string; cells: string[] }[] {
	const out: { id: string; cells: string[] }[] = [];
	for (const block of arr.rows.flat()) {
		if (isGroup(block) && !block.card) out.push({ id: block.id, cells: cardsOf(block.tree) });
		for (const split of subGroupsOf(block.tree)) if (split.group && !split.group.card) out.push({ id: split.group.id, cells: cardsOf(split) });
	}
	return out;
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
			const layouts = ctx.data.root(canvas).get().tocLayouts ?? {};
			const todo = Object.entries(layouts).filter(([, arr]) => unnamed(arr).length);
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
			const rtl = canvasDirection(canvas) === "rtl";
			const ok = mutate(ctx, canvas, () => {
				const all = { ...(ctx.data.root(canvas).get().tocLayouts ?? {}) };
				for (const [key, before] of todo) {
					let arr = before;
					for (const group of unnamed(before)) {
						const cells = group.cells.map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
						if (!cells.length) continue;
						const card = createNameCard(canvas, cells, rtl);
						arr = setGroupName(arr, group.id, card.id);
						count++;
					}
					all[key] = arr;
					// The level: a card's grid (its id), or the top of a page ("page:<id>").
					const parent = key.startsWith("page:") ? undefined : canvas.nodes.get(key);
					const page = key.startsWith("page:") ? key.slice(5) : parent && pagesHost.api ? pagesHost.api.pageOf(parent) : "";
					syncHierarchy(ctx, canvas, arr, key.startsWith("page:") ? "" : key, page, before);
				}
				ctx.data.root(canvas).set({ tocLayouts: all });
			});
			if (ok) new Notice(t("namedGroups.converted", { count }));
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
