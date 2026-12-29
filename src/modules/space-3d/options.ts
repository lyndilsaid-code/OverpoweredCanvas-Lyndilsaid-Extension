/** The 3D view's options and the panel that changes them from the view itself (map and rooms). */
import type { I18nKey } from "../../i18n";
import { setIcon } from "obsidian";
import { optionsPanel } from "../../ui/options-panel";
import { SPACE_THEMES, type SpaceTheme } from "./themes";
import { COLUMN_SPLITS, type ColumnSplit } from "./columns";
import { SPACE_LAYOUTS, type SpaceLayout } from "./layout";

/** The map in space, the column view in space, the grid as a model from above, the indented table as buildings, its rooms, its branches going through rooms, a tower of cards in every room, a city of buildings, or furnished rooms. */
export type SpaceMode = "map" | "columns" | "model" | "steps" | "rooms" | "house" | "towers" | "city" | "furnished";
export const SPACE_MODES: readonly SpaceMode[] = ["map", "columns", "model", "steps", "rooms", "house", "towers", "city", "furnished"];
const MODE_ICONS: Record<SpaceMode, string> = { map: "orbit", columns: "columns-3", model: "map", steps: "building", rooms: "door-open", house: "git-fork", towers: "building-2", city: "castle", furnished: "armchair" };
const MODE_LABELS: Record<SpaceMode, I18nKey> = { map: "space.toMap", columns: "space.toColumns", model: "space.toModel", steps: "space.toSteps", rooms: "space.toRooms", house: "space.toHouse", towers: "space.toTowers", city: "space.toCity", furnished: "space.toFurnished" };

export interface SpaceOptions {
	/** Which way the view opens. */
	mode: SpaceMode;
	layout: SpaceLayout;
	autoSpin: boolean;
	/** Width of a card in the view (world units at scale 1). */
	cardWidth: number;
	levelGap: number;
	/** Columns: the levels one below the other instead of side by side. */
	columnsDown: boolean;
	/** Columns: the cards of a column in one row, or in several, one behind the other; and how many cards in each. */
	columnsSplit: ColumnSplit;
	perRow: number;
	/** One finger moves the view and keeps its tilt, instead of turning it. */
	slide: boolean;
	/** Model: seen straight from above instead of a little from the front. */
	modelAbove: boolean;
	/** Table as buildings: children shrink to fit beside their mother, with infinite zoom (else every card keeps its size). */
	stepsFit: boolean;
	/** Which blocks show their text: those near the eye, or every one large enough to read. */
	texts: "near" | "all";
	/** Each face of a block stands for a child (tree layout only). */
	faces: boolean;
	/** The card flown to is also shown whole in a panel, with its links and pictures. */
	reading: boolean;
	/** How much a drag turns, in percent. */
	turnSpeed: number;
	/** Rooms: how fast you walk and go through doors, in percent. */
	walkSpeed: number;
	/** Rooms: the cards on all four walls, or as one grid on the front wall with the doors under it. */
	roomWalls: "four" | "one";
	/** Furnished rooms: walked from inside, right behind their doors or in a building with corridors; or islands seen from above. */
	furnishedAs: "doors" | "library" | "building" | "islands";
	/** Furnished rooms from inside: quiet colors, or full ones. */
	tones: "calm" | "vivid";
	/** Furnished rooms from inside: all children of a card together on one piece, in rows. */
	condensed: boolean;
	theme: SpaceTheme;
	/** The pad of buttons for finding your way. */
	nav: boolean;
}

export const SPACE_DEFAULTS: SpaceOptions = { mode: "map", layout: "tree", autoSpin: false, cardWidth: 220, levelGap: 260, columnsDown: false, columnsSplit: "one", perRow: 3, slide: false, modelAbove: false, stepsFit: true, texts: "near", faces: false, reading: false, turnSpeed: 100, walkSpeed: 100, roomWalls: "four", furnishedAs: "doors", tones: "calm", condensed: false, theme: "mixed", nav: true };
export const SPACE_LIMITS = { cardWidth: [120, 480], levelGap: [120, 800], turnSpeed: [40, 300], walkSpeed: [40, 300], perRow: [2, 8] } as const;

