/**
 * Infinite paper (Lyndilsaid Extension, Part 3): a view of the canvas made for drawing, with a zoom
 * far deeper than the board's. Phase 1: the camera, the renderer and the pen. Off by default while
 * it is being built; see view.ts.
 */
import { DEFAULT_PRESETS, upgradePresets, type SchemaPreset } from "../schema/auto";
import { lassoHost } from "../lasso/api";
import { autoResizeHost } from "../auto-resize/api";
import { autoLayoutHost } from "../auto-layout/api";
import { addIcon, Setting, setIcon, setTooltip, type EventRef, type Menu } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { infinitePaperHost } from "./api";
import { readBarSettings, type BarPlace } from "./bars";
import { InfinitePaper, readState, type PaperState } from "./view";

interface Settings {
	/** How much one tap on the zoom buttons zooms (in and back out by the same amount). */
	zoomStep: number;
	/** A stroke that leaves its sheet asks "continue on a new page?". */
	edgeAsk: boolean;
	/** Every canvas opens straight in the Infinite paper (else only those pinned to it). */
	openAll: boolean;
	/** Page link icons: their size on screen (px). */
	linkSize: number;
	/** Page link signs show the page's name (off: the icon alone). */
	linkNames: boolean;
	/** The bars' buttons: which bar each is on (bottom, side, hidden), and their order. */
	barPlace: Record<string, BarPlace>;
	barOrder: string[];
	/** Cards dragged in a group: the group grows with them (fluid) or keeps its borders (rigid: place them with the bars, out of the group when let go outside it). */
	groupRigid: boolean;
	/** A child of a card in a group: a copy of its mother (outside the hierarchy) is made where it goes, the child right beside it. */
	motherCopy: boolean;
	/** Where a page made by a connector or cards going past the edge starts (its link back): a corner, or facing the edge they went through. */
	entryCorner: EntryCorner;
	/** Schema mode: what a consequence sign writes in the outline, and its phrase ("" = the default). */
	schemaConseq: SchemaConseqKind;
	schemaConseqText: string;
	/** Schema mode: how outline headings past H6 are written (collapsible callout, bold item, H6). */
	schemaDeep: "callout" | "bold" | "h6";
	/** Schema mode, automatic: the looks of bars and brackets (color, width, heading level). */
	schemaPresets: SchemaPreset[];
	/** Schema mode, automatic: dots shown by themselves between cards side by side. */
	schemaAutoDots: boolean;
	/** Card dropped on a card in Schema mode: mind-map indicators (child, sibling, box) or standard ones (beside it). */
	schemaDropStyle: "map" | "standard";
	/** Schema mode: the drawing pens (box, sign, connector) on the schema bar (set aside for now, 15 Dec). */
	schemaPens: boolean;
	/** Show as (mind map, diagram, grid): room between the arranged cards (% of the ready-made). */
	repRoom: number;
	/** Show as: mother → child connectors added where missing (maps and diagram). */
	repLinks: boolean;
	/** Show as, pseudo-grid: a frame (group) round each column. */
	repFrames: boolean;
}

/** Presets as saved: kept when they make sense, else the ready-made ones. */
function readPresets(raw: unknown): SchemaPreset[] {
	if (!Array.isArray(raw)) return DEFAULT_PRESETS.map((p) => ({ ...p }));
	const out: SchemaPreset[] = [];
	const ids = new Set<string>();
	for (const x of raw) {
		if (!x || typeof x !== "object") continue;
		const r = x as Partial<SchemaPreset>;
		const id = typeof r.id === "string" && r.id && !ids.has(r.id) ? r.id : `p${out.length + 1}-${Math.random().toString(36).slice(2, 6)}`;
		ids.add(id);
		out.push({
			id,
			name: typeof r.name === "string" ? r.name.slice(0, 40) : "",
			color: typeof r.color === "string" && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : "",
			width: typeof r.width === "number" && r.width >= 0.5 && r.width <= 24 ? r.width : 2,
			level: typeof r.level === "number" && Number.isInteger(r.level) && r.level >= 0 && r.level <= 9 ? r.level : 0,
		});
		if (out.length >= 20) break;
	}
	return upgradePresets(out);
}

