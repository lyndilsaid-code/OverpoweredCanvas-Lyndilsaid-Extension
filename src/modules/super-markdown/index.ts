/**
 * Enhanced Markdown (Lyndilsaid Extension, 16 Dec; plan "Markdown potenziato", phase 1): a second
 * way to show a note. The file stays plain Markdown, 1:1 with what Obsidian shows; this view puts
 * it on sheets of paper with the Infinite paper's zoom and pen, and edits it block by block. An
 * icon in a note's header switches between the normal and the enhanced view; the choice is kept
 * per note.
 */
import { PEEK_KINDS } from "./map-peek";
import { Component, MarkdownRenderer, MarkdownView, Notice, Setting, TFile, type WorkspaceLeaf } from "obsidian";
import { superMdHost } from "./api";
import { BOX_STYLES, MARKER_KINDS, MdSurface, OWN_PAGE } from "./surface";
import { defineModule } from "../../core/module";
import { PAPER_FORMATS } from "../paper/layout";
import { mirrorHost, packedHost } from "../canvas-markdown/packed-view";
import { logError } from "../../core/log";
import { looksPacked } from "./blocks";
import { inkPath, readInk } from "./ink";
import { dressMarks, placeMarks, type PlacedMark } from "./word-marks";
import { ensureFolder, inkFolderOf, SMD_VIEW, SuperMdView, type SmdCtx, type SuperMdSettings } from "./view";
import type { IndentMode, PageFormat, SmdTool } from "./surface";
import { LEVEL_COLORS, readColors } from "./hierarchy";
import { TEXT_PRESETS, readPreset } from "./presets";
import { FONT_FAMILY } from "../../data/schema";
import { CONV_KINDS, DEFAULT_STYLES, REST_MODES, readStyles, type BoxShape, type ConvKind, type ConvStyle, type LineStyle, type RestMode } from "./convert";

const BUTTON_CLASS = "opc-smd-switch";
const TOOLS: SmdTool[] = ["text", "select", "pen", "highlighter", "eraser", "marker"];
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_ZOOMS = [10, 25, 50, 100, 200, 400];
const INDENT_MODES: IndentMode[] = ["normal", "symbols", "off"];
/** Settings that change how the sheets are laid out: every open view lays out again. */
const LAYOUT_KEYS = ["format", "margin", "gap", "textSize", "maxZoom", "showIndex", "levelColors", "colorScope", "colorTarget", "colors", "indentMode", "offIndent", "offWidth", "scale", "landscape", "columns", "book", "bookLevel", "pageFlow", "colGap", "bookRow", "convStyles", "autoLinks", "autoLinkMin", "autoLinkCase", "autoLinkFirst", "portals", "portalSide", "portalAuto", "markWidth", "reanchor", "zoomMode", "widthMode", "continuous", "justify", "preset", "marginTop", "marginBottom", "splitText", "splitObjects", "fillGaps", "colArrows", "colAnim", "font", "formatW", "formatH", "headRules", "ruleWidth"] as const;

const DEFAULTS: SuperMdSettings = {
	format: "A4",
	margin: 19,
	gap: 40,
	textSize: 16,
	maxZoom: 100,
	tapEdit: true,
	liveEdit: true,
	deskColor: "",
	pageLink: "",
	pageBack: "",
	tapFirst: "select",
	tool: "text",
	penColor: "#1e1e1e",
	penSize: 2,
	hlColor: "#ffd43b",
	hlSize: 16,
	openAll: false,
	notes: [],
	inkFolder: "",
	showIndex: true,
	levelColors: false,
	colorScope: "items",
	colorTarget: "text",
	colors: [...LEVEL_COLORS],
	indentMode: "normal",
	offIndent: 3,
	offWidth: 80,
	scale: 1,
	landscape: false,
	columns: 1,
	book: false,
	bookLevel: 6,
	pageFlow: "down",
	colGap: 8,
	bookRow: 1,
	bookV2: true,
	portalsV2: true,
	convStyles: readStyles(null),
	convTap: "open",
	convTarget: "children",
	convDepth: 0,
	autoLinks: true,
	autoLinkMin: 3,
	autoLinkCase: false,
	autoLinkFirst: false,
	portals: false,
	portalSide: "right",
	portalAuto: false,
	smartPen: true,
	smartBox: true,
	smartUnderline: true,
	penSaved: [],
	hlSaved: [],
	font: "",
	fontsUsed: [],
	smartDivider: true,
	markWidth: 1.5,
	underlineStyle: "single",
	markKind: "underline",
	boxStyle: "round",
	markFill: "none",
	reanchor: true,
	zoomMode: "alone",
	widthMode: "fit",
	continuous: false,
	formatW: 210,
	formatH: 297,
	ruleWidth: 3,
	colArrows: true,
	colAnim: true,
	justify: false,
	preset: "none",
	marginTop: 19,
	marginBottom: 19,
	splitText: true,
	splitObjects: "split",
	fillGaps: true,
};