/** Saved options, made whole (pure). Before 26 Dec there was no "tree": it becomes the layout once. */
export function readSpace(raw: unknown): SpaceOptions {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = SPACE_DEFAULTS;
	const num = (k: keyof typeof SPACE_LIMITS) => {
		const v = r[k];
		const [min, max] = SPACE_LIMITS[k];
		return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : d[k];
	};
	const flag = (k: "autoSpin" | "faces" | "reading" | "nav" | "condensed" | "columnsDown" | "modelAbove" | "stepsFit" | "slide") => (typeof r[k] === "boolean" ? (r[k] as boolean) : d[k]);
	const faces = flag("faces");
	const layout = "texts" in r && SPACE_LAYOUTS.includes(r.layout as SpaceLayout) ? (r.layout as SpaceLayout) : d.layout;
	return {
		mode: SPACE_MODES.includes(r.mode as SpaceMode) ? (r.mode as SpaceMode) : "map",
		layout: faces ? "tree" : layout,
		autoSpin: flag("autoSpin"),
		cardWidth: num("cardWidth"),
		levelGap: num("levelGap"),
		columnsDown: flag("columnsDown"),
		columnsSplit: COLUMN_SPLITS.includes(r.columnsSplit as ColumnSplit) ? (r.columnsSplit as ColumnSplit) : d.columnsSplit,
		perRow: num("perRow"),
		slide: flag("slide"),
		modelAbove: flag("modelAbove"),
		stepsFit: flag("stepsFit"),
		texts: r.texts === "all" ? "all" : "near",
		faces,
		reading: flag("reading"),
		turnSpeed: num("turnSpeed"),
		walkSpeed: num("walkSpeed"),
		roomWalls: r.roomWalls === "one" ? "one" : "four",
		furnishedAs: r.furnishedAs === "library" || r.furnishedAs === "building" || r.furnishedAs === "islands" ? r.furnishedAs : "doors",
		tones: r.tones === "vivid" ? "vivid" : "calm",
		condensed: flag("condensed"),
		theme: SPACE_THEMES.includes(r.theme as SpaceTheme) ? (r.theme as SpaceTheme) : "mixed",
		nav: flag("nav"),
	};
}

const LAYOUT_ICONS: Record<SpaceLayout, string> = { tree: "trees", close: "shrink", cone: "cone", sphere: "orbit" };

const ROOM_WALLS = [
	{ id: "four", icon: "square", label: "space.walls.four" },
	{ id: "one", icon: "layout-grid", label: "space.walls.one" },
] as const;

const FURNISHED = [
	{ id: "doors", icon: "door-closed", label: "space.furnished.doors" },
	{ id: "library", icon: "book-open", label: "space.furnished.library" },
	{ id: "building", icon: "hotel", label: "space.furnished.building" },
	{ id: "islands", icon: "land-plot", label: "space.furnished.islands" },
] as const;
const THEME_ICONS: Record<SpaceTheme, string> = { mixed: "shapes", medieval: "swords", future: "rocket", magic: "wand-sparkles", gardens: "flower-2" };

const COLUMNS = [
	{ id: "across", icon: "columns-3", label: "space.columns.across", down: false },
	{ id: "down", icon: "rows-3", label: "space.columns.down", down: true },
] as const;

const SPLIT_ICONS: Record<ColumnSplit, string> = { one: "square", count: "layers", color: "palette", grid: "layout-grid" };

const MODEL = [
	{ id: "tilted", icon: "box", label: "space.model.tilted", above: false },
	{ id: "above", icon: "square-dashed", label: "space.model.above", above: true },
] as const;

const STEPS = [
	{ id: "fit", icon: "infinity", label: "space.steps.fit", fit: true },
	{ id: "own", icon: "ruler", label: "space.steps.own", fit: false },
] as const;

/** The variants of a mode, as icons beside it: which are on, and what a tap sets. */
function variants(o: SpaceOptions): { id: string; icon: string; label: I18nKey; on: boolean; patch: Partial<SpaceOptions> }[] {
	if (o.mode === "columns") {
		const split = o.columnsSplit !== "one";
		return [
			...COLUMNS.map((c) => ({ id: `columns-${c.id}`, icon: c.icon, label: c.label, on: o.columnsDown === c.down, patch: { columnsDown: c.down } })),
			{ id: "columns-split", icon: "layers", label: "space.columns.split" as const, on: split, patch: { columnsSplit: split ? ("one" as const) : ("count" as const) } },
		];
	}
	if (o.mode === "model" || o.mode === "steps") return MODEL.map((m) => ({ id: `model-${m.id}`, icon: m.icon, label: m.label, on: o.modelAbove === m.above, patch: { modelAbove: m.above } }));
	if (o.mode === "rooms") return ROOM_WALLS.map((w) => ({ id: `walls-${w.id}`, icon: w.icon, label: w.label, on: o.roomWalls === w.id, patch: { roomWalls: w.id } }));
	if (o.mode === "furnished")
		return [
			...FURNISHED.map((f) => ({ id: f.id, icon: f.icon, label: f.label, on: o.furnishedAs === f.id, patch: { furnishedAs: f.id } })),
			...(o.furnishedAs === "islands" ? [] : [{ id: "condensed", icon: "library", label: "space.condensed.on" as const, on: o.condensed, patch: { condensed: !o.condensed } }]),
		];
	if (o.mode !== "map") return [];
	return [
		...SPACE_LAYOUTS.map((l) => ({ id: l, icon: LAYOUT_ICONS[l], label: `space.layout.${l}` as I18nKey, on: o.layout === l, patch: { layout: l, ...(l === "tree" ? {} : { faces: false }) } })),
		{ id: "faces", icon: "boxes", label: "space.faces.kids", on: o.faces, patch: { faces: !o.faces, ...(o.faces ? {} : { layout: "tree" as const }) } },
	];
}