const ENTRY_CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right", "edge"] as const;
const SCHEMA_CONSEQ = ["text", "dot", "square", "none"] as const;
type SchemaConseqKind = (typeof SCHEMA_CONSEQ)[number];
type EntryCorner = (typeof ENTRY_CORNERS)[number];

const ZOOM_STEPS = [1.6, 2, 4, 10];
const LINK_SIZES = [20, 28, 36, 48, 64];
const REP_ROOMS = [50, 75, 100, 150, 200, 300];

/** Its icon: a board with the infinity sign on it (a place to work without edges, not only to draw). */
export const PAPER_ICON = "opc-infinite-board";
const PAPER_SVG =
	'<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="10" width="84" height="62" rx="7"/><path d="M50 72v12M34 92l16-8 16 8"/><path d="M50 41c-5-7-9-11-15-11a11 11 0 0 0 0 22c6 0 10-4 15-11s9-11 15-11a11 11 0 0 1 0 22c-6 0-10-4-15-11z" stroke-width="7"/></g>';

export const infinitePaperModule = defineModule<Settings>({
	id: "infinite-paper",
	name: "infinitePaper.name",
	description: "infinitePaper.desc",
	group: "extension",
	defaultEnabled: false,
	defaultSettings: { zoomStep: 1.6, edgeAsk: true, openAll: false, linkSize: 28, linkNames: false, barPlace: {}, barOrder: [], groupRigid: false, motherCopy: true, entryCorner: "top-left", schemaConseq: "text", schemaConseqText: "", schemaDeep: "callout", schemaPresets: DEFAULT_PRESETS.map((p) => ({ ...p })), schemaAutoDots: true, schemaDropStyle: "map", schemaPens: false, repRoom: 100, repLinks: true, repFrames: true },
	dependsOn: ["drawing"],
	sanitizeSettings: (raw) => {
		const r = (raw ?? {}) as Partial<Settings>;
		const v = Number(r.zoomStep);
		return { zoomStep: ZOOM_STEPS.includes(v) ? v : 1.6, edgeAsk: typeof r.edgeAsk === "boolean" ? r.edgeAsk : true, openAll: typeof r.openAll === "boolean" ? r.openAll : false, linkSize: LINK_SIZES.includes(Number(r.linkSize)) ? Number(r.linkSize) : 28, linkNames: typeof r.linkNames === "boolean" ? r.linkNames : false, groupRigid: r.groupRigid === true, motherCopy: r.motherCopy !== false, entryCorner: ENTRY_CORNERS.includes(r.entryCorner as EntryCorner) ? (r.entryCorner as EntryCorner) : "top-left", schemaConseq: SCHEMA_CONSEQ.includes(r.schemaConseq as SchemaConseqKind) ? (r.schemaConseq as SchemaConseqKind) : "text", schemaConseqText: typeof r.schemaConseqText === "string" ? r.schemaConseqText.slice(0, 200) : "", schemaDeep: r.schemaDeep === "bold" || r.schemaDeep === "h6" ? r.schemaDeep : "callout", schemaPresets: readPresets(r.schemaPresets), schemaAutoDots: r.schemaAutoDots !== false, schemaDropStyle: r.schemaDropStyle === "standard" ? "standard" : "map", schemaPens: r.schemaPens === true, repRoom: REP_ROOMS.includes(Number(r.repRoom)) ? Number(r.repRoom) : 100, repLinks: r.repLinks !== false, repFrames: r.repFrames !== false, ...(() => { const b = readBarSettings(r); return { barPlace: b.place, barOrder: b.order }; })() };
	},

	enable(ctx: ModuleContext<Settings>) {
		addIcon(PAPER_ICON, PAPER_SVG);
		const papers = new Map<CanvasLike, InfinitePaper>();
		// Auto layout moves the paper's groups and frames as rigid blocks (cards inside keep their places).
		const rigid = (canvas: CanvasLike) => papers.get(canvas)?.rigidBlocks() ?? [];
		autoLayoutHost.rigid = rigid;
		// Cards shown on the paper are sized to fit their text as the paper shows it.
		const shown = (node: CanvasNodeLike) => (node.canvas ? (papers.get(node.canvas)?.measureShown(node) ?? null) : null);
		autoResizeHost.shown = shown;
		ctx.register(() => {
			if (autoResizeHost.shown === shown) autoResizeHost.shown = null;
		});
		ctx.register(() => {
			if (autoLayoutHost.rigid === rigid) autoLayoutHost.rigid = null;
		});

		/** The view of each note is kept on this device. */
		const key = (canvas: CanvasLike, path = canvas.view?.file?.path ?? "") => `opc-paper|${ctx.app.vault.getName()}|${path}`;
		/** The file each paper shows (a tab can open another canvas in the same view). */
		const paths = new Map<CanvasLike, string>();
		const timers = new Map<CanvasLike, number>();
		const store = (canvas: CanvasLike, state: PaperState) => {
			try {
				window.localStorage.setItem(key(canvas, paths.get(canvas)), JSON.stringify(state));
			} catch {
				// Storage can be off: the view is just not remembered.
			}
		};
		const load = (canvas: CanvasLike): PaperState | null => {
			try {
				return readState(JSON.parse(window.localStorage.getItem(key(canvas)) ?? "null"));
			} catch {
				return null;
			}
		};

		const close = (canvas: CanvasLike) => {
			const paper = papers.get(canvas);
			if (!paper) return;
			window.clearTimeout(timers.get(canvas));
			timers.delete(canvas);
			store(canvas, paper.state());
			papers.delete(canvas);
			paths.delete(canvas);
			paper.destroy();
			canvas.wrapperEl.removeClass("opc-paper-open");
		};

		const open = (canvas: CanvasLike) => {
			if (papers.has(canvas)) return;
			try {
				// The board's lasso left on would cover the paper and take every press: the paper has its own.
				lassoHost.api?.stop?.(canvas);
				canvas.wrapperEl.addClass("opc-paper-open");
				const paper = new InfinitePaper(
					ctx.app,
					ctx as unknown as ModuleContext<object>,
					canvas,
					{
						close: () => close(canvas),
						moved: (state) => {
							window.clearTimeout(timers.get(canvas));
							timers.set(canvas, window.setTimeout(() => store(canvas, state), 600));
						},
					},
					load(canvas),
				);
				papers.set(canvas, paper);
				// Page links that belong on a sheet's edge: back on it (older ones get their place there).
				paper.snapEdgeSigns();
				paths.set(canvas, canvas.view?.file?.path ?? "");
			} catch (e) {
				canvas.wrapperEl.removeClass("opc-paper-open");
				logError("infinite-paper: open", e);
			}
		};

		const toggle = (canvas: CanvasLike) => (papers.has(canvas) ? close(canvas) : open(canvas));

		// Marks left on a board with no paper behind them hide its bars or cover it (10 Dec): put right.
		const heal = () => {
			for (const canvas of ctx.canvases()) {
				const w = canvas.wrapperEl;
				const paper = papers.get(canvas);
				if (!paper) {
					w.querySelectorAll(":scope > .opc-paper").forEach((el) => el.remove());
					for (const c of ["opc-paper-open", "opc-paper-over", "opc-paper-dragging"]) if (w.hasClass(c)) w.removeClass(c);
				} else if (w.hasClass("opc-paper-over") && !paper.isOver()) w.removeClass("opc-paper-over");
			}
		};
		ctx.registerEvent(ctx.app.workspace.on("active-leaf-change", heal));
		ctx.registerInterval(window.setInterval(heal, 3000));

		const changed = (canvas: CanvasLike | undefined) => {
			if (canvas) papers.get(canvas)?.boardChanged();
		};
		const one = (n: CanvasNodeLike) => {
			if (n.canvas) papers.get(n.canvas)?.nodeChanged(n);
		};
		ctx.on("node-set-data", one);
		ctx.on("node-extra-change", one);
		ctx.on("node-added", (n) => {
			changed(n.canvas);
			if (n.canvas) papers.get(n.canvas)?.nodeAdded(n);
		});
		ctx.on("node-removed", (n) => changed(n.canvas));
		ctx.on("node-moved", one);
		ctx.on("data-load", (c) => changed(c));
		ctx.on("history-apply", (c) => changed(c));
		ctx.on("root-extra-change", (c) => changed(c));
		const ws = ctx.app.workspace as unknown as { on(name: string, cb: (canvas: CanvasLike, nodes?: CanvasNodeLike[]) => void): EventRef };
		// Another page shown (the index, a link, the pages bar): the paper goes with it.
		ctx.registerEvent(ws.on("overpowered-canvas:page-shown", (c) => papers.get(c)?.pageShown()));
		ctx.registerEvent(ws.on("overpowered-canvas:paper-changed", (c) => papers.get(c)?.refresh()));
		// Auto layout moved the cards: page links set on a sheet's edge go back onto it.
		ctx.registerEvent(ws.on("overpowered-canvas:layout-applied", (c, nodes) => {
			const paper = papers.get(c);
			// After the layout's animation has ended (it moves the cards to where the layout put them):
			// copies of mothers beside their children, the map back on its sheet, link signs on the edge.
			if (paper)
				window.setTimeout(() => {
					paper.placeCopies();
					paper.keepInSheets(nodes ?? []);
					paper.snapEdgeSigns();
				}, 450);
			paper?.snapEdgeSigns();
		}));
		// A stroke drawn from inside a card: it is that card's own.
		ctx.registerEvent((ctx.app.workspace as unknown as { on(n: string, cb: (c: CanvasLike, carrier: CanvasNodeLike) => void): EventRef }).on("overpowered-canvas:stroke-added", (c, carrier) => papers.get(c)?.strokeAdded(carrier)));
		// The board's full card menu (every module's items) opened from the paper: the paper's own items join it.
		ctx.registerEvent((ctx.app.workspace as unknown as { on(n: string, cb: (menu: Menu, node: CanvasNodeLike) => void): EventRef }).on("canvas:node-menu", (menu, node) => node.canvas && papers.get(node.canvas)?.menuItems(menu, [node.id])));
		ctx.registerEvent((ctx.app.workspace as unknown as { on(n: string, cb: (menu: Menu, canvas: CanvasLike) => void): EventRef }).on("canvas:selection-menu", (menu, canvas) => papers.get(canvas)?.menuItems(menu, null)));
		// The board's own editor is under the paper: a card the board would edit is typed in on the paper.
		ctx.intercept("node-start-editing", (node) => {
			const paper = node.canvas ? papers.get(node.canvas) : undefined;
			return paper?.editInstead(node) ? true : undefined;
		});

		// Phase 2: a canvas pinned to the paper (or every canvas, by the setting) opens in it. Once
		// per file in a tab: closed by hand, it stays closed until the file is opened again.
		const autoDone = new WeakMap<CanvasLike, string>();
		const auto = (canvas: CanvasLike) => {
			const path = canvas.view?.file?.path;
			if (!path || autoDone.get(canvas) === path) return;
			autoDone.set(canvas, path);
			// Another canvas opened in this tab (going into a paper card, or back): its own paper, or none.
			if (papers.has(canvas) && paths.get(canvas) !== path) close(canvas);
			if (!papers.has(canvas) && (ctx.settings.openAll || ctx.data.root(canvas).get().paperView)) open(canvas);
		};
		ctx.on("data-load", (c) => auto(c));
		ctx.registerEvent(ctx.app.workspace.on("css-change", () => papers.forEach((p) => p.refresh())));


		ctx.register(() => [...papers.keys()].forEach(close));
		// A card's background (squares, lines, dots): on the board and in every view copying its card.
		ctx.decorateNodes({
			apply: (node) => {
				const pattern = ctx.data.node(node).get().cardPattern;
				if (pattern) node.nodeEl.setAttribute("data-opc-pattern", pattern);
				else node.nodeEl.removeAttribute("data-opc-pattern");
			},
			clear: (node) => node.nodeEl.removeAttribute("data-opc-pattern"),
		});
		infinitePaperHost.paper = (canvas) => papers.get(canvas) ?? null;
		// The board shows link signs with or without their names too (pages' styles read this class).
		// …and at the size set here (28 = as made).
		const names = () => {
			document.body.toggleClass("opc-link-sign-names", ctx.settings.linkNames);
			document.body.style.setProperty("--opc-sign-k", String(ctx.settings.linkSize / 28));
		};
		names();
		ctx.register(() => {
			document.body.removeClass("opc-link-sign-names");
			document.body.style.removeProperty("--opc-sign-k");
		});
		infinitePaperHost.refreshAll = () => {
			names();
			papers.forEach((p) => p.refresh());
		};
		infinitePaperHost.zoomInto = (canvas, id, rect, back) => {
			const node = canvas.nodes.get(id);
			if (!node) return false;
			const had = papers.has(canvas);
			if (!had) open(canvas);
			const paper = papers.get(canvas);
			if (!paper) return false;
			paper.enterFrom(node, rect, () => {
				// Opened only for this: closed again (the paper the user had open stays open, under the view).
				if (!had) close(canvas);
				back();
			});
			return true;
		};
		// The selection's menu: the paper's groups picked whole can be made real groups.
		ctx.onSelectionMenu((menu, canvas) => papers.get(canvas)?.groupsMenu(menu));
		infinitePaperHost.pinchOver = (canvas, a, b) => papers.get(canvas)?.followPinch(a, b);
		ctx.register(() => {
			infinitePaperHost.paper = null;
			delete infinitePaperHost.refreshAll;
			delete infinitePaperHost.zoomInto;
			delete infinitePaperHost.pinchOver;
		});

		ctx.addCommand({
			id: "toggle",
			name: ctx.t("infinitePaper.toggle"),
			icon: PAPER_ICON,
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) toggle(canvas);
				return true;
			},
		});

		// A button in the canvas's side bar (touch). Registered last: it runs at once for open canvases.
		ctx.onCanvas((canvas) => {
			const controls = canvas.wrapperEl.querySelector(".canvas-controls");
			const group = controls?.createDiv({ cls: "canvas-control-group mod-raised opc-paper-control" });
			const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": ctx.t("infinitePaper.toggle"), "data-tooltip-position": "left" } });
			if (item) {
				setIcon(item, PAPER_ICON);
				setTooltip(item, ctx.t("infinitePaper.toggle"), { placement: "left" });
				item.addEventListener("click", () => toggle(canvas));
			}
			auto(canvas);
			return () => {
				group?.remove();
				close(canvas);
			};
		});
		// Cards made deep in the paper's zoom: on the board too their content is that much smaller.
		ctx.decorateNodes({
			apply: (node, extra) => {
				const k = extra.cardScale;
				node.nodeEl.toggleClass("opc-card-scaled", !!k);
				if (k) node.nodeEl.style.setProperty("--opc-card-scale", String(k));
				else node.nodeEl.style.removeProperty("--opc-card-scale");
			},
			clear: (node) => {
				node.nodeEl.removeClass("opc-card-scaled");
				node.nodeEl.style.removeProperty("--opc-card-scale");
			},
		});
	},

	renderSettings(root, ctx) {
		// Schema mode has its own section (16 Dec 15:49), also its own tab in the settings.
		const sch = root.createDiv({ cls: "opc-schema-settings" });
		new Setting(sch).setName(ctx.t("schema.settings.heading")).setHeading();
		new Setting(sch)
			.setName(ctx.t("schema.settings.dropStyle.name"))
			.setDesc(ctx.t("schema.settings.dropStyle.desc"))
			.addDropdown((d) => {
				d.addOption("map", ctx.t("schema.style.map"));
				d.addOption("standard", ctx.t("schema.style.standard"));
				d.setValue(ctx.settings.schemaDropStyle).onChange((v) => void ctx.updateSettings({ schemaDropStyle: v === "standard" ? "standard" : "map" }).then(() => infinitePaperHost.refreshAll?.()));
			});
		new Setting(sch)
			.setName(ctx.t("schema.conseq.name"))
			.setDesc(ctx.t("schema.conseq.desc"))
			.addDropdown((d) => {
				for (const k of SCHEMA_CONSEQ) d.addOption(k, ctx.t(`schema.conseq.${k}`));
				d.setValue(ctx.settings.schemaConseq).onChange((v) => void ctx.updateSettings({ schemaConseq: v as SchemaConseqKind }));
			});
		new Setting(sch)
			.setName(ctx.t("schema.conseqText.name"))
			.setDesc(ctx.t("schema.conseqText.desc"))
			.addText((tx) => tx.setPlaceholder(ctx.t("schema.conseq.default")).setValue(ctx.settings.schemaConseqText).onChange((v) => void ctx.updateSettings({ schemaConseqText: v })));
		new Setting(sch)
			.setName(ctx.t("schema.deep.name"))
			.setDesc(ctx.t("schema.deep.desc"))
			.addDropdown((d) => {
				for (const k of ["callout", "bold", "h6"] as const) d.addOption(k, ctx.t(`schema.deep.${k}`));
				d.setValue(ctx.settings.schemaDeep).onChange((v) => void ctx.updateSettings({ schemaDeep: v as "callout" | "bold" | "h6" }));
			});
		new Setting(sch)
			.setName(ctx.t("schema.autoDots.name"))
			.setDesc(ctx.t("schema.autoDots.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.schemaAutoDots).onChange((v) => void ctx.updateSettings({ schemaAutoDots: v })));
		new Setting(sch)
			.setName(ctx.t("schema.pens.name"))
			.setDesc(ctx.t("schema.pens.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.schemaPens).onChange((v) => void ctx.updateSettings({ schemaPens: v })));
		presetSettings(sch, ctx);
		// The paper's own options.
		const el = root.createDiv({ cls: "opc-paper-settings" });
		new Setting(el).setName(ctx.t("infinitePaper.settings.heading")).setHeading();
		new Setting(el)
			.setName(ctx.t("infinitePaper.zoomStep.name"))
			.setDesc(ctx.t("infinitePaper.zoomStep.desc"))
			.addDropdown((d) => {
				for (const k of ZOOM_STEPS) d.addOption(String(k), `×${k}`);
				d.setValue(String(ctx.settings.zoomStep)).onChange((v) => void ctx.updateSettings({ zoomStep: Number(v) }));
			});
		new Setting(el)
			.setName(ctx.t("infinitePaper.edgeAsk.name"))
			.setDesc(ctx.t("infinitePaper.edgeAsk.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.edgeAsk).onChange((v) => void ctx.updateSettings({ edgeAsk: v })));
		new Setting(el)
			.setName(ctx.t("infinitePaper.entryCorner.name"))
			.setDesc(ctx.t("infinitePaper.entryCorner.desc"))
			.addDropdown((d) => {
				for (const k of ENTRY_CORNERS) d.addOption(k, ctx.t(`infinitePaper.entryCorner.${k}`));
				d.setValue(ctx.settings.entryCorner).onChange((v) => void ctx.updateSettings({ entryCorner: v as EntryCorner }));
			});
		new Setting(el)
			.setName(ctx.t("infinitePaper.motherCopy.name"))
			.setDesc(ctx.t("infinitePaper.motherCopy.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.motherCopy).onChange((v) => void ctx.updateSettings({ motherCopy: v })));
		new Setting(el)
			.setName(ctx.t("infinitePaper.rep.room.name"))
			.setDesc(ctx.t("infinitePaper.rep.room.desc"))
			.addDropdown((d) => {
				for (const k of REP_ROOMS) d.addOption(String(k), `${k} %`);
				d.setValue(String(ctx.settings.repRoom)).onChange((v) => void ctx.updateSettings({ repRoom: Number(v) }));
			});
		new Setting(el)
			.setName(ctx.t("infinitePaper.rep.links.name"))
			.setDesc(ctx.t("infinitePaper.rep.links.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.repLinks).onChange((v) => void ctx.updateSettings({ repLinks: v })));
		new Setting(el)
			.setName(ctx.t("infinitePaper.rep.frames.name"))
			.setDesc(ctx.t("infinitePaper.rep.frames.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.repFrames).onChange((v) => void ctx.updateSettings({ repFrames: v })));
		new Setting(el)
			.setName(ctx.t("infinitePaper.openAll.name"))
			.setDesc(ctx.t("infinitePaper.openAll.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.openAll).onChange((v) => void ctx.updateSettings({ openAll: v })));
		new Setting(el)
			.setName(ctx.t("infinitePaper.linkSize.name"))
			.setDesc(ctx.t("infinitePaper.linkSize.desc"))
			.addDropdown((d) => {
				for (const k of LINK_SIZES) d.addOption(String(k), `${k} px`);
				d.setValue(String(ctx.settings.linkSize)).onChange((v) => void ctx.updateSettings({ linkSize: Number(v) }).then(() => infinitePaperHost.refreshAll?.()));
			});
		new Setting(el)
			.setName(ctx.t("infinitePaper.linkNames.name"))
			.setDesc(ctx.t("infinitePaper.linkNames.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.linkNames).onChange((v) => void ctx.updateSettings({ linkNames: v }).then(() => infinitePaperHost.refreshAll?.())));
	},
});

/** Settings: the schema presets (bars and brackets): name, color, width, heading level; add, remove, ready-made again. */
function presetSettings(el: HTMLElement, ctx: ModuleContext<Settings>): void {
	const wrap = el.createDiv({ cls: "opc-schema-presets" });
	const draw = () => {
		wrap.empty();
		new Setting(wrap).setName(ctx.t("schema.presets.name")).setDesc(ctx.t("schema.presets.desc")).setHeading();
		const list = ctx.settings.schemaPresets;
		const save = (next: SchemaPreset[]) => void ctx.updateSettings({ schemaPresets: next }).then(draw);
		list.forEach((p, i) => {
			const set = (patch: Partial<SchemaPreset>) => save(list.map((x, k) => (k === i ? { ...x, ...patch } : x)));
			const row = new Setting(wrap).setName(ctx.t("schema.presets.item", { n: String(i + 1) }));
			row.addText((tx) => tx.setPlaceholder(ctx.t("schema.presets.label")).setValue(p.name).onChange((v) => {
				list[i] = { ...list[i]!, name: v.slice(0, 40) };
				void ctx.updateSettings({ schemaPresets: [...list] });
			}));
			row.addColorPicker((c) => c.setValue(p.color || "#888888").onChange((v) => set({ color: v })));
			row.addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip(ctx.t("schema.presets.textColor")).onClick(() => set({ color: "" })));
			row.addDropdown((d) => {
				for (const w of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8]) d.addOption(String(w), ctx.t("schema.presets.width", { n: String(w) }));
				if (![1, 1.5, 2, 2.5, 3, 4, 5, 6, 8].includes(p.width)) d.addOption(String(p.width), ctx.t("schema.presets.width", { n: String(p.width) }));
				d.setValue(String(p.width)).onChange((v) => set({ width: Number(v) }));
			});
			row.addDropdown((d) => {
				d.addOption("0", ctx.t("schema.presets.noLevel"));
				for (let l = 1; l <= 9; l++) d.addOption(String(l), "+".repeat(l));
				d.setValue(String(p.level)).onChange((v) => set({ level: Number(v) }));
			});
			row.addExtraButton((b) => b.setIcon("trash-2").setTooltip(ctx.t("schema.presets.remove")).onClick(() => save(list.filter((_, k) => k !== i))));
		});
		new Setting(wrap)
			.addButton((b) => b.setButtonText(ctx.t("schema.presets.add")).onClick(() => save([...list, { id: `p${Date.now().toString(36)}`, name: "", color: "", width: 2, level: 0 }])))
			.addButton((b) => b.setButtonText(ctx.t("schema.presets.reset")).onClick(() => save(DEFAULT_PRESETS.map((p) => ({ ...p })))));
	};
	draw();
}