const savedColors = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === "string" && COLOR.test(c)).slice(-24) : []);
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
			format: typeof s.format === "string" && (s.format in PAPER_FORMATS || s.format === "custom") ? s.format : d.format,
			formatW: Math.round(num(s.formatW, OWN_PAGE.min, OWN_PAGE.max, d.formatW)),
			formatH: Math.round(num(s.formatH, OWN_PAGE.min, OWN_PAGE.max, d.formatH)),
			...(typeof s.headRules === "boolean" ? { headRules: s.headRules } : {}),
			ruleWidth: num(s.ruleWidth, 0.5, 20, d.ruleWidth),
			margin: num(s.margin, 2, 40, d.margin),
			gap: num(s.gap, 0, 160, d.gap),
			textSize: num(s.textSize, 10, 40, d.textSize),
			maxZoom: num(s.maxZoom, 4, 400, d.maxZoom),
			tapEdit: typeof s.tapEdit === "boolean" ? s.tapEdit : d.tapEdit,
			pageLink: typeof s.pageLink === "string" ? s.pageLink.slice(0, 40) : d.pageLink,
			pageBack: typeof s.pageBack === "string" ? s.pageBack.slice(0, 40) : d.pageBack,
			deskColor: typeof s.deskColor === "string" && /^#[0-9a-f]{6}$/i.test(s.deskColor) ? s.deskColor : d.deskColor,
			liveEdit: typeof s.liveEdit === "boolean" ? s.liveEdit : d.liveEdit,
			tapFirst: s.tapFirst === "edit" ? "edit" : "select",
			tool: TOOLS.includes(s.tool as SmdTool) ? (s.tool as SmdTool) : d.tool,
			penColor: typeof s.penColor === "string" && COLOR.test(s.penColor) ? s.penColor : d.penColor,
			penSize: num(s.penSize, 0.5, 40, d.penSize),
			hlColor: typeof s.hlColor === "string" && COLOR.test(s.hlColor) ? s.hlColor : d.hlColor,
			hlSize: num(s.hlSize, 2, 60, d.hlSize),
			openAll: typeof s.openAll === "boolean" ? s.openAll : d.openAll,
			notes: Array.isArray(s.notes) ? [...new Set(s.notes.filter((p): p is string => typeof p === "string"))].slice(0, 2000) : [],
			inkFolder: typeof s.inkFolder === "string" ? s.inkFolder.trim().replace(/^\/+|\/+$/g, "") : "",
			showIndex: typeof s.showIndex === "boolean" ? s.showIndex : d.showIndex,
			levelColors: typeof s.levelColors === "boolean" ? s.levelColors : d.levelColors,
			colorScope: s.colorScope === "all" ? "all" : "items",
			colorTarget: s.colorTarget === "marker" ? "marker" : "text",
			colors: readColors(s.colors, LEVEL_COLORS),
			indentMode: INDENT_MODES.includes(s.indentMode as IndentMode) ? (s.indentMode as IndentMode) : d.indentMode,
			offIndent: num(s.offIndent, 1, 10, d.offIndent),
			offWidth: num(s.offWidth, 30, 100, d.offWidth),
			scale: num(s.scale, 0.4, 3, d.scale),
			landscape: typeof s.landscape === "boolean" ? s.landscape : d.landscape,
			columns: Math.round(num(s.columns, 1, 3, d.columns)),
			book: typeof s.book === "boolean" ? s.book : d.book,
			// Book mode redone (23 Dec): every heading starts a section; the old default (H2) moves on once.
			bookLevel: s.bookV2 === true ? Math.round(num(s.bookLevel, 1, 6, d.bookLevel)) : 6,
			bookV2: true,
			bookRow: num(s.bookRow, 0.2, 1, d.bookRow),
			pageFlow: s.pageFlow === "across" || s.pageFlow === "three" ? s.pageFlow : "down",
			colGap: num(s.colGap, 2, 30, d.colGap),
			convStyles: readStyles(s.convStyles),
			convTap: s.convTap === "none" ? "none" : "open",
			convTarget: s.convTarget === "self" || s.convTarget === "sisters" ? s.convTarget : "children",
			convDepth: Math.round(num(s.convDepth, 0, 12, 0)),
			autoLinks: typeof s.autoLinks === "boolean" ? s.autoLinks : d.autoLinks,
			autoLinkMin: Math.round(num(s.autoLinkMin, 1, 20, d.autoLinkMin)),
			autoLinkCase: typeof s.autoLinkCase === "boolean" ? s.autoLinkCase : d.autoLinkCase,
			autoLinkFirst: typeof s.autoLinkFirst === "boolean" ? s.autoLinkFirst : d.autoLinkFirst,
			// Portals off by default (23 Dec): an older "on" (the old default) moves to off once.
			portals: s.portalsV2 === true && typeof s.portals === "boolean" ? s.portals : false,
			portalsV2: true,
			portalSide: s.portalSide === "left" ? "left" : "right",
			portalAuto: typeof s.portalAuto === "boolean" ? s.portalAuto : d.portalAuto,
			smartPen: typeof s.smartPen === "boolean" ? s.smartPen : d.smartPen,
			smartBox: typeof s.smartBox === "boolean" ? s.smartBox : d.smartBox,
			smartUnderline: typeof s.smartUnderline === "boolean" ? s.smartUnderline : d.smartUnderline,
			penSaved: savedColors(s.penSaved),
			hlSaved: savedColors(s.hlSaved),
			font: typeof s.font === "string" && FONT_FAMILY.test(s.font) ? s.font : "",
			fontsUsed: Array.isArray(s.fontsUsed) ? s.fontsUsed.filter((f): f is string => typeof f === "string" && FONT_FAMILY.test(f)).slice(0, 12) : [],
			smartDivider: typeof s.smartDivider === "boolean" ? s.smartDivider : d.smartDivider,
			markWidth: num(s.markWidth, 0.5, 8, d.markWidth),
			underlineStyle: s.underlineStyle === "double" || s.underlineStyle === "wavy" ? s.underlineStyle : "single",
			markKind: (MARKER_KINDS as readonly string[]).includes(s.markKind as string) ? (s.markKind as SuperMdSettings["markKind"]) : d.markKind,
			boxStyle: (BOX_STYLES as readonly string[]).includes(s.boxStyle as string) ? (s.boxStyle as SuperMdSettings["boxStyle"]) : d.boxStyle,
			markFill: s.markFill === "yellow" || s.markFill === "auto" ? s.markFill : "none",
			reanchor: typeof s.reanchor === "boolean" ? s.reanchor : d.reanchor,
			zoomMode: s.zoomMode === "hide" || s.zoomMode === "title" ? s.zoomMode : "alone",
			widthMode: s.widthMode === "text" || s.widthMode === "free" ? s.widthMode : "fit",
			continuous: typeof s.continuous === "boolean" ? s.continuous : d.continuous,
			colArrows: typeof s.colArrows === "boolean" ? s.colArrows : d.colArrows,
			...(typeof s.lineSize === "number" && s.lineSize >= 1 && s.lineSize <= 24 ? { lineSize: s.lineSize } : {}),
			...(typeof s.lineColor === "string" && COLOR.test(s.lineColor) ? { lineColor: s.lineColor } : {}),
			...(typeof s.peekKind === "string" && (PEEK_KINDS as readonly string[]).includes(s.peekKind) ? { peekKind: s.peekKind as SuperMdSettings["peekKind"] } : {}),
			colAnim: typeof s.colAnim === "boolean" ? s.colAnim : d.colAnim,
			justify: typeof s.justify === "boolean" ? s.justify : d.justify,
			preset: readPreset(s.preset),
			// Before these existed the one margin went all round: kept as it was.
			marginTop: num(s.marginTop, 0, 40, num(s.margin, 2, 40, d.marginTop)),
			marginBottom: num(s.marginBottom, 0, 40, num(s.margin, 2, 40, d.marginBottom)),
			splitText: typeof s.splitText === "boolean" ? s.splitText : d.splitText,
			splitObjects: s.splitObjects === "move" ? "move" : "split",
			fillGaps: typeof s.fillGaps === "boolean" ? s.fillGaps : d.fillGaps,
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
		// A text that is not a file (a mind map's branch): the same sheets, edits handed back.
		superMdHost.mount = async (parent, text, sourcePath, write) => {
			const surface = new MdSurface(parent, {
				t: ctx.t,
				settings: () => ctx.settings,
				saveTool: (patch) => void ctx.updateSettings(patch),
				render: (markdown, el, owner) => MarkdownRenderer.render(app, markdown, el, sourcePath, owner),
				component: () => new Component(),
				write,
				saveInk: () => undefined,
				saveAttachment: async (name, data) => {
					const path = await app.fileManager.getAvailablePathForAttachment(name, sourcePath);
					const file = await app.vault.createBinary(path, data);
					return app.metadataCache.fileToLinktext(file, sourcePath, true);
				},
				createDrawing: () => Promise.reject(new Error("no drawings here")),
				pictureDrawing: () => Promise.reject(new Error("no drawings here")),
				openDrawing: (link) => void app.workspace.openLinkText(link, sourcePath, "split"),
				openLink: (href, newTab) => void app.workspace.openLinkText(href, sourcePath, newTab),
				openPartCanvas: () => Promise.reject(new Error("no parts here")),
				copyText: (x) => void navigator.clipboard?.writeText(x).catch(() => {}),
				noteNames: () => [],
				isSelf: (path) => !path,
				notice: (m) => new Notice(m),
				isDark: () => activeDocument.body.hasClass("theme-dark"),
			});
			await surface.setText(text);
			return { el: surface.el, setText: (x) => surface.setText(x), destroy: () => surface.destroy() };
		};
		ctx.register(() => {
			superMdHost.mount = null;
		});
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
				// A note another plugin shows its own way (a MarkMind map, opened as text on purpose) stays as it is.
				if (app.metadataCache.getFileCache(file)?.frontmatter?.["mindmap-plugin"] !== undefined) return;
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

		// 26 Dec: the marks drawn on a note's words show wherever its text does: in reading view and on
		// the cards of its canvas (board, grid, columns, rooms, flash cards all render through here).
		const placed = new Map<string, { at: number; marks: Promise<PlacedMark[]> }>();
		const readMarks = async (path: string): Promise<PlacedMark[]> => {
			const file = path.endsWith(".canvas") ? await mirrorHost.noteOf?.(path) : app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile) || file.extension !== "md") return [];
			const ink = inkPath(inkFolderOf(ctx), file.path);
			if (!(await app.vault.adapter.exists(ink))) return [];
			const { marks } = readInk(JSON.parse(await app.vault.adapter.read(ink)));
			if (!marks?.length) return [];
			const text = await app.vault.cachedRead(file);
			return placeMarks(text, marks, (await packedHost.isPacked?.(file, text)) ?? looksPacked(text));
		};
		const marksOf = (path: string): Promise<PlacedMark[]> => {
			const known = placed.get(path);
			if (known && Date.now() - known.at < 5000) return known.marks;
			const marks = readMarks(path).catch((error) => {
				logError("[overpowered-canvas] could not read a note's marks", error);
				return [];
			});
			placed.set(path, { at: Date.now(), marks });
			return marks;
		};
		for (const ev of ["modify", "create"] as const) ctx.registerEvent(app.vault.on(ev as "modify", (f) => void (f.path.endsWith(".md.json") && placed.clear())));
		ctx.registerMarkdownPostProcessor(async (el, info) => {
			if (!info.sourcePath) return;
			const marks = await marksOf(info.sourcePath);
			if (marks.length) dressMarks(el, marks, activeDocument.body.hasClass("theme-dark"));
		});

		ctx.onSettingsChange((next, prev) => {
			if (LAYOUT_KEYS.some((k) => JSON.stringify(next[k]) !== JSON.stringify(prev[k]))) for (const v of views()) v.refresh();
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
				d.addOption("custom", t("superMd.format.custom"));
				d.setValue(ctx.settings.format).onChange((v) => void ctx.updateSettings({ format: v as PageFormat }));
			});
		new Setting(el)
			.setName(t("superMd.margin.name"))
			.setDesc(t("superMd.margin.desc"))
			.addSlider((s) => s.setLimits(2, 40, 1).setValue(ctx.settings.margin).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ margin: v })));
		new Setting(el)
			.setName(t("superMd.marginTop.name"))
			.addSlider((s) => s.setLimits(0, 40, 1).setValue(ctx.settings.marginTop).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ marginTop: v })));
		new Setting(el)
			.setName(t("superMd.marginBottom.name"))
			.addSlider((s) => s.setLimits(0, 40, 1).setValue(ctx.settings.marginBottom).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ marginBottom: v })));
		new Setting(el)
			.setName(t("superMd.widthMode.name"))
			.setDesc(t("superMd.widthMode.desc"))
			.addDropdown((d) => {
				for (const m of ["fit", "text", "free"] as const) d.addOption(m, t(`superMd.width.${m}`));
				d.setValue(ctx.settings.widthMode).onChange((v) => void ctx.updateSettings({ widthMode: v as SuperMdSettings["widthMode"] }));
			});
		new Setting(el)
			.setName(t("superMd.continuous.name"))
			.setDesc(t("superMd.continuous.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.continuous).onChange((v) => void ctx.updateSettings({ continuous: v })));
		new Setting(el)
			.setName(t("superMd.colArrows.name"))
			.setDesc(t("superMd.colArrows.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.colArrows).onChange((v) => void ctx.updateSettings({ colArrows: v })));
		new Setting(el)
			.setName(t("superMd.colAnim.name"))
			.setDesc(t("superMd.colAnim.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.colAnim).onChange((v) => void ctx.updateSettings({ colAnim: v })));
		new Setting(el)
			.setName(t("superMd.justify.name"))
			.addToggle((tg) => tg.setValue(ctx.settings.justify).onChange((v) => void ctx.updateSettings({ justify: v })));
		new Setting(el)
			.setName(t("superMd.preset.name"))
			.setDesc(t("superMd.preset.desc"))
			.addDropdown((dd) => {
				for (const p of TEXT_PRESETS) dd.addOption(p, t(`superMd.preset.${p}`));
				dd.setValue(ctx.settings.preset).onChange((v) => void ctx.updateSettings({ preset: readPreset(v) }));
			});
		new Setting(el)
			.setName(t("superMd.splitText.name"))
			.setDesc(t("superMd.splitText.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.splitText).onChange((v) => void ctx.updateSettings({ splitText: v })));
		new Setting(el)
			.setName(t("superMd.splitObjects.name"))
			.setDesc(t("superMd.splitObjects.desc"))
			.addDropdown((d) => {
				d.addOption("split", t("superMd.breaks.split"));
				d.addOption("move", t("superMd.breaks.move"));
				d.setValue(ctx.settings.splitObjects).onChange((v) => void ctx.updateSettings({ splitObjects: v === "move" ? "move" : "split" }));
			});
		new Setting(el)
			.setName(t("superMd.fillGaps.name"))
			.setDesc(t("superMd.fillGaps.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.fillGaps).onChange((v) => void ctx.updateSettings({ fillGaps: v })));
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
			.setName(t("superMd.liveEdit.name"))
			.setDesc(t("superMd.liveEdit.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.liveEdit !== false).onChange((v) => void ctx.updateSettings({ liveEdit: v })));
		new Setting(el)
			.setName(t("superMd.tapFirst.name"))
			.setDesc(t("superMd.tapFirst.desc"))
			.addDropdown((d) =>
				d
					.addOption("select", t("superMd.tapFirst.select"))
					.addOption("edit", t("superMd.tapFirst.edit"))
					.setValue(ctx.settings.tapFirst)
					.onChange((v) => void ctx.updateSettings({ tapFirst: v === "edit" ? "edit" : "select" })),
			);
		// Phase 2: how the hierarchy shows.
		new Setting(el).setName(t("superMd.levels.heading")).setHeading();
		new Setting(el)
			.setName(t("superMd.showIndex.name"))
			.setDesc(t("superMd.showIndex.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.showIndex).onChange((v) => void ctx.updateSettings({ showIndex: v })));
		new Setting(el)
			.setName(t("superMd.levelColors.name"))
			.setDesc(t("superMd.levelColors.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.levelColors).onChange((v) => void ctx.updateSettings({ levelColors: v })));
		new Setting(el)
			.setName(t("superMd.colorScope.name"))
			.setDesc(t("superMd.colorScope.desc"))
			.addDropdown((d) =>
				d
					.addOption("items", t("superMd.colorScope.items"))
					.addOption("all", t("superMd.colorScope.all"))
					.setValue(ctx.settings.colorScope)
					.onChange((v) => void ctx.updateSettings({ colorScope: v === "all" ? "all" : "items" })),
			)
			.addDropdown((d) =>
				d
					.addOption("text", t("superMd.colorTarget.text"))
					.addOption("marker", t("superMd.colorTarget.marker"))
					.setValue(ctx.settings.colorTarget)
					.onChange((v) => void ctx.updateSettings({ colorTarget: v === "marker" ? "marker" : "text" })),
			);
		const colorsRow = new Setting(el).setName(t("superMd.colors.name")).setDesc(t("superMd.colors.desc"));
		ctx.settings.colors.forEach((c, i) =>
			colorsRow.addColorPicker((p) =>
				p.setValue(c).onChange((v) => {
					const next = [...ctx.settings.colors];
					next[i] = v;
					void ctx.updateSettings({ colors: next });
				}),
			),
		);
		colorsRow.addExtraButton((b) =>
			b
				.setIcon("rotate-ccw")
				.setTooltip(t("superMd.colors.reset"))
				.onClick(() => {
					void ctx.updateSettings({ colors: [...LEVEL_COLORS] }).then(() => {
						el.empty();
						superMarkdownModule.renderSettings?.(el, ctx);
					});
				}),
		);
		new Setting(el)
			.setName(t("superMd.indentMode.name"))
			.setDesc(t("superMd.indentMode.desc"))
			.addDropdown((d) => {
				for (const m of INDENT_MODES) d.addOption(m, t(`superMd.indent.${m}` as never));
				d.setValue(ctx.settings.indentMode).onChange((v) => void ctx.updateSettings({ indentMode: v as IndentMode }));
			});
		new Setting(el)
			.setName(t("superMd.offIndent.name"))
			.setDesc(t("superMd.offIndent.desc"))
			.addSlider((s) => s.setLimits(1, 10, 0.5).setValue(ctx.settings.offIndent).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ offIndent: v })))
			.addSlider((s) => s.setLimits(30, 100, 5).setValue(ctx.settings.offWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ offWidth: v })));
		new Setting(el)
			.setName(t("superMd.zoom.name"))
			.setDesc(t("superMd.zoom.desc"))
			.addDropdown((d) => {
				d.addOption("alone", t("superMd.zoom.alone"));
				d.addOption("hide", t("superMd.zoom.hide"));
				d.addOption("title", t("superMd.zoom.title"));
				d.setValue(ctx.settings.zoomMode).onChange((v) => void ctx.updateSettings({ zoomMode: v === "hide" || v === "title" ? v : "alone" }));
			});
		new Setting(el)
			.setName(t("superMd.scale.name"))
			.setDesc(t("superMd.scale.desc"))
			.addSlider((s) => s.setLimits(0.4, 3, 0.05).setValue(ctx.settings.scale).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ scale: v })));
		// Phase 3: pages, columns, book mode (for notes without their own: the bar's page button sets a note's own).
		new Setting(el).setName(t("superMd.pages.heading")).setDesc(t("superMd.pages.desc")).setHeading();
		new Setting(el)
			.setName(t("superMd.page.landscape"))
			.addToggle((tg) => tg.setValue(ctx.settings.landscape).onChange((v) => void ctx.updateSettings({ landscape: v })));
		new Setting(el)
			.setName(t("superMd.page.columns"))
			.addDropdown((d) => {
				for (const n of [1, 2, 3]) d.addOption(String(n), String(n));
				d.setValue(String(ctx.settings.columns)).onChange((v) => void ctx.updateSettings({ columns: Number(v) }));
			});
		new Setting(el)
			.setName(t("superMd.colGap.name"))
			.addSlider((s) => s.setLimits(2, 30, 1).setValue(ctx.settings.colGap).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ colGap: v })));
		new Setting(el)
			.setName(t("superMd.page.flow"))
			.addDropdown((d) =>
				d
					.addOption("down", t("superMd.page.down"))
					.addOption("across", t("superMd.page.across"))
					.addOption("three", t("superMd.page.three"))
					.setValue(ctx.settings.pageFlow)
					.onChange((v) => void ctx.updateSettings({ pageFlow: v === "across" || v === "three" ? v : "down" })),
			);
		new Setting(el)
			.setName(t("superMd.page.book"))
			.setDesc(t("superMd.book.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.book).onChange((v) => void ctx.updateSettings({ book: v })))
			.addDropdown((d) => {
				for (const n of [1, 2, 3, 4, 5, 6]) d.addOption(String(n), t("superMd.book.level", { n: String(n) }));
				d.setValue(String(ctx.settings.bookLevel)).onChange((v) => void ctx.updateSettings({ bookLevel: Number(v) }));
			});
		new Setting(el)
			.setName(t("superMd.bookRow.name"))
			.setDesc(t("superMd.bookRow.desc"))
			.addDropdown((d) => {
				for (const v of [1, 0.75, 0.5, 0.33]) d.addOption(String(v), t(`superMd.page.row.${String(v).replace(".", "")}` as never));
				d.setValue(String([1, 0.75, 0.5, 0.33].find((v) => Math.abs(v - ctx.settings.bookRow) < 0.01) ?? 1)).onChange((v) => void ctx.updateSettings({ bookRow: Number(v) }));
			});
		// Phase 5: converted parts (the look of each kind; a part's own look is in its menu).
		new Setting(el).setName(t("superMd.conv.heading")).setDesc(t("superMd.conv.desc")).setHeading();
		new Setting(el)
			.setName(t("superMd.convTap.name"))
			.setDesc(t("superMd.convTap.desc"))
			.addDropdown((d) =>
				d
					.addOption("open", t("superMd.convTap.open"))
					.addOption("none", t("superMd.convTap.none"))
					.setValue(ctx.settings.convTap)
					.onChange((v) => void ctx.updateSettings({ convTap: v === "none" ? "none" : "open" })),
			);
		const styleBox = el.createDiv({ cls: "opc-smd-style-settings" });
		let kind: ConvKind = "map";
		const drawStyle = () => {
			styleBox.empty();
			const st = ctx.settings.convStyles[kind];
			const put = (patch: Partial<ConvStyle>) => void ctx.updateSettings({ convStyles: { ...ctx.settings.convStyles, [kind]: { ...st, ...patch } } });
			new Setting(styleBox)
				.setName(t("superMd.convStyle.kind"))
				.setDesc(t("superMd.convStyle.kindDesc"))
				.addDropdown((d) => {
					for (const k of CONV_KINDS) d.addOption(k, t(`superMd.conv.kind.${k}` as never));
					d.setValue(kind).onChange((v) => {
						kind = v as ConvKind;
						drawStyle();
					});
				})
				.addExtraButton((b) =>
					b
						.setIcon("rotate-ccw")
						.setTooltip(t("superMd.conv.opt.reset"))
						.onClick(() => {
							void ctx.updateSettings({ convStyles: { ...ctx.settings.convStyles, [kind]: { ...DEFAULT_STYLES[kind] } } }).then(drawStyle);
						}),
				);
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.boxWidth"))
				.addSlider((x) => x.setLimits(4, 60, 1).setValue(st.boxWidth).setDynamicTooltip().onChange((v) => put({ boxWidth: v })));
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.gapX"))
				.addSlider((x) => x.setLimits(0, 20, 0.25).setValue(st.gapX).setDynamicTooltip().onChange((v) => put({ gapX: v })));
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.gapY"))
				.addSlider((x) => x.setLimits(0, 20, 0.25).setValue(st.gapY).setDynamicTooltip().onChange((v) => put({ gapY: v })));
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.size"))
				.addSlider((x) => x.setLimits(40, 200, 5).setValue(st.size).setDynamicTooltip().onChange((v) => put({ size: v })));
			new Setting(styleBox).setName(t("superMd.conv.opt.shape")).addDropdown((d) => {
				for (const sh of ["rounded", "rect", "pill", "plain"] as BoxShape[]) d.addOption(sh, t(`superMd.conv.shape.${sh}` as never));
				d.setValue(st.shape).onChange((v) => put({ shape: v as BoxShape }));
			});
			new Setting(styleBox).setName(t("superMd.conv.opt.line")).addDropdown((d) => {
				for (const ln of ["curve", "elbow", "straight"] as LineStyle[]) d.addOption(ln, t(`superMd.conv.line.${ln}` as never));
				d.setValue(st.line).onChange((v) => put({ line: v as LineStyle }));
			});
			new Setting(styleBox).setName(t("superMd.conv.opt.colors")).addToggle((tg) => tg.setValue(st.colors).onChange((v) => put({ colors: v })));
			new Setting(styleBox).setName(t("superMd.conv.width")).addDropdown((d) =>
				d
					.addOption("fit", t("superMd.conv.fit"))
					.addOption("overflow", t("superMd.conv.overflow"))
					.setValue(st.fit)
					.onChange((v) => put({ fit: v === "overflow" ? "overflow" : "fit" })),
			);
			// Session 6: depth, what is deeper, the sign, the column table's wrap.
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.depth"))
				.setDesc(t("superMd.conv.depth.all") + ": 0")
				.addSlider((x) => x.setLimits(0, 12, 1).setValue(st.depth).setDynamicTooltip().onChange((v) => put({ depth: v })));
			new Setting(styleBox).setName(t("superMd.conv.opt.rest")).addDropdown((d) => {
				for (const m of REST_MODES) d.addOption(m, t(`superMd.conv.rest.${m}`));
				d.setValue(st.rest).onChange((v) => put({ rest: (REST_MODES as readonly string[]).includes(v) ? (v as RestMode) : "outline" }));
			});
			new Setting(styleBox).setName(t("superMd.conv.opt.heads")).addDropdown((d) => {
				for (const m of ["next", "top"] as const) d.addOption(m, t(`superMd.conv.heads.${m}`));
				d.setValue(st.heads).onChange((v) => put({ heads: v === "top" ? "top" : "next" }));
			});
			new Setting(styleBox).setName(t("superMd.conv.opt.linkMark")).addText((x) => x.setValue(st.linkMark).onChange((v) => put({ linkMark: v.slice(0, 12) || "↘" })));
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.perColumn"))
				.addSlider((x) => x.setLimits(1, 20, 1).setValue(st.perColumn).setDynamicTooltip().onChange((v) => put({ perColumn: v })));
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.perRow"))
				.addSlider((x) => x.setLimits(1, 10, 1).setValue(st.perRow).setDynamicTooltip().onChange((v) => put({ perRow: v })));
			// 30 Dec: the indented table.
			if (kind === "itable") {
				new Setting(styleBox).setName(t("infiniteMap.table.kids")).addDropdown((d) => {
					for (const v of ["rows", "grid", "both"] as const) d.addOption(v, t(`infiniteMap.table.kids.${v}`));
					d.setValue(st.kids).onChange((v) => put({ kids: v as typeof st.kids }));
				});
				new Setting(styleBox).setName(t("infiniteMap.table.flow")).addDropdown((d) => {
					for (const v of ["right", "down"] as const) d.addOption(v, t(`infiniteMap.table.flow.${v}`));
					d.setValue(st.flow).onChange((v) => put({ flow: v as typeof st.flow }));
				});
			}
			// 23 Dec: zoom on a box, smaller deeper levels, where it starts, borders, how colors paint.
			new Setting(styleBox).setName(t("superMd.conv.opt.zoomCell")).addToggle((tg) => tg.setValue(st.zoomCell).onChange((v) => put({ zoomCell: v })));
			new Setting(styleBox).setName(t("superMd.conv.opt.shrink")).addToggle((tg) => tg.setValue(st.shrink).onChange((v) => put({ shrink: v })));
			new Setting(styleBox).setName(t("superMd.conv.opt.start")).addDropdown((d) =>
				d
					.addOption("indent", t("superMd.conv.start.indent"))
					.addOption("margin", t("superMd.conv.start.margin"))
					.setValue(st.start)
					.onChange((v) => put({ start: v === "margin" ? "margin" : "indent" })),
			);
			new Setting(styleBox)
				.setName(t("superMd.conv.opt.border"))
				.addSlider((x) => x.setLimits(0, 8, 0.5).setValue(st.border).setDynamicTooltip().onChange((v) => put({ border: v })));
			new Setting(styleBox).setName(t("superMd.conv.opt.paint")).addDropdown((d) =>
				d
					.addOption("fill", t("superMd.conv.paint.fill"))
					.addOption("text", t("superMd.conv.paint.text"))
					.setValue(st.paint)
					.onChange((v) => put({ paint: v === "text" ? "text" : "fill" })),
			);
			new Setting(styleBox).setName(t("superMd.conv.opt.by")).addDropdown((d) =>
				d
					.addOption("family", t("superMd.conv.by.family"))
					.addOption("column", t("superMd.conv.by.column"))
					.setValue(st.by)
					.onChange((v) => put({ by: v === "column" ? "column" : "family" })),
			);
		};
		drawStyle();
		// Phase 6: automatic links and portals.
		new Setting(el).setName(t("superMd.links.heading")).setDesc(t("superMd.links.desc")).setHeading();
		new Setting(el)
			.setName(t("superMd.autoLinks.name"))
			.setDesc(t("superMd.autoLinks.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.autoLinks).onChange((v) => void ctx.updateSettings({ autoLinks: v })));
		new Setting(el)
			.setName(t("superMd.autoLinkMin.name"))
			.setDesc(t("superMd.autoLinkMin.desc"))
			.addSlider((x) => x.setLimits(1, 20, 1).setValue(ctx.settings.autoLinkMin).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ autoLinkMin: v })));
		new Setting(el)
			.setName(t("superMd.autoLinkCase.name"))
			.addToggle((tg) => tg.setValue(ctx.settings.autoLinkCase).onChange((v) => void ctx.updateSettings({ autoLinkCase: v })));
		new Setting(el)
			.setName(t("superMd.autoLinkFirst.name"))
			.setDesc(t("superMd.autoLinkFirst.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.autoLinkFirst).onChange((v) => void ctx.updateSettings({ autoLinkFirst: v })));
		new Setting(el)
			.setName(t("superMd.portals.name"))
			.setDesc(t("superMd.portals.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.portals).onChange((v) => void ctx.updateSettings({ portals: v })))
			.addDropdown((d) =>
				d
					.addOption("right", t("superMd.portalSide.right"))
					.addOption("left", t("superMd.portalSide.left"))
					.setValue(ctx.settings.portalSide)
					.onChange((v) => void ctx.updateSettings({ portalSide: v === "left" ? "left" : "right" })),
			);
		new Setting(el)
			.setName(t("superMd.portalAuto.name"))
			.setDesc(t("superMd.portalAuto.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.portalAuto).onChange((v) => void ctx.updateSettings({ portalAuto: v })));
		// Phase 7: the pen on the text.
		new Setting(el).setName(t("superMd.smart.heading")).setDesc(t("superMd.smart.desc")).setHeading();
		new Setting(el)
			.setName(t("superMd.smartPen.name"))
			.setDesc(t("superMd.smartPen.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.smartPen).onChange((v) => void ctx.updateSettings({ smartPen: v })));
		for (const [key, name] of [
			["smartBox", "superMd.smartBox.name"],
			["smartUnderline", "superMd.smartUnderline.name"],
			["smartDivider", "superMd.smartDivider.name"],
		] as const)
			new Setting(el).setName(t(name)).addToggle((tg) => tg.setValue(ctx.settings[key]).onChange((v) => void ctx.updateSettings({ [key]: v })));
		new Setting(el)
			.setName(t("superMd.markWidth.name"))
			.setDesc(t("superMd.markWidth.desc"))
			.addSlider((x) => x.setLimits(0.5, 8, 0.25).setValue(ctx.settings.markWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ markWidth: v })));
		new Setting(el).setName(t("superMd.underlineStyle.name")).addDropdown((d) =>
			d
				.addOption("single", t("superMd.underlineStyle.single"))
				.addOption("double", t("superMd.underlineStyle.double"))
				.addOption("wavy", t("superMd.underlineStyle.wavy"))
				.setValue(ctx.settings.underlineStyle)
				.onChange((v) => void ctx.updateSettings({ underlineStyle: v === "double" || v === "wavy" ? v : "single" })),
		);
		// Session 9: boxes' border and the background of boxes, half boxes and circles.
		new Setting(el).setName(t("superMd.boxStyle.name")).addDropdown((d) => {
			for (const b of BOX_STYLES) d.addOption(b, t(`superMd.boxStyle.${b}`));
			d.setValue(ctx.settings.boxStyle).onChange((v) => void ctx.updateSettings({ boxStyle: (BOX_STYLES as readonly string[]).includes(v) ? (v as SuperMdSettings["boxStyle"]) : "round" }));
		});
		new Setting(el)
			.setName(t("superMd.markFill.name"))
			.setDesc(t("superMd.markFill.desc"))
			.addDropdown((d) => {
				for (const f of ["none", "yellow", "auto"] as const) d.addOption(f, t(`superMd.markFill.${f}`));
				d.setValue(ctx.settings.markFill).onChange((v) => void ctx.updateSettings({ markFill: v === "yellow" || v === "auto" ? v : "none" }));
			});
		new Setting(el)
			.setName(t("superMd.reanchor.name"))
			.setDesc(t("superMd.reanchor.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.reanchor).onChange((v) => void ctx.updateSettings({ reanchor: v })));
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
