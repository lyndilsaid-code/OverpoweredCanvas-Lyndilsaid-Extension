import { COLUMN_WAYS, type ColumnWay } from "./column-grid";
import { tocPanesHost } from "./panes";
import { namedGroupsHost } from "./named-groups";
import { fillHost } from "../node-borders";
import { submenuOf } from "../../ui/submenu";
import { Notice, Setting, setIcon, setTooltip, type Menu } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { TOC_LINES, type OpcNode, type TocLine, type TocSeparator } from "../../data/schema";
import { LOCALES } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { NumberPromptModal } from "../../ui/number-prompt";
import { mergeWithDefaults } from "../../settings/settings";
import { mutate, nodeType, selectedEdges, selectedNodes } from "../shared";
import { nextSlide, slideOrder, type SlideEdge } from "./path";
import { enableWalk, type WalkKeys } from "./walker";
import { enableToc, type TocLevelStyle, type TocMode, type TocOptions, type ZoomGridOptions } from "./toc";
import { readZoomGrid, ZG_LIMITS, ZG_LINE_STYLES } from "./zoom-panel";
import { logError } from "../../core/log";
import { ChoiceModal } from "../../ui/choice-modal";
import { layersHost } from "../layers/api";
import { pagesHost } from "../pages/api";
import { cardRevealHost, gridLookHost, gridOptionsHost, layerPresentationHost, type SlideRevealer } from "./api";
import { presentedVisibility, resolveSequence, shownAt, slideSteps, type ResolvedSequence } from "./layer-steps";
import { cleanSequence, LayerSequenceModal, toggleBaseIn, toggleStepIn } from "./layer-sequence";
import type { LayerSequence } from "../../data/schema";

interface PresentationSettings {
	slideWidth: number;
	slideHeight: number;
	fullscreen: boolean;
	/** What the arrow keys follow when walking through a map. */
	walkKeys: WalkKeys;
	/** A tap on the empty board around the card moves like an arrow key. */
	walkTapZones: boolean;
	/** Small arrows around the card while walking. */
	walkHints: boolean;
	/** Card text size in the column view (px); 0 = as on the board. */
	columnFontSize: number;
	/** Widest card in the column view (px). */
	columnWidth: number;
	/** The column view shows cards at their size on the board, with their ink. */
	columnActualSize: boolean;
	/** The column view runs top to bottom (levels as rows) instead of left to right. */
	columnVertical: boolean;
	/** Longest card in the column view (px; 0 = no limit): cut there (height in columns, width in rows), except the card you are on. */
	columnMaxHeight: number;
	/** Space (px) between where a column is cut and the children's column. */
	columnCutGap: number;
	/** Column view: the children of the card in hand in full color. */
	columnBright: boolean;
	/** Column view: the sign that shows the children as a grid. */
	columnGridSign: boolean;
	/** Column view: how its levels are built (in a line, the last as a grid…). */
	columnWays: ColumnWay;
	/** Column view, grids: the cards are the cells. */
	columnCells: boolean;
	/** How wide the small grid attached to a card is (hundredths of the card). */
	columnSmall: number;
	/** Table of contents: a simple grid, or cells arranged freely into groups. */
	tocMode: TocMode;
	/** Table of contents, simple grid: cells in a row. */
	tocPerRow: number;
	/** Table of contents: widest cell (px), unless cells keep their size on the board. */
	tocCellWidth: number;
	/** Table of contents: cells at their size on the board, with their handwriting. */
	tocActualSize: boolean;
	/** Session 10: the zoom grid (real size by default; groups as outlines or colors). */
	zoomGridActual: boolean;
	zoomGridLook: "frames" | "colors";
	zoomGridPaint: "fill" | "text";
	/** Zoom grid (session 12): a card shows its sub-grid when zoomed in, with its icon, or small under its text. */
	zoomGridReveal: "zoom" | "icon" | "inline";
	/** Zoom grid, with the icon: a tap on a card with children shows its sub-grid (or hides it). */
	zoomGridTap: boolean;
	/** Zoom grid: a level not arranged by hand fills row by row, or column by column (top to bottom, then left to right). */
	zoomGridOrder: "rows" | "columns";
	/** Zoom grid: cards per column when it fills column by column. */
	zoomGridPer: number;
	/** 26 Dec: when cards open (each by its size, or all at one zoom), sub-grid size, lines. */
	zoomGridWhen: "card" | "all";
	zoomGridThreshold: number;
	zoomGridSubSize: "fit" | "real";
	zoomGridLine: number;
	zoomGridLineColor: string;
	zoomGridLineStyle: "solid" | "dashed" | "dotted";
	zoomGridGroupLine: number;
	zoomGridClear: boolean;
	zoomGridTable: boolean;
	zoomGridTapIn: boolean;
	zoomGridLoose: boolean;
	zoomGridGroupFill: boolean;
	zoomGridStrength: number;
	/** Table of contents: a lasso that picked cards opens their menu at once. */
	tocLassoMenu: boolean;
	/** Table of contents: outline thickness of groups and sub-groups (px), unless a group has its own. */
	tocGroupWidth: number;
	/** Table of contents: outline line of groups, unless a group has its own. */
	tocGroupLine: TocLine;
	/** Table of contents: corner radius of groups (px), unless a group has its own. */
	tocGroupRadius: number;
	/** Table of contents: the user's own outline colors ("#rrggbb"), offered in every group's menu. */
	tocGroupColors: string[];
	/** Table of contents: outline presets by depth (0 = groups, 1 = their sub-groups, …). */
	tocLevels: TocLevelStyle[];
	/** Table of contents: the box around the grid ("" colors = the theme's). */
	tocFrameBg: string;
	tocFrameBorder: string;
	tocFrameBorderWidth: number;
	tocFrameRadius: number;
	tocFramePadding: number;
	tocFrameMinWidth: number;
	/** Grid: ready-made bars and arrows (look set here), offered when adding one. */
	tocSepPresets: TocSeparator[];
	/** Table of contents: size of the button that goes into a cell (px). */
	tocOpenSize: number;
	/** Each grid frame opens at the zoom and place it was left at. */
	tocRememberView: boolean;
	/** Grid cascade view: a card's grid opens beside the one it is in (to the right or below). */
	tocCascade: boolean;
	tocCascadeDir: "right" | "down";
	/** Cascade with every child frame at once. */
	tocCascadeAll: boolean;
	/** All-frames cascade: a tap on a frame dims the others (the whole branch stays); off: it goes down to that frame alone. */
	tocBranchDim: boolean;
	/** All-frames cascade: numbers pair each card with its frame. */
	tocBranchNumbers: boolean;
	/** Layers that appear or disappear in a presentation fade over this long (ms); 0 = at once. */
	layerFade: number;
	/** The presenter's bar shows only the step counter. */
	navMinimized: boolean;
}

interface Session {
	/** Along edges (slides), or layer by layer. */
	kind: "edges" | "layers";
	/** Edges: the slides shown so far, the current one last. */
	history: string[];
	/** Layers: the step shown (0 = the first). */
	index: number;
	/** Layers: the sequence as it plays. */
	sequence: ResolvedSequence | null;
	/** Edges: reveals the layers the slides carry. */
	revealer: SlideRevealer | null;
	wasReadonly: boolean;
	counterEl: HTMLElement;
	cleanup: () => void;
}

/** Room around what a step of a presentation by layers zooms to (canvas units). */
const LAYER_CAMERA_PADDING = 60;
/** The zoom grid's options: their setting, and their name in the grid. */
const ZG_KEYS = [
	["zoomGridActual", "actualSize"],
	["zoomGridLook", "groupLook"],
	["zoomGridPaint", "paint"],
	["zoomGridReveal", "reveal"],
	["zoomGridTap", "tap"],
	["zoomGridOrder", "order"],
	["zoomGridPer", "per"],
	["zoomGridWhen", "when"],
	["zoomGridThreshold", "threshold"],
	["zoomGridSubSize", "subSize"],
	["zoomGridLine", "line"],
	["zoomGridLineColor", "lineColor"],
	["zoomGridLineStyle", "lineStyle"],
	["zoomGridGroupLine", "groupLine"],
	["zoomGridClear", "clear"],
	["zoomGridTable", "table"],
	["zoomGridTapIn", "tapIn"],
	["zoomGridLoose", "loose"],
	["zoomGridGroupFill", "groupFill"],
	["zoomGridStrength", "strength"],
] as const satisfies readonly (readonly [keyof PresentationSettings, keyof ZoomGridOptions])[];
type ZoomGridSettings = Pick<PresentationSettings, (typeof ZG_KEYS)[number][0]>;
const fromZoomGridSettings = (s: Readonly<ZoomGridSettings>): Required<ZoomGridOptions> => readZoomGrid(Object.fromEntries(ZG_KEYS.map(([key, name]) => [name, s[key]])));
const toZoomGridSettings = (z: Required<ZoomGridOptions>): ZoomGridSettings => Object.fromEntries(ZG_KEYS.map(([key, name]) => [key, z[name]])) as unknown as ZoomGridSettings;

/** "Slide 3" in any UI language: slides made before the `slide` flag existed. */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SLIDE_LABEL = new RegExp(
	`^(?:${Object.values(LOCALES)
		.map((l) => l["presentation.slideLabel"].split("{n}").map(escapeRegExp).join("\\d+"))
		.join("|")})$`,
);

function isSlide(node: CanvasNodeLike, extra: Readonly<OpcNode>): boolean {
	return nodeType(node) === "group" && (extra.slide === true || SLIDE_LABEL.test(node.label ?? ""));
}

