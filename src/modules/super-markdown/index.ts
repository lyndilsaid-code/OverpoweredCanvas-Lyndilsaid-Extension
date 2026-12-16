/**
 * Enhanced Markdown (Lyndilsaid Extension, 16 Dec; plan "Markdown potenziato", phase 1): a second
 * way to show a note. The file stays plain Markdown, 1:1 with what Obsidian shows; this view puts
 * it on sheets of paper with the Infinite paper's zoom and pen, and edits it block by block. An
 * icon in a note's header switches between the normal and the enhanced view; the choice is kept
 * per note.
 */
import { MarkdownView, Setting, TFile, type WorkspaceLeaf } from "obsidian";
import { defineModule } from "../../core/module";
import { PAPER_FORMATS } from "../paper/layout";
import { inkPath } from "./ink";
import { ensureFolder, inkFolderOf, SMD_VIEW, SuperMdView, type SmdCtx, type SuperMdSettings } from "./view";
import type { PageFormat, SmdTool } from "./surface";

const BUTTON_CLASS = "opc-smd-switch";
const TOOLS: SmdTool[] = ["text", "pen", "highlighter", "eraser"];
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_ZOOMS = [10, 25, 50, 100, 200, 400];

const DEFAULTS: SuperMdSettings = {
	format: "A4",
	margin: 19,
	gap: 40,
	textSize: 16,
	maxZoom: 100,
	tapEdit: true,
	tool: "text",
	penColor: "#1e1e1e",
	penSize: 2,
	hlColor: "#ffd43b",
	hlSize: 16,
	openAll: false,
	notes: [],
	inkFolder: "",
};

const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