/** The mode on the view's bar: one button that opens the list of all of them, and beside it the variants of this one. */
export class ModePicker {
	private button: HTMLButtonElement;
	private list: HTMLElement;
	private side: HTMLElement;

	constructor(
		parent: HTMLElement,
		private readonly now: SpaceMode,
		private readonly host: { t(key: I18nKey): string; options(): SpaceOptions; set(patch: Partial<SpaceOptions>): void; go(mode: SpaceMode): void },
	) {
		const { t } = host;
		const box = parent.createDiv({ cls: "opc-3d-picker" });
		const label = `${t("space.modes")}: ${t(MODE_LABELS[now])}`;
		this.button = box.createEl("button", { cls: "clickable-icon opc-3d-mode", attr: { "aria-label": label, title: label, "aria-expanded": "false" } });
		setIcon(this.button.createSpan(), MODE_ICONS[now]);
		setIcon(this.button.createSpan({ cls: "opc-3d-mode-open" }), "chevron-down");
		this.button.addEventListener("click", (e) => {
			e.stopPropagation();
			this.open(!this.isOpen);
		});
		this.list = box.createDiv({ cls: "opc-3d-modes", attr: { role: "menu" } });
		for (const m of SPACE_MODES) {
			const b = this.list.createEl("button", { cls: `opc-3d-to-${m}`, attr: { role: "menuitemradio", "aria-checked": String(m === now) } });
			b.toggleClass("is-active", m === now);
			setIcon(b.createSpan(), MODE_ICONS[m]);
			b.createSpan({ text: t(MODE_LABELS[m]) });
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				this.open(false);
				if (m !== now) host.go(m);
			});
		}
		// A tap anywhere else closes the list.
		parent.closest(".opc-3d")?.addEventListener("pointerdown", (e) => !box.contains(e.target as Node) && this.open(false), true);
		this.side = parent.createDiv({ cls: "opc-3d-variants" });
		this.sync();
	}

	get isOpen(): boolean {
		return this.list.hasClass("is-open");
	}

	open(on: boolean): void {
		this.list.toggleClass("is-open", on);
		this.button.setAttribute("aria-expanded", String(on));
	}

	sync(): void {
		// The button just pressed is made anew: the keys go on working in the view.
		if (this.side.contains(this.side.ownerDocument.activeElement)) this.side.closest<HTMLElement>(".opc-3d")?.focus({ preventScroll: true });
		this.side.empty();
		for (const v of variants({ ...this.host.options(), mode: this.now })) {
			const label = this.host.t(v.label);
			const b = this.side.createEl("button", { cls: `clickable-icon opc-3d-variant-${v.id}`, attr: { "aria-label": label, title: label, "aria-pressed": String(v.on) } });
			b.toggleClass("is-active", v.on);
			setIcon(b, v.icon);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				this.host.set(v.patch);
			});
		}
	}
}

