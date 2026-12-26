/** The 3D view's options and the panel that changes them from the view itself (map and rooms). */
import type { I18nKey } from "../../i18n";
import { setIcon } from "obsidian";
import { optionsPanel } from "../../ui/options-panel";
import { SPACE_LAYOUTS, type SpaceLayout } from "./layout";

/** The map in space, its rooms, its branches going through rooms, a tower of cards in every room, a city of buildings, or furnished rooms. */
export type SpaceMode = "map" | "rooms" | "house" | "towers" | "city" | "furnished";
export const SPACE_MODES: readonly SpaceMode[] = ["map", "rooms", "house", "towers", "city", "furnished"];
const MODE_ICONS: Record<SpaceMode, string> = { map: "orbit", rooms: "door-open", house: "git-fork", towers: "building-2", city: "castle", furnished: "armchair" };
const MODE_LABELS: Record<SpaceMode, I18nKey> = { map: "space.toMap", rooms: "space.toRooms", house: "space.toHouse", towers: "space.toTowers", city: "space.toCity", furnished: "space.toFurnished" };

export interface SpaceOptions {
	/** Which way the view opens. */
	mode: SpaceMode;
	layout: SpaceLayout;
	autoSpin: boolean;
	/** Width of a card in the view (world units at scale 1). */
	cardWidth: number;
	levelGap: number;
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
}

export const SPACE_DEFAULTS: SpaceOptions = { mode: "map", layout: "tree", autoSpin: false, cardWidth: 220, levelGap: 260, texts: "near", faces: false, reading: true, turnSpeed: 100, walkSpeed: 100 };
export const SPACE_LIMITS = { cardWidth: [120, 480], levelGap: [120, 800], turnSpeed: [40, 300], walkSpeed: [40, 300] } as const;

/** Saved options, made whole (pure). Before 26 Dec there was no "tree": it becomes the layout once. */
export function readSpace(raw: unknown): SpaceOptions {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = SPACE_DEFAULTS;
	const num = (k: keyof typeof SPACE_LIMITS) => {
		const v = r[k];
		const [min, max] = SPACE_LIMITS[k];
		return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : d[k];
	};
	const flag = (k: "autoSpin" | "faces" | "reading") => (typeof r[k] === "boolean" ? (r[k] as boolean) : d[k]);
	const faces = flag("faces");
	const layout = "texts" in r && SPACE_LAYOUTS.includes(r.layout as SpaceLayout) ? (r.layout as SpaceLayout) : d.layout;
	return {
		mode: SPACE_MODES.includes(r.mode as SpaceMode) ? (r.mode as SpaceMode) : "map",
		layout: faces ? "tree" : layout,
		autoSpin: flag("autoSpin"),
		cardWidth: num("cardWidth"),
		levelGap: num("levelGap"),
		texts: r.texts === "all" ? "all" : "near",
		faces,
		reading: flag("reading"),
		turnSpeed: num("turnSpeed"),
		walkSpeed: num("walkSpeed"),
	};
}

const LAYOUT_ICONS: Record<SpaceLayout, string> = { tree: "trees", close: "shrink", cone: "cone", sphere: "orbit" };

/** The ways on the view's bar, the one shown lit. */
export function modeButtons(parent: HTMLElement, now: SpaceMode, t: (key: I18nKey) => string, go: (mode: SpaceMode) => void): void {
	const box = parent.createDiv({ cls: "opc-3d-modes" });
	for (const m of SPACE_MODES) {
		const label = t(MODE_LABELS[m]);
		const b = box.createEl("button", { cls: `clickable-icon opc-3d-to-${m}`, attr: { "aria-label": label, title: label, "aria-pressed": String(m === now) } });
		b.toggleClass("is-active", m === now);
		setIcon(b, MODE_ICONS[m]);
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			if (m !== now) go(m);
		});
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
		// The rooms have no layouts nor blocks: how you move, and how large the cards hang.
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
	panel.title(t("space.sizes"));
	slider("cardWidth", "space.cardWidth", 10);
	if (o.mode === "map" || o.mode === "house") slider("levelGap", "space.levelGap", 10);
	panel.done();
}