export const superMarkdownModule = defineModule<SuperMdSettings>({
	id: "super-markdown",
	name: "superMd.name",
	description: "superMd.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings: (raw, d) => {
		const s = (raw ?? {}) as Partial<SuperMdSettings>;
		return {
			format: typeof s.format === "string" && s.format in PAPER_FORMATS ? s.format : d.format,
			margin: num(s.margin, 5, 40, d.margin),
			gap: num(s.gap, 0, 160, d.gap),
			textSize: num(s.textSize, 10, 40, d.textSize),
			maxZoom: num(s.maxZoom, 4, 400, d.maxZoom),
			tapEdit: typeof s.tapEdit === "boolean" ? s.tapEdit : d.tapEdit,
			tool: TOOLS.includes(s.tool as SmdTool) ? (s.tool as SmdTool) : d.tool,
			penColor: typeof s.penColor === "string" && COLOR.test(s.penColor) ? s.penColor : d.penColor,
			penSize: num(s.penSize, 0.5, 40, d.penSize),
			hlColor: typeof s.hlColor === "string" && COLOR.test(s.hlColor) ? s.hlColor : d.hlColor,
			hlSize: num(s.hlSize, 2, 60, d.hlSize),
			openAll: typeof s.openAll === "boolean" ? s.openAll : d.openAll,
			notes: Array.isArray(s.notes) ? [...new Set(s.notes.filter((p): p is string => typeof p === "string"))].slice(0, 2000) : [],
			inkFolder: typeof s.inkFolder === "string" ? s.inkFolder.trim().replace(/^\/+|\/+$/g, "") : "",
		};
	},

	enable(ctx: SmdCtx) {
		const app = ctx.app;
		/** Leaves switched to the normal view by hand, and for which note: they stay normal (with "every note" on). */
		const keepNormal = new WeakMap<WorkspaceLeaf, string>();

		const remember = (path: string, on: boolean) => {
			const has = ctx.settings.notes.includes(path);
			if (on === has) return;
			void ctx.updateSettings({ notes: on ? [...ctx.settings.notes, path] : ctx.settings.notes.filter((p) => p !== path) });
		};
		const toEnhanced = (leaf: WorkspaceLeaf, file: TFile) => {
			keepNormal.delete(leaf);
			remember(file.path, true);
			void leaf.setViewState({ type: SMD_VIEW, state: { file: file.path }, active: true });
		};
		const toNormal = (view: SuperMdView) => {
			const file = view.file;
			if (!file) return;
			keepNormal.set(view.leaf, file.path);
			remember(file.path, false);
			void view.leaf.setViewState({ type: "markdown", state: { file: file.path, mode: "preview" }, active: true });
		};
		ctx.registerView(SMD_VIEW, (leaf) => new SuperMdView(leaf, ctx, toNormal));
		const views = () => app.workspace.getLeavesOfType(SMD_VIEW).map((l) => l.view).filter((v): v is SuperMdView => v instanceof SuperMdView);

		ctx.addCommand({
			id: "toggle",
			name: ctx.t("superMd.toggle"),
			icon: "notebook-pen",
			checkCallback: (checking) => {
				const ours = app.workspace.getActiveViewOfType(SuperMdView);
				const md = app.workspace.getActiveViewOfType(MarkdownView);
				if (!ours && !md?.file) return false;
				if (!checking) {
					if (ours) toNormal(ours);
					else if (md?.file) toEnhanced(md.leaf, md.file);
				}
				return true;
			},
		});

		// The icon in each note's header.
		const buttons = new WeakSet<MarkdownView>();
		const refresh = () => {
			for (const leaf of app.workspace.getLeavesOfType("markdown")) {
				const view = leaf.view;
				if (!(view instanceof MarkdownView) || buttons.has(view)) continue;
				buttons.add(view);
				const el = view.addAction("notebook-pen", ctx.t("superMd.toEnhanced"), () => view.file && toEnhanced(view.leaf, view.file));
				el.addClass(BUTTON_CLASS);
				ctx.register(() => el.remove());
			}
		};
		app.workspace.onLayoutReady(refresh);
		ctx.registerEvent(app.workspace.on("layout-change", refresh));

		// Notes kept in the enhanced view (or every note) open in it.
		ctx.registerEvent(
			app.workspace.on("file-open", (file) => {
				if (!file || file.extension !== "md") return;
				const leaf = app.workspace.getActiveViewOfType(MarkdownView)?.leaf;
				if (!leaf || (leaf.view as MarkdownView).file !== file) return;
				if (keepNormal.get(leaf) === file.path) return;
				keepNormal.delete(leaf);
				if (!ctx.settings.openAll && !ctx.settings.notes.includes(file.path)) return;
				void leaf.setViewState({ type: SMD_VIEW, state: { file: file.path }, active: true });
			}),
		);

		// A renamed note keeps its place in the list and its ink.
		ctx.registerEvent(
			app.vault.on("rename", (file, old) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				if (ctx.settings.notes.includes(old)) void ctx.updateSettings({ notes: ctx.settings.notes.map((p) => (p === old ? file.path : p)) });
				const folder = inkFolderOf(ctx);
				const ink = app.vault.getAbstractFileByPath(inkPath(folder, old));
				if (ink instanceof TFile) {
					const to = inkPath(folder, file.path);
					void ensureFolder(app.vault, to.slice(0, to.lastIndexOf("/"))).then(() => app.fileManager.renameFile(ink, to));
				}
			}),
		);

		ctx.onSettingsChange((next, prev) => {
			if (next.format !== prev.format || next.margin !== prev.margin || next.gap !== prev.gap || next.textSize !== prev.textSize || next.maxZoom !== prev.maxZoom) for (const v of views()) v.refresh();
		});
	},

	renderSettings(el: HTMLElement, ctx: SmdCtx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("superMd.openAll.name"))
			.setDesc(t("superMd.openAll.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.openAll).onChange((v) => void ctx.updateSettings({ openAll: v })));
		new Setting(el)
			.setName(t("superMd.format.name"))
			.setDesc(t("superMd.format.desc"))
			.addDropdown((d) => {
				for (const f of Object.keys(PAPER_FORMATS)) d.addOption(f, f);
				d.setValue(ctx.settings.format).onChange((v) => void ctx.updateSettings({ format: v as PageFormat }));
			});
		new Setting(el)
			.setName(t("superMd.margin.name"))
			.setDesc(t("superMd.margin.desc"))
			.addSlider((s) => s.setLimits(5, 40, 1).setValue(ctx.settings.margin).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ margin: v })));
		new Setting(el)
			.setName(t("superMd.gap.name"))
			.setDesc(t("superMd.gap.desc"))
			.addSlider((s) => s.setLimits(0, 160, 4).setValue(ctx.settings.gap).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ gap: v })));
		new Setting(el)
			.setName(t("superMd.textSize.name"))
			.setDesc(t("superMd.textSize.desc"))
			.addSlider((s) => s.setLimits(10, 40, 1).setValue(ctx.settings.textSize).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ textSize: v })));
		new Setting(el)
			.setName(t("superMd.maxZoom.name"))
			.setDesc(t("superMd.maxZoom.desc"))
			.addDropdown((d) => {
				for (const z of MAX_ZOOMS) d.addOption(String(z), `${z}×`);
				d.setValue(String(MAX_ZOOMS.includes(ctx.settings.maxZoom) ? ctx.settings.maxZoom : 100)).onChange((v) => void ctx.updateSettings({ maxZoom: Number(v) }));
			});
		new Setting(el)
			.setName(t("superMd.tapEdit.name"))
			.setDesc(t("superMd.tapEdit.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.tapEdit).onChange((v) => void ctx.updateSettings({ tapEdit: v })));
		new Setting(el)
			.setName(t("superMd.inkFolder.name"))
			.setDesc(t("superMd.inkFolder.desc", { folder: inkFolderOf(ctx) }))
			.addText((tx) =>
				tx
					.setPlaceholder(inkFolderOf(ctx, false))
					.setValue(ctx.settings.inkFolder)
					.onChange((v) => void ctx.updateSettings({ inkFolder: v.trim().replace(/^\/+|\/+$/g, "") })),
			);
	},
});