/** A click shorter than this that moved less than SLIDE_CLICK_MOVE toggles the frame. */
const SLIDE_CLICK_MOVE = 5;
/** Wait this long so a double-click (label editing) doesn't toggle twice. */
const SLIDE_CLICK_DELAY = 300;


function edgesOf(ctx: ModuleContext<PresentationSettings>, canvas: CanvasLike): SlideEdge[] {
	return [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id, order: ctx.data.edge(e).get().order, label: e.label }));
}

/**
 * Presentations along edges: mark a start slide, then arrow keys / PageUp / PageDown (works with
 * presentation remotes) move along the edges; numbered edges set the order when a slide has
 * several outgoing edges. The canvas is read-only while presenting; Esc ends it.
 */
export const presentationModule = defineModule<PresentationSettings>({
	id: "presentation",
	name: "presentation.name",
	description: "presentation.desc",
	group: "interaction",
	defaultEnabled: true,
	defaultSettings: { slideWidth: 1200, slideHeight: 675, fullscreen: true, walkKeys: "tree", walkTapZones: true, walkHints: true, columnFontSize: 0, columnWidth: 340, columnActualSize: false, columnVertical: false, columnMaxHeight: 0, columnCutGap: 16, columnBright: true, columnGridSign: false, columnWays: "line", columnCells: true, columnSmall: 55, tocMode: "free", tocPerRow: 3, tocCellWidth: 240, tocActualSize: false, zoomGridActual: true, zoomGridLook: "frames", zoomGridPaint: "fill", zoomGridReveal: "zoom", zoomGridTap: false, zoomGridOrder: "rows", zoomGridPer: 4, zoomGridWhen: "card", zoomGridThreshold: 1.5, zoomGridSubSize: "fit", zoomGridLine: 2, zoomGridLineColor: "", zoomGridLineStyle: "solid", zoomGridGroupLine: 3, zoomGridClear: true, zoomGridTable: true, zoomGridTapIn: true, zoomGridLoose: false, zoomGridGroupFill: false, zoomGridStrength: 12, tocLassoMenu: true, tocGroupWidth: 2, tocGroupLine: "solid", tocGroupRadius: 12, tocGroupColors: [], tocLevels: [], tocFrameBg: "", tocFrameBorder: "", tocFrameBorderWidth: 2, tocFrameRadius: 12, tocFramePadding: 0, tocFrameMinWidth: 240, tocSepPresets: [], tocOpenSize: 28, tocRememberView: true, tocCascade: false, tocCascadeDir: "right", tocCascadeAll: false, tocBranchDim: true, tocBranchNumbers: false, layerFade: 300, navMinimized: false },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : fallback);
		return {
			...s,
			walkKeys: s.walkKeys === "layout" ? "layout" : "tree",
			columnFontSize: s.columnFontSize === 0 ? 0 : num(s.columnFontSize, 8, 48, defaults.columnFontSize),
			columnWidth: num(s.columnWidth, 160, 1200, defaults.columnWidth),
			columnActualSize: typeof s.columnActualSize === "boolean" ? s.columnActualSize : defaults.columnActualSize,
			columnVertical: typeof s.columnVertical === "boolean" ? s.columnVertical : defaults.columnVertical,
			columnMaxHeight: s.columnMaxHeight === 0 ? 0 : num(s.columnMaxHeight, 60, 4000, defaults.columnMaxHeight),
			columnCutGap: num(s.columnCutGap, 0, 400, defaults.columnCutGap),
			columnBright: typeof s.columnBright === "boolean" ? s.columnBright : defaults.columnBright,
			columnGridSign: typeof s.columnGridSign === "boolean" ? s.columnGridSign : defaults.columnGridSign,
			columnWays: COLUMN_WAYS.find((w) => w === s.columnWays) ?? defaults.columnWays,
			columnCells: typeof s.columnCells === "boolean" ? s.columnCells : defaults.columnCells,
			columnSmall: num(s.columnSmall, 25, 120, defaults.columnSmall),
			tocMode: s.tocMode === "simple" ? "simple" : "free",
			tocPerRow: num(s.tocPerRow, 1, 12, defaults.tocPerRow),
			tocCellWidth: num(s.tocCellWidth, 120, 1200, defaults.tocCellWidth),
			tocActualSize: typeof s.tocActualSize === "boolean" ? s.tocActualSize : defaults.tocActualSize,
			...toZoomGridSettings(fromZoomGridSettings(s)),
			tocLassoMenu: typeof s.tocLassoMenu === "boolean" ? s.tocLassoMenu : defaults.tocLassoMenu,
			tocGroupWidth: num(s.tocGroupWidth, 1, 32, defaults.tocGroupWidth),
			tocGroupLine: (TOC_LINES as readonly string[]).includes(s.tocGroupLine) ? s.tocGroupLine : defaults.tocGroupLine,
			tocGroupRadius: num(s.tocGroupRadius, 0, 48, defaults.tocGroupRadius),
			tocGroupColors: Array.isArray(s.tocGroupColors) ? [...new Set(s.tocGroupColors.filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase()))].slice(0, 24) : [],
			tocLevels: sanitizeLevels(s.tocLevels),
			tocFrameBg: hexOrEmpty(s.tocFrameBg),
			tocFrameBorder: hexOrEmpty(s.tocFrameBorder),
			tocFrameBorderWidth: num(s.tocFrameBorderWidth, 0, 32, defaults.tocFrameBorderWidth),
			tocFrameRadius: num(s.tocFrameRadius, 0, 48, defaults.tocFrameRadius),
			tocFramePadding: num(s.tocFramePadding, 0, 120, defaults.tocFramePadding),
			tocFrameMinWidth: num(s.tocFrameMinWidth, 120, 4000, defaults.tocFrameMinWidth),
			tocSepPresets: Array.isArray(s.tocSepPresets)
				? (s.tocSepPresets as unknown[])
						.filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
						.map((x) => {
							const out: TocSeparator = {};
							if (x.arrow === true) out.arrow = true;
							if (x.full === false) out.full = false;
							if (typeof x.color === "string" && (/^#[0-9a-f]{6}$/i.test(x.color) || /^\d{1,2}$/.test(x.color))) out.color = x.color;
							if (typeof x.width === "number" && Number.isFinite(x.width)) out.width = Math.min(32, Math.max(1, Math.round(x.width)));
							if (typeof x.line === "string" && (TOC_LINES as readonly string[]).includes(x.line)) out.line = x.line as TocLine;
							return out;
						})
						.slice(0, 12)
				: [],
			tocOpenSize: num(s.tocOpenSize, 16, 72, defaults.tocOpenSize),
			tocRememberView: typeof s.tocRememberView === "boolean" ? s.tocRememberView : defaults.tocRememberView,
			tocCascade: typeof s.tocCascade === "boolean" ? s.tocCascade : defaults.tocCascade,
			tocCascadeDir: s.tocCascadeDir === "down" ? "down" : "right",
			tocCascadeAll: s.tocCascadeAll === true,
			tocBranchDim: s.tocBranchDim !== false,
			tocBranchNumbers: s.tocBranchNumbers === true,
			layerFade: num(s.layerFade, 0, 3000, defaults.layerFade),
			navMinimized: typeof s.navMinimized === "boolean" ? s.navMinimized : defaults.navMinimized,
		};
	},
	overlapsWith: ["advanced-canvas"],

	enable(ctx) {
		// Your colors are offered for backgrounds on the board too.
		fillHost.palette = () => ctx.settings.tocGroupColors;
		ctx.register(() => (fillHost.palette = () => []));
		// Named groups on the board take the colors of the grid's level presets.
		namedGroupsHost.levelColors = () => ctx.settings.tocLevels.map((l) => l.color);
		ctx.register(() => (namedGroupsHost.levelColors = () => []));
		// The Infinite paper draws frames and groups as the grid does.
		gridLookHost.look = () => {
			const s = ctx.settings;
			return { simple: s.tocMode === "simple", perRow: s.tocPerRow, levels: s.tocLevels, group: { width: s.tocGroupWidth, line: s.tocGroupLine, radius: s.tocGroupRadius }, frame: { bg: s.tocFrameBg, border: s.tocFrameBorder, width: s.tocFrameBorderWidth, radius: s.tocFrameRadius } };
		};
		ctx.register(() => (gridLookHost.look = null));
		const sessions = new Map<CanvasLike, Session>();
		const walker = enableWalk(ctx, (canvas) => sessions.has(canvas), () => ({
			keys: ctx.settings.walkKeys,
			tapZones: ctx.settings.walkTapZones,
			hints: ctx.settings.walkHints,
			columns: { fontSize: ctx.settings.columnFontSize, width: ctx.settings.columnWidth, actualSize: ctx.settings.columnActualSize, vertical: ctx.settings.columnVertical, maxHeight: ctx.settings.columnMaxHeight, cutGap: ctx.settings.columnCutGap, bright: ctx.settings.columnBright, gridSign: ctx.settings.columnGridSign, ways: ctx.settings.columnWays, cells: ctx.settings.columnCells, small: ctx.settings.columnSmall },
			palette: ctx.settings.tocGroupColors,
		}), () => void ctx.updateSettings({ columnVertical: !ctx.settings.columnVertical }), (hex) => {
			const palette = ctx.settings.tocGroupColors;
			if (!palette.includes(hex)) void ctx.updateSettings({ tocGroupColors: [...palette, hex].slice(-24) });
		}, (change) => void ctx.updateSettings({ ...(change.bright === undefined ? {} : { columnBright: change.bright }), ...(change.gridSign === undefined ? {} : { columnGridSign: change.gridSign }), ...(change.ways ? { columnWays: change.ways } : {}), ...(change.cells === undefined ? {} : { columnCells: change.cells }), ...(change.small === undefined ? {} : { columnSmall: change.small }) }));
		// The table of contents and the walk (with the column view) take turns on a board.
		const tocOptions = (): TocOptions => ({
			mode: ctx.settings.tocMode,
			perRow: ctx.settings.tocPerRow,
			cellWidth: ctx.settings.tocCellWidth,
			actualSize: ctx.settings.tocActualSize,
			lassoMenu: ctx.settings.tocLassoMenu,
			fontSize: ctx.settings.columnFontSize,
			group: { width: ctx.settings.tocGroupWidth, line: ctx.settings.tocGroupLine, radius: ctx.settings.tocGroupRadius },
			palette: ctx.settings.tocGroupColors,
			levels: ctx.settings.tocLevels,
			frame: {
				background: ctx.settings.tocFrameBg,
				border: ctx.settings.tocFrameBorder,
				borderWidth: ctx.settings.tocFrameBorderWidth,
				radius: ctx.settings.tocFrameRadius,
				padding: ctx.settings.tocFramePadding,
				minWidth: ctx.settings.tocFrameMinWidth,
			},
			sepPresets: ctx.settings.tocSepPresets,
			openSize: ctx.settings.tocOpenSize,
			rememberView: ctx.settings.tocRememberView,
			cascade: ctx.settings.tocCascade,
			cascadeDir: ctx.settings.tocCascadeDir,
			cascadeAll: ctx.settings.tocCascadeAll,
			branchDim: ctx.settings.tocBranchDim,
			branchNumbers: ctx.settings.tocBranchNumbers,
			zoomGrid: fromZoomGridSettings(ctx.settings),
		});
		const setTocOptions = (patch: Partial<TocOptions>) =>
			void ctx.updateSettings({
				...(patch.mode ? { tocMode: patch.mode } : {}),
				...(patch.actualSize !== undefined ? { tocActualSize: patch.actualSize } : {}),
				...(patch.perRow !== undefined ? { tocPerRow: patch.perRow } : {}),
				...(patch.palette ? { tocGroupColors: patch.palette } : {}),
				...(patch.cascade !== undefined ? { tocCascade: patch.cascade } : {}),
				...(patch.cascadeAll !== undefined ? { tocCascadeAll: patch.cascadeAll } : {}),
				...(patch.zoomGrid ? toZoomGridSettings(readZoomGrid({ ...fromZoomGridSettings(ctx.settings), ...patch.zoomGrid })) : {}),
			});
		gridOptionsHost.get = tocOptions;
		gridOptionsHost.set = setTocOptions;
		ctx.register(() => Object.assign(gridOptionsHost, { get: null, set: null }));
		const toc = enableToc(
			ctx,
			tocOptions,
			setTocOptions,
			(canvas) => {
				if (walker.walking(canvas)) walker.stop(canvas);
			},
		);
		cardRevealHost.reveal = (canvas, id) => toc.reveal(canvas, id);
		tocPanesHost.setLayout = (canvas, layout) => toc.setLayout(canvas, layout);
		ctx.register(() => (tocPanesHost.setLayout = null));
		ctx.register(() => (cardRevealHost.reveal = null));
		const startWalk = (canvas: CanvasLike, from?: CanvasNodeLike, inColumns = false) => {
			toc.close(canvas);
			walker.start(canvas, from, inColumns);
		};
		ctx.onSettingsChange((next, prev) => {
			if (next.columnFontSize !== prev.columnFontSize || next.columnWidth !== prev.columnWidth || next.columnActualSize !== prev.columnActualSize || next.columnVertical !== prev.columnVertical || next.columnMaxHeight !== prev.columnMaxHeight || next.columnCutGap !== prev.columnCutGap || next.columnBright !== prev.columnBright || next.columnGridSign !== prev.columnGridSign || next.columnWays !== prev.columnWays || next.columnCells !== prev.columnCells || next.columnSmall !== prev.columnSmall) walker.refresh();
			const tocKeys = ["tocMode", "tocPerRow", "tocCellWidth", "tocActualSize", "columnFontSize", "tocGroupWidth", "tocGroupLine", "tocGroupRadius", "tocFrameBg", "tocFrameBorder", "tocFrameBorderWidth", "tocFrameRadius", "tocFramePadding", "tocFrameMinWidth", "tocOpenSize", "tocCascade", "tocCascadeDir", "tocCascadeAll", "tocBranchDim", "tocBranchNumbers", ...ZG_KEYS.map(([k]) => k)] as const;
			if (tocKeys.some((k) => next[k] !== prev[k]) || next.tocGroupColors.join() !== prev.tocGroupColors.join() || JSON.stringify(next.tocLevels) !== JSON.stringify(prev.tocLevels)) toc.refresh();
		});

		// ---------- presentation by layers, and layers revealed by slides ----------

		const fadeMs = () => ctx.settings.layerFade;
		const layerSequence = (canvas: CanvasLike): LayerSequence | undefined => ctx.data.root(canvas).get().presentation?.layers;
		/** On the page this view shows (every card when Pages is off). */
		const onShownPage = (canvas: CanvasLike) => {
			const pages = pagesHost.api;
			if (!pages) return () => true;
			const page = pages.current(canvas);
			return (node: CanvasNodeLike) => pages.pageOf(node) === page;
		};
		/** Smoothly frames the cards on these layers (on the page shown); nothing when there are none. */
		const frameLayers = (canvas: CanvasLike, layerIds: ReadonlySet<string>) => {
			const api = layersHost.api;
			if (!api) return;
			const here = onShownPage(canvas);
			let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
			for (const n of canvas.nodes.values()) {
				if (!layerIds.has(api.layerOf(n)) || !here(n)) continue;
				const b = n.getBBox();
				box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : { ...b };
			}
			if (!box) return;
			const p = LAYER_CAMERA_PADDING;
			canvas.zoomToBbox({ minX: box.minX - p, minY: box.minY - p, maxX: box.maxX + p, maxY: box.maxY + p });
		};

		/** Slides or frames that carry layers to reveal: null when none of the stops does. */
		const revealerFor = (canvas: CanvasLike, stops: readonly string[]): SlideRevealer | null => {
			const api = layersHost.api;
			if (!api) return null;
			const layers = api.layers(canvas);
			const exists = new Set(layers.map((l) => l.id));
			const revealOf = (id: string) => {
				const n = canvas.nodes.get(id);
				return n ? ctx.data.node(n).get().revealLayers?.filter((l) => exists.has(l)) : undefined;
			};
			const managed = new Set(stops.flatMap((id) => revealOf(id) ?? []));
			if (managed.size === 0) return null;
			const seq = resolveSequence(layerSequence(canvas), layers);
			const base = new Set(seq.base);
			return {
				show: (path) => {
					const steps = slideSteps(path, revealOf, seq.reveal);
					api.present(canvas, presentedVisibility(api.layers(canvas), managed, shownAt(steps, steps.length - 1), base), fadeMs());
				},
				end: () => api.present(canvas, null, fadeMs()),
			};
		};

		const showLayers = (canvas: CanvasLike, session: Session) => {
			const api = layersHost.api;
			const seq = session.sequence;
			if (!api || !seq) return;
			const step = seq.steps[session.index];
			if (!step) return;
			const layers = api.layers(canvas);
			// Every layer is managed: shown as a base layer or by a step, else hidden.
			const all = new Set(layers.map((l) => l.id));
			api.present(canvas, presentedVisibility(layers, all, shownAt(seq.steps, session.index), new Set(seq.base)), fadeMs());
			if (step.camera === "layer") frameLayers(canvas, new Set(step.layers));
			else if (step.camera === "canvas") frameLayers(canvas, new Set([...seq.base, ...seq.steps.flatMap((s) => s.layers)]));
			session.counterEl.setText(`${session.index + 1} / ${seq.steps.length}`);
			ctx.events.emit("layer-presentation-step", canvas, session.index, step.layers);
		};

		const show = (canvas: CanvasLike, session: Session) => {
			if (session.kind === "layers") {
				showLayers(canvas, session);
				return;
			}
			const id = session.history[session.history.length - 1]!;
			const node = canvas.nodes.get(id);
			if (!node) return;
			canvas.deselectAll();
			const b = node.getBBox();
			canvas.zoomToBbox({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
			session.revealer?.show(session.history);
			const order = slideOrder(edgesOf(ctx, canvas), session.history[0]!);
			const index = order.indexOf(id);
			session.counterEl.setText(`${index + 1} / ${order.length}`);
			ctx.events.emit("presentation-slide-changed", canvas, node, index);
		};

		const exit = (canvas: CanvasLike) => {
			const session = sessions.get(canvas);
			if (!session) return;
			sessions.delete(canvas);
			session.cleanup();
			canvas.setReadonly(session.wasReadonly);
			// The layers as they were before: the presentation never saved what it showed.
			if (session.kind === "layers") {
				layersHost.api?.present(canvas, null, fadeMs());
				ctx.events.emit("layer-presentation-ended", canvas);
				return;
			}
			session.revealer?.end();
			const last = session.history[session.history.length - 1];
			// Remember where we stopped, without an undo step.
			if (last && ctx.data.isWritable(canvas)) {
				try {
					const presentation = { ...ctx.data.root(canvas).get().presentation, last };
					ctx.data.root(canvas).set({ presentation }, { history: false });
				} catch (error) {
					logError("[overpowered-canvas] could not store the last slide", error);
				}
			}
			ctx.events.emit("presentation-ended", canvas);
		};

		/** Another presentation, a walk or the frames presentation already runs on this canvas. */
		const busy = (canvas: CanvasLike) => sessions.has(canvas) || walker.walking(canvas) || canvas.wrapperEl.hasClass("opc-frames-presenting");

		/**
		 * What every presentation of this module shares: the presenter's bar (‹ counter › ✕, for touch
		 * screens; a tap on the counter folds it to the counter alone), the keys, full screen and
		 * read-only. Returns the session, already registered.
		 */
		const open = (canvas: CanvasLike, fields: Pick<Session, "kind" | "history" | "index" | "sequence" | "revealer">): Session => {
			const wrapper = canvas.wrapperEl;
			const navEl = wrapper.createDiv({ cls: "opc-presentation-nav", attr: { dir: "ltr" } });
			navEl.toggleClass("is-minimized", ctx.settings.navMinimized);
			const navButton = (icon: string, label: string, run: () => void) => {
				const btn = navEl.createEl("button", { cls: "clickable-icon opc-presentation-nav-button", attr: { "aria-label": label } });
				setIcon(btn, icon);
				btn.addEventListener("pointerdown", (e) => e.stopPropagation());
				btn.addEventListener("click", (e) => {
					e.stopPropagation();
					run();
				});
				return btn;
			};
			const layered = fields.kind === "layers";
			navButton("chevron-left", ctx.t(layered ? "presentation.layers.previous" : "presentation.previous"), () => step(canvas, -1));
			const counterEl = navEl.createEl("button", { cls: "opc-presentation-counter", attr: { "aria-live": "polite", "aria-label": ctx.t("presentation.counterToggle") } });
			setTooltip(counterEl, ctx.t("presentation.counterToggle"), { placement: "top" });
			counterEl.addEventListener("pointerdown", (e) => e.stopPropagation());
			counterEl.addEventListener("click", (e) => {
				e.stopPropagation();
				const minimized = !navEl.hasClass("is-minimized");
				navEl.toggleClass("is-minimized", minimized);
				void ctx.updateSettings({ navMinimized: minimized });
			});
			navButton("chevron-right", ctx.t(layered ? "presentation.layers.next" : "presentation.next"), () => step(canvas, 1));
			navButton("x", ctx.t("presentation.end"), () => exit(canvas));
			const onKey = (evt: KeyboardEvent) => {
				const s = sessions.get(canvas);
				if (!s) return;
				const action = ctx.shortcutOf(evt, ["slides.next", "slides.previous", "slides.end", "slides.first", "slides.last"] as const);
				if (action === "slides.next") step(canvas, 1);
				else if (action === "slides.previous") step(canvas, -1);
				else if (action === "slides.end") exit(canvas);
				else if (action === "slides.first") {
					s.history = s.history.slice(0, 1);
					s.index = 0;
					show(canvas, s);
				} else if (action === "slides.last" && s.kind === "layers" && s.sequence) {
					s.index = s.sequence.steps.length - 1;
					show(canvas, s);
				} else return;
				evt.preventDefault();
				evt.stopPropagation();
			};
			const win = wrapper.win;
			win.addEventListener("keydown", onKey, true);
			const onFullscreen = () => {
				if (!wrapper.doc.fullscreenElement && sessions.has(canvas)) exit(canvas);
			};
			let fullscreen = false;
			if (ctx.settings.fullscreen && wrapper.doc.fullscreenEnabled) {
				fullscreen = true;
				void canvas.view.containerEl.requestFullscreen().catch(() => (fullscreen = false));
				wrapper.doc.addEventListener("fullscreenchange", onFullscreen);
			}
			wrapper.addClass("opc-presenting");
			const session: Session = {
				...fields,
				wasReadonly: canvas.readonly,
				counterEl,
				cleanup: () => {
					win.removeEventListener("keydown", onKey, true);
					wrapper.doc.removeEventListener("fullscreenchange", onFullscreen);
					if (fullscreen && wrapper.doc.fullscreenElement) void wrapper.doc.exitFullscreen().catch(() => {});
					wrapper.removeClass("opc-presenting");
					navEl.remove();
				},
			};
			sessions.set(canvas, session);
			canvas.setReadonly(true);
			// Fullscreen changes the size: wait a frame before zooming.
			window.setTimeout(() => sessions.get(canvas) === session && show(canvas, session), fullscreen ? 250 : 0);
			return session;
		};

		const start = (canvas: CanvasLike, from: "start" | "last" | "selection") => {
			if (busy(canvas)) return;
			const root = ctx.data.root(canvas).get().presentation;
			const id = from === "selection" ? selectedNodes(canvas)[0]?.id : from === "last" ? (root?.last ?? root?.start) : root?.start;
			const node = id ? canvas.nodes.get(id) : undefined;
			if (!node) {
				new Notice(ctx.t("presentation.noStart"));
				return;
			}
			open(canvas, { kind: "edges", history: [node.id], index: 0, sequence: null, revealer: revealerFor(canvas, [...canvas.nodes.keys()]) });
			ctx.events.emit("presentation-started", canvas, node);
		};

		const startLayers = (canvas: CanvasLike) => {
			if (busy(canvas)) return;
			const api = layersHost.api;
			if (!api) {
				new Notice(ctx.t("presentation.layers.needsLayers"));
				return;
			}
			const layers = api.layers(canvas);
			const sequence = resolveSequence(layerSequence(canvas), layers);
			if (layers.length < 2 || sequence.steps.length === 0) {
				new Notice(ctx.t(layers.length < 2 ? "presentation.layers.tooFew" : "presentation.layers.noStepsNotice"));
				return;
			}
			toc.close(canvas);
			canvas.deselectAll();
			open(canvas, { kind: "layers", history: [], index: 0, sequence, revealer: null });
			ctx.events.emit("layer-presentation-started", canvas);
		};

		const step = (canvas: CanvasLike, delta: 1 | -1) => {
			const session = sessions.get(canvas);
			if (!session) return;
			if (session.kind === "layers") {
				const next = session.index + delta;
				if (next < 0 || next >= (session.sequence?.steps.length ?? 0)) return;
				session.index = next;
			} else if (delta === 1) {
				const next = nextSlide(edgesOf(ctx, canvas), session.history);
				if (!next) return;
				session.history.push(next);
			} else {
				if (session.history.length <= 1) return;
				session.history.pop();
			}
			show(canvas, session);
		};

		// The sequence editor and the Layers panel's part in it.
		const writeSequence = (canvas: CanvasLike, next: LayerSequence | undefined) =>
			mutate(ctx, canvas, () => ctx.data.root(canvas).set({ presentation: { ...ctx.data.root(canvas).get().presentation, layers: next } }));
		const editSequence = (canvas: CanvasLike) => {
			const api = layersHost.api;
			if (!api) {
				new Notice(ctx.t("presentation.layers.needsLayers"));
				return;
			}
			new LayerSequenceModal(ctx.app, ctx.t, {
				layers: () => layersHost.api?.layers(canvas) ?? [],
				read: () => layerSequence(canvas),
				write: (next) => writeSequence(canvas, next),
				editable: () => !canvas.readonly,
				start: () => startLayers(canvas),
			}).open();
		};
		layerPresentationHost.api = {
			start: startLayers,
			edit: editSequence,
			stepOf: (canvas, layerId) => {
				const api = layersHost.api;
				if (!api) return 0;
				const seq = resolveSequence(layerSequence(canvas), api.layers(canvas));
				return seq.implicit ? 0 : seq.steps.findIndex((s) => s.layers.includes(layerId)) + 1;
			},
			isBase: (canvas, layerId) => layerSequence(canvas)?.base?.includes(layerId) ?? false,
			toggleStep: (canvas, layerId) => void writeSequence(canvas, toggleStepIn(layerSequence(canvas), layerId)),
			toggleBase: (canvas, layerId) => void writeSequence(canvas, toggleBaseIn(layerSequence(canvas), layerId)),
			presenting: (canvas) => sessions.has(canvas),
			revealer: revealerFor,
		};
		ctx.register(() => (layerPresentationHost.api = null));

		ctx.register(() => {
			for (const canvas of [...sessions.keys()]) exit(canvas);
		});
		ctx.onCanvas((canvas) => () => exit(canvas));

		const setStart = (canvas: CanvasLike, node: CanvasNodeLike) =>
			mutate(ctx, canvas, () => ctx.data.root(canvas).set({ presentation: { ...ctx.data.root(canvas).get().presentation, start: node.id } }));

		const command = (id: string, name: string, icon: string, can: (c: CanvasLike) => boolean, run: (c: CanvasLike) => void) =>
			ctx.addCommand({
				id,
				name,
				icon,
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					if (!canvas || !can(canvas)) return false;
					if (!checking) run(canvas);
					return true;
				},
			});
		command("start", ctx.t("presentation.start"), "presentation", (c) => !sessions.has(c), (c) => start(c, "start"));
		command("continue", ctx.t("presentation.continue"), "play", (c) => !sessions.has(c), (c) => start(c, "last"));
		command("start-here", ctx.t("presentation.startHere"), "play-circle", (c) => !sessions.has(c) && selectedNodes(c).length === 1, (c) => start(c, "selection"));
		const layered = (c: CanvasLike) => (layersHost.api?.layers(c).length ?? 0) > 1;
		command("layers-start", ctx.t("presentation.layers.start"), "layers", (c) => !busy(c) && layered(c), startLayers);
		command("layers-edit", ctx.t("presentation.layers.edit"), "list-ordered", (c) => !sessions.has(c) && !!layersHost.api, editSequence);
		command("next", ctx.t("presentation.next"), "arrow-right", (c) => sessions.has(c), (c) => step(c, 1));
		command("previous", ctx.t("presentation.previous"), "arrow-left", (c) => sessions.has(c), (c) => step(c, -1));
		command("end", ctx.t("presentation.end"), "x", (c) => sessions.has(c), exit);
		const idle = (c: CanvasLike) => !sessions.has(c) && !walker.walking(c);
		command("walk", ctx.t("presentation.walk.start"), "route", idle, (c) => startWalk(c));
		command("walk-end", ctx.t("presentation.walk.end"), "x", walker.walking, walker.stop);
		command("walk-columns", ctx.t("presentation.walk.columns"), "columns-3", (c) => !sessions.has(c), (c) => startWalk(c, undefined, true));
		command("toc", ctx.t("presentation.toc.open"), "layout-grid", (c) => !sessions.has(c), (c) => toc.toggle(c));
		command("zoom-grid", ctx.t("presentation.zoomGrid.open"), "layout-panel-top", (c) => !sessions.has(c), (c) => toc.toggleZoom(c));
		command("toc-lock", ctx.t("presentation.toc.lockCommand"), "lock", (c) => toc.isOpen(c) && !c.readonly, (c) => toc.toggleLock(c));
		// The column view from the side bar too (also in the command palette). While it is open the
		// side bar is hidden; its own × closes it.
		ctx.onCanvas((canvas) => {
			const controls = canvas.wrapperEl.querySelector(".canvas-controls");
			const group = controls?.createDiv({ cls: "canvas-control-group mod-raised opc-columns-control" });
			const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": ctx.t("presentation.walk.columns"), "data-tooltip-position": "left" } });
			if (item) {
				setIcon(item, "columns-3");
				setTooltip(item, ctx.t("presentation.walk.columns"), { placement: "left" });
				item.addEventListener("click", () => {
					if (!sessions.has(canvas) && !walker.walking(canvas)) startWalk(canvas, undefined, true);
				});
			}
			return () => group?.remove();
		});
		ctx.onCanvas((canvas) => {
			const controls = canvas.wrapperEl.querySelector(".canvas-controls");
			const group = controls?.createDiv({ cls: "canvas-control-group mod-raised opc-toc-control" });
			const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": ctx.t("presentation.toc.open"), "data-tooltip-position": "left" } });
			if (item) {
				setIcon(item, "layout-grid");
				setTooltip(item, ctx.t("presentation.toc.open"), { placement: "left" });
				item.addEventListener("click", () => {
					if (!sessions.has(canvas)) toc.toggle(canvas);
				});
			}
			// Session 10: the zoom grid, right under the grid.
			const zoomItem = group?.createDiv({ cls: "canvas-control-item opc-zoom-grid-control", attr: { "aria-label": ctx.t("presentation.zoomGrid.open"), "data-tooltip-position": "left" } });
			if (zoomItem) {
				setIcon(zoomItem, "layout-panel-top");
				setTooltip(zoomItem, ctx.t("presentation.zoomGrid.open"), { placement: "left" });
				zoomItem.addEventListener("click", () => {
					if (!sessions.has(canvas)) toc.toggleZoom(canvas);
				});
			}
			return () => group?.remove();
		});
		command("set-start", ctx.t("presentation.setStart"), "flag", (c) => !c.readonly && selectedNodes(c).length === 1, (c) => setStart(c, selectedNodes(c)[0]!));
		command("set-edge-order", ctx.t("presentation.edgeOrder"), "list-ordered", (c) => !c.readonly && selectedEdges(c).length === 1, (c) => promptOrder(c, selectedEdges(c)[0]!));

		const promptOrder = (canvas: CanvasLike, edge: import("../../internals/types").CanvasEdgeLike) =>
			new NumberPromptModal(ctx.app, ctx.t, { title: ctx.t("presentation.edgeOrder"), help: ctx.t("presentation.edgeOrderHelp"), value: ctx.data.edge(edge).get().order, step: 1 }, (value) =>
				mutate(ctx, canvas, () => ctx.data.edge(edge).set({ order: value })),
			).open();

		/** "Show layers at this slide": the layers a presentation along edges or frames reveals here. */
		const toggleReveal = (node: CanvasNodeLike, layerId: string) => {
			const now = ctx.data.node(node).get().revealLayers ?? [];
			const next = now.includes(layerId) ? now.filter((l) => l !== layerId) : [...now, layerId];
			mutate(ctx, node.canvas, () => ctx.data.node(node).set({ revealLayers: next.length ? next : undefined }));
		};
		const addRevealItem = (menu: Menu, node: CanvasNodeLike) => {
			const layers = [...(layersHost.api?.layers(node.canvas) ?? [])].reverse();
			const now = new Set(ctx.data.node(node).get().revealLayers ?? []);
			menu.addItem((item) => {
				item.setSection("canvas").setTitle(ctx.t("presentation.layers.revealHere")).setIcon("layers");
				const sub = submenuOf(item);
				if (sub) for (const l of layers) sub.addItem((i) => i.setTitle(l.name).setChecked(now.has(l.id)).onClick(() => toggleReveal(node, l.id)));
				else
					item.onClick(() =>
						new ChoiceModal(ctx.app, ctx.t("presentation.layers.revealHere"), layers.map((l) => ({ id: l.id, label: l.name, icon: "layers", active: now.has(l.id) })), (id) => toggleReveal(node, id)).open(),
					);
			});
		};
		ctx.onNodeMenu((menu, node) => {
			if (idle(node.canvas)) menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("presentation.walk.fromHere")).setIcon("route").onClick(() => startWalk(node.canvas, node)));
			if (node.canvas.readonly) return;
			const isStart = ctx.data.root(node.canvas).get().presentation?.start === node.id;
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("presentation.setStart")).setIcon("flag").setChecked(isStart).onClick(() => setStart(node.canvas, node)));
			if (layered(node.canvas)) addRevealItem(menu, node);
		});
		ctx.onEdgeMenu((menu, edge) => {
			if (!edge.canvas.readonly) menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("presentation.edgeOrder")).setIcon("list-ordered").onClick(() => promptOrder(edge.canvas, edge)));
		});

		// Clicking a slide's label hides or shows its frame (the border stays as set until then).
		const toggleFrame = (node: CanvasNodeLike) => {
			const canvas = node.canvas;
			if (canvas.readonly || sessions.has(canvas)) return;
			const hidden = ctx.data.node(node).get().border === "none";
			mutate(ctx, canvas, () => ctx.data.node(node).set({ border: hidden ? undefined : "none" }));
		};
		const wired = new WeakSet<HTMLElement>();
		const wireLabel = (node: CanvasNodeLike) => {
			const label = node.labelEl;
			if (!label || wired.has(label)) return;
			wired.add(label);
			let down: { x: number; y: number; id: number } | null = null;
			let timer = 0;
			label.addEventListener("pointerdown", (evt) => {
				down = evt.button === 0 && evt.isPrimary ? { x: evt.clientX, y: evt.clientY, id: evt.pointerId } : null;
			});
			label.addEventListener("pointerup", (evt) => {
				const d = down;
				down = null;
				if (!d || d.id !== evt.pointerId || Math.hypot(evt.clientX - d.x, evt.clientY - d.y) > SLIDE_CLICK_MOVE) return;
				if (label.getAttr("contenteditable") === "true" || !node.nodeEl.hasAttribute("data-opc-slide")) return;
				window.clearTimeout(timer);
				timer = window.setTimeout(() => toggleFrame(node), SLIDE_CLICK_DELAY);
			});
			label.addEventListener("dblclick", () => window.clearTimeout(timer));
		};

		// Start slide badge and slide marker on the node.
		ctx.decorateNodes({
			apply: (node, extra) => {
				node.nodeEl.toggleClass("opc-start-slide", ctx.data.root(node.canvas).get().presentation?.start === node.id);
				const slide = isSlide(node, extra);
				node.nodeEl.toggleAttribute("data-opc-slide", slide);
				if (slide) wireLabel(node);
				if (node.labelEl) node.labelEl.title = slide ? ctx.t("presentation.frameToggle") : "";
			},
			clear: (node) => {
				node.nodeEl.removeClass("opc-start-slide");
				node.nodeEl.removeAttribute("data-opc-slide");
				if (node.labelEl) node.labelEl.title = "";
			},
		});
		ctx.on("root-extra-change", (canvas) => canvas.nodes.forEach((n) => n.nodeEl.toggleClass("opc-start-slide", ctx.data.root(canvas).get().presentation?.start === n.id)));

		// "Add slide": a group with consistent dimensions.
		const addSlide = (canvas: CanvasLike, pos: { x: number; y: number }, centered: boolean) =>
			mutate(ctx, canvas, () => {
				const count = [...canvas.nodes.values()].filter((n) => isSlide(n, ctx.data.node(n).get())).length;
				canvas.deselectAll();
				const slide = canvas.createGroupNode({
					pos,
					size: { width: ctx.settings.slideWidth, height: ctx.settings.slideHeight },
					...(centered ? { position: "center" } : {}),
					label: ctx.t("presentation.slideLabel", { n: count + 1 }),
					save: false,
					focus: false,
				});
				ctx.data.node(slide).set({ slide: true });
			});
		// The column view's card size, from the keyboard or the command palette (a tablet has no settings at hand).
		ctx.addCommand({
			id: "columns-actual-size",
			name: ctx.t("presentation.columnActualSize.toggle"),
			icon: "scan",
			callback: () => void ctx.updateSettings({ columnActualSize: !ctx.settings.columnActualSize }),
		});
		ctx.addCommand({
			id: "columns-vertical",
			name: ctx.t("presentation.columnVertical.toggle"),
			icon: "rows-3",
			callback: () => void ctx.updateSettings({ columnVertical: !ctx.settings.columnVertical }),
		});
		ctx.addCardMenuButton({
			id: "walk",
			icon: "route",
			tooltip: () => ctx.t("presentation.walk.start"),
			order: 111,
			onClick: (canvas) => startWalk(canvas),
		});
		ctx.addCardMenuButton({
			id: "add-slide",
			icon: "presentation",
			tooltip: () => ctx.t("presentation.addSlide"),
			order: 110,
			onClick: (canvas) => addSlide(canvas, canvas.posCenter(), true),
			drag: { size: () => ({ width: ctx.settings.slideWidth, height: ctx.settings.slideHeight }), drop: (canvas, pos) => addSlide(canvas, pos, false) },
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("presentation.slideSize.name"))
			.setDesc(ctx.t("presentation.slideSize.desc"))
			.addText((t) => {
				t.inputEl.type = "number";
				t.setValue(String(ctx.settings.slideWidth)).onChange((v) => Number(v) > 0 && ctx.updateSettings({ slideWidth: Number(v) }));
			})
			.addText((t) => {
				t.inputEl.type = "number";
				t.setValue(String(ctx.settings.slideHeight)).onChange((v) => Number(v) > 0 && ctx.updateSettings({ slideHeight: Number(v) }));
			});
		new Setting(el)
			.setName(ctx.t("presentation.fullscreen.name"))
			.addToggle((t) => t.setValue(ctx.settings.fullscreen).onChange((v) => ctx.updateSettings({ fullscreen: v })));
		new Setting(el)
			.setName(ctx.t("presentation.layerFade.name"))
			.setDesc(ctx.t("presentation.layerFade.desc"))
			.addSlider((s) => s.setLimits(0, 1500, 50).setDynamicTooltip().setValue(ctx.settings.layerFade).onChange((v) => ctx.updateSettings({ layerFade: v })));
		new Setting(el)
			.setName(ctx.t("presentation.walkKeys.name"))
			.setDesc(ctx.t("presentation.walkKeys.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ tree: ctx.t("presentation.walkKeys.tree"), layout: ctx.t("presentation.walkKeys.layout") })
					.setValue(ctx.settings.walkKeys)
					.onChange((v) => ctx.updateSettings({ walkKeys: v as WalkKeys })),
			);
		new Setting(el)
			.setName(ctx.t("presentation.walkTapZones.name"))
			.setDesc(ctx.t("presentation.walkTapZones.desc"))
			.addToggle((t) => t.setValue(ctx.settings.walkTapZones).onChange((v) => ctx.updateSettings({ walkTapZones: v })));
		new Setting(el)
			.setName(ctx.t("presentation.walkHints.name"))
			.setDesc(ctx.t("presentation.walkHints.desc"))
			.addToggle((t) => t.setValue(ctx.settings.walkHints).onChange((v) => ctx.updateSettings({ walkHints: v })));
		// The column view and the table of contents each under a heading of their own.
		new Setting(el).setName(ctx.t("presentation.section.columns")).setHeading();
		new Setting(el)
			.setName(ctx.t("presentation.columnFontSize.name"))
			.setDesc(ctx.t("presentation.columnFontSize.desc"))
			.addText((t) => {
				t.inputEl.type = "number";
				t.setPlaceholder(ctx.t("presentation.columnFontSize.auto"))
					.setValue(ctx.settings.columnFontSize ? String(ctx.settings.columnFontSize) : "")
					.onChange((v) => {
						const n = Number(v);
						if (!v.trim()) void ctx.updateSettings({ columnFontSize: 0 });
						else if (n >= 8 && n <= 48) void ctx.updateSettings({ columnFontSize: Math.round(n) });
					});
			});
		new Setting(el)
			.setName(ctx.t("presentation.columnWidth.name"))
			.setDesc(ctx.t("presentation.columnWidth.desc"))
			.addText((t) => {
				t.inputEl.type = "number";
				t.setValue(String(ctx.settings.columnWidth)).onChange((v) => {
					const n = Number(v);
					if (n >= 160 && n <= 1200) void ctx.updateSettings({ columnWidth: Math.round(n) });
				});
			});
		new Setting(el)
			.setName(ctx.t("presentation.columnMaxHeight.name"))
			.setDesc(ctx.t("presentation.columnMaxHeight.desc"))
			.addText((t) => {
				t.inputEl.type = "number";
				t.setPlaceholder(ctx.t("presentation.columnMaxHeight.none"))
					.setValue(ctx.settings.columnMaxHeight ? String(ctx.settings.columnMaxHeight) : "")
					.onChange((v) => {
						const n = Number(v);
						if (!v.trim() || n === 0) void ctx.updateSettings({ columnMaxHeight: 0 });
						else if (n >= 60 && n <= 4000) void ctx.updateSettings({ columnMaxHeight: Math.round(n) });
					});
			});
		new Setting(el)
			.setName(ctx.t("presentation.columnCutGap.name"))
			.setDesc(ctx.t("presentation.columnCutGap.desc"))
			.addSlider((s) =>
				s
					.setLimits(0, 120, 4)
					.setValue(ctx.settings.columnCutGap)
					.setDynamicTooltip()
					.onChange((v) => ctx.updateSettings({ columnCutGap: v })),
			);
		new Setting(el)
			.setName(ctx.t("presentation.columnActualSize.name"))
			.setDesc(ctx.t("presentation.columnActualSize.desc"))
			.addToggle((t) => t.setValue(ctx.settings.columnActualSize).onChange((v) => ctx.updateSettings({ columnActualSize: v })));
		new Setting(el)
			.setName(ctx.t("presentation.columnVertical.name"))
			.setDesc(ctx.t("presentation.columnVertical.desc"))
			.addToggle((t) => t.setValue(ctx.settings.columnVertical).onChange((v) => ctx.updateSettings({ columnVertical: v })));
		for (const key of ["columnBright", "columnGridSign", "columnCells"] as const)
			new Setting(el)
				.setName(ctx.t(`presentation.${key}.name`))
				.setDesc(ctx.t(`presentation.${key}.desc`))
				.addToggle((t) => t.setValue(ctx.settings[key]).onChange((v) => ctx.updateSettings({ [key]: v })));
		new Setting(el)
			.setName(ctx.t("presentation.columnWays.name"))
			.setDesc(ctx.t("presentation.columnWays.desc"))
			.addDropdown((d) => {
				for (const w of COLUMN_WAYS) d.addOption(w, ctx.t(`presentation.columns.way.${w}`));
				d.setValue(ctx.settings.columnWays).onChange((v) => ctx.updateSettings({ columnWays: v as ColumnWay }));
			});
		new Setting(el)
			.setName(ctx.t("presentation.columnSmall.name"))
			.setDesc(ctx.t("presentation.columnSmall.desc"))
			.addSlider((s) => s.setLimits(25, 120, 5).setValue(ctx.settings.columnSmall).setDynamicTooltip().onChange((v) => ctx.updateSettings({ columnSmall: v })));
		new Setting(el).setName(ctx.t("presentation.section.toc")).setHeading();
		new Setting(el)
			.setName(ctx.t("presentation.tocMode.name"))
			.setDesc(ctx.t("presentation.tocMode.desc"))
			.addDropdown((d) =>
				d
					.addOption("free", ctx.t("presentation.tocMode.optFree"))
					.addOption("simple", ctx.t("presentation.tocMode.optSimple"))
					.setValue(ctx.settings.tocMode)
					.onChange((v) => ctx.updateSettings({ tocMode: v === "simple" ? "simple" : "free" })),
			);
		new Setting(el)
			.setName(ctx.t("presentation.tocPerRow.name"))
			.setDesc(ctx.t("presentation.tocPerRow.desc"))
			.addSlider((s) => s.setLimits(1, 12, 1).setValue(ctx.settings.tocPerRow).onChange((v) => ctx.updateSettings({ tocPerRow: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocCellWidth.name"))
			.setDesc(ctx.t("presentation.tocCellWidth.desc"))
			.addText((t) =>
				t.setValue(String(ctx.settings.tocCellWidth)).onChange((v) => {
					const n = Number(v);
					if (n >= 120 && n <= 1200) void ctx.updateSettings({ tocCellWidth: Math.round(n) });
				}),
			);
		new Setting(el)
			.setName(ctx.t("presentation.tocActualSize.name"))
			.setDesc(ctx.t("presentation.tocActualSize.desc"))
			.addToggle((t) => t.setValue(ctx.settings.tocActualSize).onChange((v) => ctx.updateSettings({ tocActualSize: v })));
		// Session 10: the zoom grid.
		new Setting(el).setName(ctx.t("presentation.zoomGrid.heading")).setDesc(ctx.t("presentation.zoomGrid.desc")).setHeading();
		new Setting(el)
			.setName(ctx.t("presentation.zoomGrid.actual"))
			.addToggle((t) => t.setValue(ctx.settings.zoomGridActual).onChange((v) => ctx.updateSettings({ zoomGridActual: v })));
		new Setting(el).setName(ctx.t("presentation.zoomGrid.look")).addDropdown((d) =>
			d
				.addOption("frames", ctx.t("presentation.zoomGrid.frames"))
				.addOption("colors", ctx.t("presentation.zoomGrid.colors"))
				.setValue(ctx.settings.zoomGridLook)
				.onChange((v) => ctx.updateSettings({ zoomGridLook: v === "colors" ? "colors" : "frames" })),
		);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.paint")).addDropdown((d) =>
			d
				.addOption("fill", ctx.t("presentation.zoomGrid.fill"))
				.addOption("text", ctx.t("presentation.zoomGrid.text"))
				.setValue(ctx.settings.zoomGridPaint)
				.onChange((v) => ctx.updateSettings({ zoomGridPaint: v === "text" ? "text" : "fill" })),
		);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.reveal")).setDesc(ctx.t("presentation.zoomGrid.reveal.desc")).addDropdown((d) =>
			d
				.addOption("zoom", ctx.t("presentation.zoomGrid.reveal.zoom"))
				.addOption("icon", ctx.t("presentation.zoomGrid.reveal.icon"))
				.addOption("inline", ctx.t("presentation.zoomGrid.reveal.inline"))
				.setValue(ctx.settings.zoomGridReveal)
				.onChange((v) => ctx.updateSettings({ zoomGridReveal: v === "icon" || v === "inline" ? v : "zoom" })),
		);
		new Setting(el)
			.setName(ctx.t("presentation.zoomGrid.tap"))
			.addToggle((t) => t.setValue(ctx.settings.zoomGridTap).onChange((v) => ctx.updateSettings({ zoomGridTap: v })));
		new Setting(el).setName(ctx.t("presentation.zoomGrid.order")).setDesc(ctx.t("presentation.zoomGrid.order.desc")).addDropdown((d) =>
			d
				.addOption("rows", ctx.t("presentation.zoomGrid.order.rows"))
				.addOption("columns", ctx.t("presentation.zoomGrid.order.columns"))
				.setValue(ctx.settings.zoomGridOrder)
				.onChange((v) => ctx.updateSettings({ zoomGridOrder: v === "columns" ? "columns" : "rows" })),
		);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.per")).addSlider((sl) =>
			sl
				.setLimits(1, 12, 1)
				.setValue(ctx.settings.zoomGridPer)
				.setDynamicTooltip()
				.onChange((v) => ctx.updateSettings({ zoomGridPer: v })),
		);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.when")).setDesc(ctx.t("presentation.zoomGrid.when.info")).addDropdown((d) =>
			d
				.addOption("card", ctx.t("presentation.zoomGrid.when.card"))
				.addOption("all", ctx.t("presentation.zoomGrid.when.all"))
				.setValue(ctx.settings.zoomGridWhen)
				.onChange((v) => ctx.updateSettings({ zoomGridWhen: v === "all" ? "all" : "card" })),
		);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.threshold")).addSlider((sl) =>
			sl
				.setLimits(ZG_LIMITS.threshold[0], ZG_LIMITS.threshold[1], 0.05)
				.setValue(ctx.settings.zoomGridThreshold)
				.setDynamicTooltip()
				.onChange((v) => ctx.updateSettings({ zoomGridThreshold: v })),
		);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.subSize")).setDesc(ctx.t("presentation.zoomGrid.subSize.info")).addDropdown((d) =>
			d
				.addOption("fit", ctx.t("presentation.zoomGrid.subSize.fit"))
				.addOption("real", ctx.t("presentation.zoomGrid.subSize.real"))
				.setValue(ctx.settings.zoomGridSubSize)
				.onChange((v) => ctx.updateSettings({ zoomGridSubSize: v === "real" ? "real" : "fit" })),
		);
		for (const [key, name, info] of [
			["zoomGridTapIn", "presentation.zoomGrid.tapIn.on", "presentation.zoomGrid.tapIn.info"],
			["zoomGridTable", "presentation.zoomGrid.table.on", "presentation.zoomGrid.table.info"],
		] as const)
			new Setting(el)
				.setName(ctx.t(name))
				.setDesc(ctx.t(info))
				.addToggle((t) => t.setValue(ctx.settings[key]).onChange((v) => ctx.updateSettings({ [key]: v })));
		for (const [key, limits, name] of [
			["zoomGridLine", ZG_LIMITS.line, "presentation.zoomGrid.line"],
			["zoomGridGroupLine", ZG_LIMITS.groupLine, "presentation.zoomGrid.groupLine"],
		] as const)
			new Setting(el).setName(ctx.t(name)).addSlider((sl) =>
				sl
					.setLimits(limits[0], limits[1], 1)
					.setValue(ctx.settings[key])
					.setDynamicTooltip()
					.onChange((v) => ctx.updateSettings({ [key]: v })),
			);
		new Setting(el).setName(ctx.t("presentation.zoomGrid.lineStyle")).addDropdown((d) => {
			for (const style of ZG_LINE_STYLES) d.addOption(style, ctx.t(`presentation.zoomGrid.line.${style}`));
			d.setValue(ctx.settings.zoomGridLineStyle).onChange((v) => ctx.updateSettings({ zoomGridLineStyle: ZG_LINE_STYLES.find((x) => x === v) ?? "solid" }));
		});
		new Setting(el)
			.setName(ctx.t("presentation.tocLassoMenu.name"))
			.setDesc(ctx.t("presentation.tocLassoMenu.desc"))
			.addToggle((t) => t.setValue(ctx.settings.tocLassoMenu).onChange((v) => ctx.updateSettings({ tocLassoMenu: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocOpenSize.name"))
			.setDesc(ctx.t("presentation.tocOpenSize.desc"))
			.addSlider((s) => s.setLimits(16, 72, 2).setValue(ctx.settings.tocOpenSize).setDynamicTooltip().onChange((v) => ctx.updateSettings({ tocOpenSize: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocRememberView.name"))
			.setDesc(ctx.t("presentation.tocRememberView.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.tocRememberView).onChange((v) => ctx.updateSettings({ tocRememberView: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocCascade.name"))
			.setDesc(ctx.t("presentation.tocCascade.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.tocCascade).onChange((v) => ctx.updateSettings({ tocCascade: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocCascadeAll.name"))
			.setDesc(ctx.t("presentation.tocCascadeAll.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.tocCascadeAll).onChange((v) => ctx.updateSettings({ tocCascadeAll: v, ...(v ? { tocCascade: true } : {}) })));
		new Setting(el)
			.setName(ctx.t("presentation.tocBranchDim.name"))
			.setDesc(ctx.t("presentation.tocBranchDim.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.tocBranchDim).onChange((v) => ctx.updateSettings({ tocBranchDim: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocBranchNumbers.name"))
			.setDesc(ctx.t("presentation.tocBranchNumbers.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.tocBranchNumbers).onChange((v) => ctx.updateSettings({ tocBranchNumbers: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocCascadeDir.name"))
			.setDesc(ctx.t("presentation.tocCascadeDir.desc"))
			.addDropdown((d) =>
				d
					.addOption("right", ctx.t("presentation.tocCascadeDir.right"))
					.addOption("down", ctx.t("presentation.tocCascadeDir.down"))
					.setValue(ctx.settings.tocCascadeDir)
					.onChange((v) => ctx.updateSettings({ tocCascadeDir: v === "down" ? "down" : "right" })),
			);
		renderFrameSettings(el, ctx);
		new Setting(el).setName(ctx.t("presentation.section.groups")).setHeading();
		new Setting(el)
			.setName(ctx.t("presentation.tocGroupWidth.name"))
			.setDesc(ctx.t("presentation.tocGroupWidth.desc"))
			.addSlider((s) => s.setLimits(1, 32, 1).setValue(ctx.settings.tocGroupWidth).onChange((v) => ctx.updateSettings({ tocGroupWidth: v })));
		new Setting(el)
			.setName(ctx.t("presentation.tocGroupLine.name"))
			.setDesc(ctx.t("presentation.tocGroupLine.desc"))
			.addDropdown((d) => {
				for (const line of TOC_LINES) d.addOption(line, ctx.t(`presentation.toc.line.${line}`));
				d.setValue(ctx.settings.tocGroupLine).onChange((v) => ctx.updateSettings({ tocGroupLine: (TOC_LINES as readonly string[]).includes(v) ? (v as TocLine) : "solid" }));
			});
		new Setting(el)
			.setName(ctx.t("presentation.tocGroupRadius.name"))
			.setDesc(ctx.t("presentation.tocGroupRadius.desc"))
			.addSlider((s) => s.setLimits(0, 48, 1).setValue(ctx.settings.tocGroupRadius).onChange((v) => ctx.updateSettings({ tocGroupRadius: v })));
		// The user's own group colors: each swatch removes itself, the picker adds one.
		const palette = new Setting(el).setName(ctx.t("presentation.tocGroupColors.name")).setDesc(ctx.t("presentation.tocGroupColors.desc"));
		const swatches = palette.controlEl.createDiv({ cls: "opc-toc-palette" });
		const drawSwatches = () => {
			swatches.empty();
			for (const color of ctx.settings.tocGroupColors) {
				const b = swatches.createEl("button", { cls: "opc-toc-palette-swatch", attr: { "aria-label": ctx.t("presentation.tocGroupColors.remove", { color }) } });
				b.setCssProps({ "--opc-swatch": color });
				setTooltip(b, ctx.t("presentation.tocGroupColors.remove", { color }));
				b.addEventListener("click", () => void ctx.updateSettings({ tocGroupColors: ctx.settings.tocGroupColors.filter((c) => c !== color) }).then(drawSwatches));
			}
		};
		drawSwatches();
		palette.addColorPicker((p) =>
			p.setValue("#4dabf7").onChange((v) => {
				const color = v.toLowerCase();
				if (!/^#[0-9a-f]{6}$/.test(color) || ctx.settings.tocGroupColors.includes(color)) return;
				void ctx.updateSettings({ tocGroupColors: [...ctx.settings.tocGroupColors, color].slice(-24) }).then(drawSwatches);
			}),
		);
		renderLevelSettings(el, ctx);
	},
});

/** A color picked in the settings ("#rrggbb"), or "" for the theme's. */
function hexOrEmpty(v: unknown): string {
	return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : "";
}

/** The outline presets by depth, each field kept only when valid (an empty preset stays: it holds a place). */
function sanitizeLevels(v: unknown): TocLevelStyle[] {
	if (!Array.isArray(v)) return [];
	return v.slice(0, 8).map((x) => {
		const r = (typeof x === "object" && x ? x : {}) as Record<string, unknown>;
		const out: TocLevelStyle = {};
		const color = hexOrEmpty(r.color);
		if (color) out.color = color;
		if (typeof r.width === "number" && r.width >= 0.5 && r.width <= 48) out.width = Math.round(r.width);
		if (typeof r.line === "string" && (TOC_LINES as readonly string[]).includes(r.line)) out.line = r.line as TocLine;
		if (typeof r.radius === "number" && r.radius >= 0 && r.radius <= 48) out.radius = Math.round(r.radius);
		return out;
	});
}

type PresentationCtx = ModuleContext<PresentationSettings>;

/** A color row: the picker, and a button back to the theme's color. */
/**
 * Runs a settings change without moving the settings page: picking a color (the system's color
 * window takes the focus and gives it back) must leave the page where it was.
 */
function keepScroll(el: HTMLElement, run: () => unknown): void {
	const page = el.closest<HTMLElement>(".vertical-tab-content, .modal-content");
	const top = page?.scrollTop ?? 0;
	run();
	if (!page) return;
	const back = () => {
		if (Math.abs(page.scrollTop - top) > 1) page.scrollTop = top;
	};
	el.win.requestAnimationFrame(back);
	el.win.setTimeout(back, 250);
}

function colorRow(el: HTMLElement, ctx: PresentationCtx, name: string, desc: string, value: string, set: (hex: string) => void): void {
	new Setting(el)
		.setName(name)
		.setDesc(desc)
		.addColorPicker((p) => p.setValue(value || "#888888").onChange((v) => keepScroll(el, () => set(v.toLowerCase()))))
		.addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip(ctx.t("presentation.tocFrame.theme")).onClick(() => set("")));
}

/** The box around the grid: colors, border, corners, padding and width. */
function renderFrameSettings(el: HTMLElement, ctx: PresentationCtx): void {
	const t = ctx.t;
	colorRow(el, ctx, t("presentation.tocFrameBg.name"), t("presentation.tocFrameBg.desc"), ctx.settings.tocFrameBg, (v) => void ctx.updateSettings({ tocFrameBg: v }));
	colorRow(el, ctx, t("presentation.tocFrameBorder.name"), t("presentation.tocFrameBorder.desc"), ctx.settings.tocFrameBorder, (v) => void ctx.updateSettings({ tocFrameBorder: v }));
	new Setting(el)
		.setName(t("presentation.tocFrameBorderWidth.name"))
		.setDesc(t("presentation.tocFrameBorderWidth.desc"))
		.addSlider((s) => s.setLimits(0, 32, 1).setValue(ctx.settings.tocFrameBorderWidth).setDynamicTooltip().onChange((v) => ctx.updateSettings({ tocFrameBorderWidth: v })));
	new Setting(el)
		.setName(t("presentation.tocFrameRadius.name"))
		.setDesc(t("presentation.tocFrameRadius.desc"))
		.addSlider((s) => s.setLimits(0, 48, 1).setValue(ctx.settings.tocFrameRadius).setDynamicTooltip().onChange((v) => ctx.updateSettings({ tocFrameRadius: v })));
	new Setting(el)
		.setName(t("presentation.tocFramePadding.name"))
		.setDesc(t("presentation.tocFramePadding.desc"))
		.addSlider((s) => s.setLimits(0, 120, 4).setValue(ctx.settings.tocFramePadding).setDynamicTooltip().onChange((v) => ctx.updateSettings({ tocFramePadding: v })));
	new Setting(el)
		.setName(t("presentation.tocFrameMinWidth.name"))
		.setDesc(t("presentation.tocFrameMinWidth.desc"))
		.addText((x) => {
			x.inputEl.type = "number";
			x.setValue(String(ctx.settings.tocFrameMinWidth)).onChange((v) => {
				const n = Number(v);
				if (n >= 120 && n <= 4000) void ctx.updateSettings({ tocFrameMinWidth: Math.round(n) });
			});
		});
	// Ready-made bars and arrows for the grid: each one's look, offered by "Add a bar" / "Add an arrow".
	const presetsEl = el.createDiv();
	const drawPresets = () => {
		presetsEl.empty();
		new Setting(presetsEl)
			.setName(t("presentation.tocSepPresets.name"))
			.setDesc(t("presentation.tocSepPresets.desc"))
			.addButton((b) => b.setButtonText(t("presentation.tocSepPresets.add")).onClick(() => void ctx.updateSettings({ tocSepPresets: [...ctx.settings.tocSepPresets, { width: 3 }] }).then(drawPresets)));
		ctx.settings.tocSepPresets.forEach((p, i) => {
			const put = (patch: TocSeparator) => {
				const list = ctx.settings.tocSepPresets.map((x, j) => (j === i ? { ...x, ...patch } : x));
				void ctx.updateSettings({ tocSepPresets: list });
			};
			new Setting(presetsEl)
				.setName(t("presentation.tocSepPresets.item", { n: i + 1 }))
				.addDropdown((d) => d.addOption("bar", t("presentation.toc.addBar")).addOption("arrow", t("presentation.toc.addArrow")).setValue(p.arrow ? "arrow" : "bar").onChange((v) => put({ arrow: v === "arrow" ? true : undefined })))
				.addDropdown((d) => {
					for (const l of TOC_LINES) d.addOption(l, t(`presentation.toc.line.${l}`));
					d.setValue(p.line ?? "solid").onChange((v) => put({ line: v as TocLine }));
				})
				.addSlider((sl) => sl.setLimits(1, 32, 1).setValue(p.width ?? 3).setDynamicTooltip().onChange((v) => put({ width: v })))
				.addColorPicker((c) => c.setValue(p.color && p.color.startsWith("#") ? p.color : "#888888").onChange((v) => put({ color: v })))
				.addExtraButton((b) =>
					b
						.setIcon("trash")
						.setTooltip(t("presentation.tocSepPresets.remove"))
						.onClick(() => void ctx.updateSettings({ tocSepPresets: ctx.settings.tocSepPresets.filter((_, j) => j !== i) }).then(drawPresets)),
				);
		});
	};
	drawPresets();
}

/**
 * Outline presets by depth: groups, their sub-groups, the sub-groups inside those… A new group
 * gets the preset of its depth; what you change on a group in the grid wins. "+" adds a depth.
 */
function renderLevelSettings(el: HTMLElement, ctx: PresentationCtx): void {
	const t = ctx.t;
	new Setting(el).setName(t("presentation.tocLevels.name")).setDesc(t("presentation.tocLevels.desc")).setHeading();
	const box = el.createDiv({ cls: "opc-toc-levels" });
	const draw = () => {
		box.empty();
		const levels = ctx.settings.tocLevels;
		const set = (i: number, patch: TocLevelStyle) => {
			// The settings as they are now (an earlier change in this row is already in them).
			const next = ctx.settings.tocLevels.map((l) => ({ ...l }));
			const merged: Record<string, unknown> = { ...next[i], ...patch };
			for (const k of Object.keys(merged)) if (merged[k] === undefined || merged[k] === "") delete merged[k];
			next[i] = merged as TocLevelStyle;
			keepScroll(box, () => void ctx.updateSettings({ tocLevels: next }));
		};
		levels.forEach((level, i) => {
			const row = new Setting(box).setName(i === 0 ? t("presentation.tocLevels.groups") : t("presentation.tocLevels.sub", { n: i }));
			row.addColorPicker((p) => p.setValue(level.color ?? "#888888").onChange((v) => set(i, { color: v.toLowerCase() })));
			row.addExtraButton((b) => b.setIcon("circle-dashed").setTooltip(t("presentation.tocLevels.autoColor")).onClick(() => void set(i, { color: undefined })));
			row.addDropdown((d) => {
				d.addOption("", t("presentation.tocLevels.widthDefault"));
				for (const px of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]) d.addOption(String(px), `${px} px`);
				d.setValue(level.width !== undefined ? String(level.width) : "").onChange((v) => set(i, { width: v ? Number(v) : undefined }));
			});
			row.addDropdown((d) => {
				d.addOption("", t("presentation.tocLevels.lineDefault"));
				for (const line of TOC_LINES) d.addOption(line, t(`presentation.toc.line.${line}`));
				d.setValue(level.line ?? "").onChange((v) => set(i, { line: (v || undefined) as TocLine | undefined }));
			});
			row.addDropdown((d) => {
				d.addOption("", t("presentation.tocLevels.radiusDefault"));
				for (const px of [0, 4, 8, 12, 16, 24, 32, 48]) d.addOption(String(px), `${px} px`);
				d.setValue(level.radius !== undefined ? String(level.radius) : "").onChange((v) => set(i, { radius: v ? Number(v) : undefined }));
			});
			if (i === levels.length - 1)
				row.addExtraButton((b) =>
					b
						.setIcon("trash")
						.setTooltip(t("presentation.tocLevels.remove"))
						.onClick(() => void ctx.updateSettings({ tocLevels: levels.slice(0, -1) }).then(draw)),
				);
		});
		if (levels.length < 8)
			new Setting(box).addButton((b) =>
				b
					.setButtonText(levels.length ? t("presentation.tocLevels.addSub") : t("presentation.tocLevels.add"))
					.setIcon("plus")
					.onClick(() => void ctx.updateSettings({ tocLevels: [...levels, {}] }).then(draw)),
			);
	};
	draw();
}