export function renderSpacePanel(el: HTMLElement, host: { t(key: I18nKey): string; options(): SpaceOptions; set(patch: Partial<SpaceOptions>): void; close(): void }, rooms = false): void {
	const { t } = host;
	const o = host.options();
	const panel = optionsPanel(el, { title: t("space.options"), closeLabel: t("space.close"), close: () => host.close() });
	const slider = (id: keyof typeof SPACE_LIMITS, key: I18nKey, step: number, unit = "") => {
		const [min, max] = SPACE_LIMITS[id];
		panel.slider({ id, label: t(key), min, max, step, value: o[id], show: (v) => `${v}${unit}`, change: (v) => host.set({ [id]: v }) });
	};
	if (rooms) {
		// The rooms have no blocks: where the cards hang, how you move, and how large they are.
		panel.title(t("space.walls"));
		panel.choices(ROOM_WALLS.map((w) => ({ id: `walls-${w.id}`, icon: w.icon, label: t(w.label), on: o.roomWalls === w.id, run: () => host.set({ roomWalls: w.id }) })));
		panel.title(t("space.moving"));
		slider("turnSpeed", "space.turnSpeed", 10, "%");
		slider("walkSpeed", "space.walkSpeed", 10, "%");
		panel.title(t("space.sizes"));
		slider("cardWidth", "space.cardWidth", 10);
		panel.done();
		return;
	}
	if (o.mode === "map") {
		panel.title(t("space.layout"));
		// One child per face needs the tree: its branches leave where the faces look.
		panel.choices(SPACE_LAYOUTS.map((l) => ({ id: `layout-${l}`, icon: LAYOUT_ICONS[l], label: t(`space.layout.${l}`), on: o.layout === l, run: () => host.set({ layout: l, ...(l === "tree" ? {} : { faces: false }) }) })));
		panel.title(t("space.faces"));
		panel.choices([
			{ id: "faces-same", icon: "box", label: t("space.faces.same"), on: !o.faces, run: () => host.set({ faces: false }) },
			{ id: "faces-kids", icon: "boxes", label: t("space.faces.kids"), on: o.faces, run: () => host.set({ faces: true, layout: "tree" }) },
		]);
	}
	if (o.mode === "columns") {
		panel.title(t("space.columns"));
		panel.choices(COLUMNS.map((c) => ({ id: `columns-${c.id}`, icon: c.icon, label: t(c.label), on: o.columnsDown === c.down, run: () => host.set({ columnsDown: c.down }) })));
		panel.title(t("space.columns.split"), t("space.columns.split.info"));
		panel.choices(COLUMN_SPLITS.map((s) => ({ id: `split-${s}`, icon: SPLIT_ICONS[s], label: t(`space.columns.split.${s}`), on: o.columnsSplit === s, run: () => host.set({ columnsSplit: s }) })));
		if (o.columnsSplit !== "one") slider("perRow", "space.columns.perRow", 1);
	}
	if (o.mode === "steps") {
		panel.title(t("space.steps"));
		panel.choices(STEPS.map((s) => ({ id: `steps-${s.id}`, icon: s.icon, label: t(s.label), on: o.stepsFit === s.fit, run: () => host.set({ stepsFit: s.fit }) })));
	}
	if (o.mode === "model" || o.mode === "steps") {
		panel.title(t("space.model"));
		panel.choices(MODEL.map((m) => ({ id: `model-${m.id}`, icon: m.icon, label: t(m.label), on: o.modelAbove === m.above, run: () => host.set({ modelAbove: m.above }) })));
	}
	const inside = o.mode === "furnished" && o.furnishedAs !== "islands";
	if (o.mode === "furnished") {
		panel.title(t("space.furnished"));
		panel.choices(FURNISHED.map((f) => ({ id: `furnished-${f.id}`, icon: f.icon, label: t(f.label), on: o.furnishedAs === f.id, run: () => host.set({ furnishedAs: f.id }) })));
	}
	if (inside) {
		panel.title(t("space.condensed"));
		panel.choices([
			{ id: "condensed-off", icon: "armchair", label: t("space.condensed.off"), on: !o.condensed, run: () => host.set({ condensed: false }) },
			{ id: "condensed-on", icon: "library", label: t("space.condensed.on"), on: o.condensed, run: () => host.set({ condensed: true }) },
		]);
		panel.title(t("space.tones"));
		panel.choices([
			{ id: "tones-calm", icon: "cloud", label: t("space.tones.calm"), on: o.tones === "calm", run: () => host.set({ tones: "calm" }) },
			{ id: "tones-vivid", icon: "palette", label: t("space.tones.vivid"), on: o.tones === "vivid", run: () => host.set({ tones: "vivid" }) },
		]);
		panel.title(t("space.theme"));
		panel.choices(SPACE_THEMES.map((x) => ({ id: `theme-${x}`, icon: THEME_ICONS[x], label: t(`space.theme.${x}`), on: o.theme === x, run: () => host.set({ theme: x }) })));
	}
	panel.title(t("space.texts"), t("space.texts.info"));
	panel.choices([
		{ id: "texts-near", icon: "scan-text", label: t("space.texts.near"), on: o.texts === "near", run: () => host.set({ texts: "near" }) },
		{ id: "texts-all", icon: "text", label: t("space.texts.all"), on: o.texts === "all", run: () => host.set({ texts: "all" }) },
	]);
	panel.title(t("space.reading"));
	panel.choices([
		{ id: "reading-on", icon: "panel-left-open", label: t("space.reading.on"), on: o.reading, run: () => host.set({ reading: true }) },
		{ id: "reading-off", icon: "panel-left-close", label: t("space.reading.off"), on: !o.reading, run: () => host.set({ reading: false }) },
	]);
	panel.title(t("space.moving"));
	slider("turnSpeed", "space.turnSpeed", 10, "%");
	if (inside) slider("walkSpeed", "space.walkSpeed", 10, "%");
	panel.title(t("space.sizes"));
	slider("cardWidth", "space.cardWidth", 10);
	if (["map", "columns", "house"].includes(o.mode)) slider("levelGap", "space.levelGap", 10);
	panel.done();
}
