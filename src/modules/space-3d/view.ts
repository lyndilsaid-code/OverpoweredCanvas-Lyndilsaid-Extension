/**
 * The 3D view (23 Dec spec, session 15; blocks and tree, 26 Dec): the map's cards in space.
 *
 * Each card is a block with its text on every face, or with one child per face; each connector a
 * thin round branch. The graphics card draws them (gl.ts) from data sent once, so turning a map
 * costs the same however long its texts are; only the texts near the eye are made. One drag turns
 * the map, two fingers zoom and move it, the wheel zooms. A tap on a card flies to it, dims what is
 * not its branch and shows the card itself in a panel; a second tap shows it on the board.
 *
 * Nothing runs while nothing moves (auto spin and the fly-to animation are the only frame loops,
 * and both stop by themselves).
 */
import { Component, setIcon, type App } from "obsidian";
import { numberIn, textIn } from "../../core/canvas-modes";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { plainTitle } from "../../ui/title-text";
import { canvasDirection } from "../shared";
import { colorAt } from "../node-borders";
import { CardFaces } from "../presentation/card-face";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { axes, clampPitch, eye, mix, pan, project, reach, type Camera } from "./camera";
import { cellDirection, faceCells, facePoint, faceToward, hitBox, tubeVerts, writeBox, writeTube, BOX_STRIDE, BOX_VERTS, FACES, TUBE_STRIDE, type Cell, type Half, type Rgb } from "./boxes";
import { BlockPaint, cssOf, type BlockColors } from "./colors";
import { CUT, SpaceGL } from "./gl";
import { layoutColumns, splitColumn, type Columns } from "./columns";
import { layoutModel, lifted, lotCorners, modelShapes, roomsOf, stands, type Model, type Place } from "./model";
import { layoutSteps, stepsShapes, type Frame, type Steps } from "./steps";
import { layoutFit, type Seen } from "./steps-fit";
import { gridOf, groupOf } from "./model-grid";
import { TOP, branchOf, layoutSpace, pathTo, type Placed, type SpaceLayout, type Vec3 } from "./layout";
import { cityShapes, HUES, layoutCity, type Building, type City } from "./city";
import { before, houseWalls, layoutHouse, type House, type HouseRoom, type Turn3 } from "./house";
import { CardArrows, NavPad, RowMarks, Trail, type NavAct } from "./nav";
import { ModePicker, renderSpacePanel, type SpaceMode, type SpaceOptions } from "./options";
import { PresentBar, readingWalk, sidesOf, type Side } from "./present";
import { DOOR, HALL, doorLeaves, eyeAt, eyeOver, feetOf, insideShapes, isIn, keepIn, layoutInside, levelsOf, lookFrom, onFoot, toEye, toRoom, roomsBetween, standIn, throughDoor, type Inside } from "./inside";
import { furnishedShapes, layoutFurnished, needsNear, type Furnished } from "./furnished";
import { logError } from "../../core/log";
import { packLoci } from "./loci";
import { calm, floorSeen, levelOf, settle, walk } from "./library";
import { CAP, CORE, layoutTowers, type Towers } from "./towers";
import { TextMaker, faceUv, pictureRatio } from "./text";
import { SheetMaker } from "./sheet";
import { barButtonsHost } from "../bar-buttons/api";
import { USUAL, boardSizes, type FaceSize } from "./face-size";

/** A block shows its text from this many pixels of width on: near the eye, or all of them. */
const TEXT_FROM = { near: 24, all: 12 } as const;
const TEXT_MAX = { near: 70, all: 900 } as const;
/** Pixels of text pictures kept at once, and how many are made for a frame. */
const TEXT_BUDGET = 16_000_000;
const TEXTS_PER_FRAME = 4;
/** Beyond so many cards the branches have fewer sides, and cards jump to a new layout. */
const MANY = 600;
const TAP_PX = 7;
const FLY_MS = 550;

/** Walked rooms: a door swings open in this time; one nearer than this (widths of a card) and looked at opens by itself. */
const SWING_MS = 450;
const OPENS = 1.15;
/** The table as buildings: the side it is seen from, so that the lower columns show beside the higher ones. */
const STEPS_YAW = 0.2;

const corners = (r: HouseRoom): Vec3[] => [r.min.x, r.max.x].flatMap((x) => [r.min.y, r.max.y].flatMap((y) => [r.min.z, r.max.z].map((z) => ({ x, y, z }))));
const smooth = (t: number) => t * t * (3 - 2 * t);
const SPIN_SPEED = 0.18; // radians per second

/** Walls of rooms: like glass over the whole map, solid once you look into a room. */
const GLASS = 0.16;
/** Furnished rooms: what is shown under a card, in widths of a card. */
const UNDER = 1.05;
/** Columns: how thick a card is (widths of a card), and the sides they are seen from, the usual one first. */
const SLAB = 0.06;
const SEEN_FROM = [0.32, -0.5, 0.9] as const;
/** Model: how far down the eye looks (a little from the front, straight from above, the least there is), and how long a lid takes. */
const DOWN = { tilted: 1.02, above: Math.PI / 2, least: 0.45 } as const;
const modelPitch = (p: number) => Math.max(DOWN.least, Math.min(DOWN.above, p));
/** How far a finger goes before two of them mean something, in pixels. */
const PAIR_PX = 12;
const MODEL_SEEN = [0, 0.55, -0.55] as const;
const LIFT_MS = 420;
/** Towers: how far to the side a card is seen from; the presentation's turn button goes through them. */
const LEANS = [0.22, 0.85, -0.7] as const;

interface Block {
	id: string;
	/** The card it shows (a tower has blocks more than cards). */
	of: string;
	/** The one face with text; null: all of them. */
	face: number | null;
	/** A thin board: text on its front and back only. */
	flat: boolean;
	/** Height of a face that carries text, as a share of its width. */
	high: number;
	index: number;
	half: Half;
	colors: BlockColors;
	dim: boolean;
	/** Its children's places on its faces (one child per face). */
	cells: { id: string; cell: Cell }[];
	pic: { tex: WebGLTexture; px: number; size: number; used: number } | null;
}

export class SpaceView {
	readonly el: HTMLElement;
	private stage: HTMLElement;
	private gl: SpaceGL;
	private paint: BlockPaint;
	private maker: TextMaker;
	private sheets: SheetMaker;
	private sizes = new Map<string, FaceSize>();
	private pathEl: HTMLElement;
	private owner = new Component();
	private faces: CardFaces;
	private blocks = new Map<string, Block>();
	/** The branches in the order they are drawn, one piece for each room they go through. */
	private pieces: { id: string; room: string | null }[] = [];
	private house: House | null = null;
	private towers: Towers | null = null;
	private city: City | null = null;
	private furnished: Furnished | null = null;
	/** Furnished rooms walked from inside; `here`: the room the eye is in. */
	private inside: Inside | null = null;
	/** The column view in space; its columns move with the card looked at. */
	private columns: Columns | null = null;
	/** The grid as a model from above; `lift`: how far each room is open (its card on top 0, at its entrance 1). */
	private model: Model | null = null;
	/** The indented table as buildings (moved over and tilted as the model is; nothing in it opens). */
	private steps: Steps | null = null;
	/** The table with infinite zoom: how the picture is brought near the eye, the building in the middle of the view, the height moved over. */
	private zoomed: Frame = { k: 1, x: 0, y: 0, z: 0 };
	private looked: string | null = null;
	private level: number | null = null;
	private settling = 0;
	/** Sizes on their way, during a flight. */
	private growing: Map<string, { from: Half; to: Half }> | null = null;
	private lift = new Map<string, number>();
	private lifting = 0;
	/** The rooms open, or on the way to it. */
	private opened = new Set<string>();
	/** The rooms whose inside is seen. */
	private seen = new Set<string>();
	private rtl = false;
	private here = "";
	/** Doors that are not shut: how far open, and where to. */
	private doors = new Map<string, { open: number; want: 0 | 1 }>();
	private doorLast = 0;
	/** The rooms drawn right now, and all that are at hand to be drawn. */
	private shown = new Set<string>();
	private built = "";
	/** Furnished rooms of a large map: the room round which all is drawn in detail. */
	private detail: string | null = null;
	private walls: { room: string; first: number; count: number }[] = [];
	/** The rooms not drawn: they stand between the eye and the room looked into. */
	private gone = new Set<string>();
	/** Blocks not drawn: they stand before the card looked at. */
	private before = new Set<string>();
	private present: { bar: PresentBar; order: string[]; dist: number; turns: number } | null = null;
	/** How far a card is shown from while presenting, before the zoom. */
	private near = 0;
	private picker!: ModePicker;
	private pad: NavPad | null = null;
	private arrows: CardArrows;
	/** Columns in several rows: the row picked to stand in front, by mother, and the buttons for it. */
	private rowOf = new Map<string, number>();
	private marks: RowMarks;
	/** Model: the tilt given by hand, which the next flights keep. */
	private tilt: number | null = null;
	/** Two fingers: where they went down, and whether they tilt the model or move it. */
	private pair: { from: Map<number, { x: number; y: number }>; tilts: boolean | null } | null = null;
	private trail = new Trail<{ cam: Camera; focus: string | null; here: string }>();
	/** Where the next flight ends, instead of where it would (a place been to, a spot on the floor). */
	private arrival: Camera | null = null;
	private spots = new Map<string, HTMLElement>();
	private background: Rgb = [1, 1, 1];
	private size = 0;
	private kept = 0;
	private stale = true;
	private panelEl: HTMLElement | null = null;
	private readEl: HTMLElement | null = null;
	private reader: Component | null = null;
	private resize: ResizeObserver;
	private placed: Placed = { pos: new Map(), parent: new Map(), depth: new Map(), angle: new Map() };
	/** Positions on screen right now (animated between layouts). */
	private pos = new Map<string, Vec3>();
	private spins = new Map<string, number>();
	cam: Camera = { yaw: 0, pitch: 0.35, dist: 1500, target: { x: 0, y: 0, z: 0 } };
	focus: string | null = null;
	private keep = new Set<string>();
	private tree: { tops: string[]; kids: (id: string) => string[] } = { tops: [], kids: () => [] };
	private fly: { keys: Camera[]; rooms: string[]; fromPos: Map<string, Vec3>; toPos: Map<string, Vec3>; still: boolean; t0: number; walk?: { at: number[]; ms: number } } | null = null;
	private frame = 0;
	private spinLast = 0;
	private pointers = new Map<number, { x: number; y: number; x0: number; y0: number }>();
	private moved = false;
	private lastTap = { id: "", t: 0, x: 0, y: 0 };
	private destroyed = false;
	/** Frames drawn (for checks: nothing is drawn while idle). */
	draws = 0;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		readonly canvas: CanvasLike,
		private readonly options: () => SpaceOptions,
		private readonly setOptions: (patch: Partial<SpaceOptions>) => void,
		private readonly onClose: () => void,
		private readonly start: string | null,
		private readonly go: (mode: SpaceMode, focus: string | null) => void = () => {},
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.owner.load();
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-3d", attr: { dir: "ltr", tabindex: "-1" } });
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.buildBar();
		this.stage = this.el.createDiv({ cls: "opc-3d-stage" });
		this.gl = new SpaceGL(this.stage, () => {
			for (const b of this.blocks.values()) b.pic = null;
			this.kept = 0;
			this.stale = true;
			this.later();
		});
		this.arrows = new CardArrows(this.el, (k, v) => this.t(k, v), () => this.up(), () => this.down());
		this.marks = new RowMarks(this.el, (k, v) => this.t(k, v), (m, row) => this.standBefore(m, row));
		if (!this.gl.ok) this.stage.createDiv({ cls: "opc-3d-empty", text: this.t("space.noGraphics") });
		this.paint = new BlockPaint(ctx, this.faces, this.el);
		this.background = this.paint.read("var(--background-primary)", [1, 1, 1]);
		this.maker = new TextMaker(this.el.ownerDocument);
		this.sheets = new SheetMaker(this.faces, this.el, () => this.later());
		this.stage.addEventListener("pointerdown", this.onDown);
		this.stage.addEventListener("wheel", this.onWheel, { passive: false });
		this.pathEl = this.el.querySelector<HTMLElement>(".opc-3d-path")!;
		this.rebuild();
		this.home(false);
		if (this.start && this.placed.pos.has(this.start)) this.focusOn(this.start, false);
		this.syncPad();
		if (this.options().autoSpin) this.spinLoop();
		this.el.focus({ preventScroll: true });
		let first = true;
		this.resize = new ResizeObserver(() => {
			if (!first) this.later();
			first = false;
		});
		this.resize.observe(this.stage);
	}

	private offBar: (() => void) | undefined;

	destroy(): void {
		this.offBar?.();
		if (this.destroyed) return;
		this.destroyed = true;
		cancelAnimationFrame(this.frame);
		window.clearTimeout(this.settling);
		this.resize.disconnect();
		this.gl.destroy();
		this.sheets.destroy();
		this.reader?.unload();
		this.owner.unload();
		this.el.remove();
	}

	/** Where the eye is, to stand there again when the canvas reopens. */
	place(): Record<string, unknown> {
		return { focus: this.focus ?? "", here: this.here, cam: { ...this.cam, target: { ...this.cam.target } } };
	}

	showPlace(p: Record<string, unknown>): void {
		const here = textIn(p.here);
		const focus = textIn(p.focus);
		if (here && this.inside?.sites.has(here)) this.enterRoom(here, false);
		if (focus && this.placed.pos.has(focus)) this.focusOn(focus, false);
		const cam = p.cam as Partial<Camera> | undefined;
		const [yaw, pitch, dist, x, y, z] = [cam?.yaw, cam?.pitch, cam?.dist, cam?.target?.x, cam?.target?.y, cam?.target?.z].map((v) => numberIn(v));
		// In a room that is gone, or on a card that is gone, the view stays where it opened.
		if ((here && here !== this.here) || (focus && focus !== this.focus)) return;
		if (yaw == null || pitch == null || dist == null || x == null || y == null || z == null) return;
		this.cam = { ...this.cam, yaw, pitch, dist, target: { x, y, z } };
		this.syncBar();
		this.later();
	}

	close(): void {
		this.destroy();
		this.onClose();
	}

	private t(key: I18nKey, vars?: Record<string, string>): string {
		return this.ctx.t(key, vars);
	}

	private node(id: string): CanvasNodeLike | undefined {
		return this.canvas.nodes.get(id);
	}

	// ---------- bar ----------

	private button(parent: HTMLElement, cls: string, icon: string, label: string, run: (e: MouseEvent) => void): HTMLButtonElement {
		const b = parent.createEl("button", { cls: `clickable-icon opc-3d-${cls}`, attr: { "aria-label": label, title: label } });
		setIcon(b, icon);
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			run(e);
		});
		return b;
	}

	private buildBar(): void {
		const bar = this.el.createDiv({ cls: "opc-3d-bar" });
		bar.createDiv({ cls: "opc-3d-path" });
		const tools = bar.createDiv({ cls: "opc-3d-tools" });
		this.offBar = barButtonsHost.viewBar?.(tools, "space", { edge: "right" });
		this.picker = new ModePicker(tools, this.options().mode, { t: (k) => this.t(k), options: () => this.options(), set: (patch) => this.change(patch), go: (m) => this.go(m, this.focus) });
		this.button(tools, "nav-toggle", "compass", this.t("space.nav.toggle"), () => this.change({ nav: !this.options().nav }));
		this.button(tools, "slide", "hand", this.t("space.slide"), () => this.change({ slide: !this.options().slide }));
		this.button(tools, "present", "presentation", this.t("space.present"), () => this.togglePresent());
		this.button(tools, "options", "sliders-horizontal", this.t("space.options"), () => this.togglePanel());
		this.button(tools, "spin", "rotate-3d", this.t("space.spin"), () => this.toggleSpin());
		this.button(tools, "home", "maximize", this.t("space.home"), () => this.home(true));
		this.button(tools, "board", "locate", this.t("space.board"), () => this.showOnBoard(this.focus));
		this.button(tools, "close", "x", this.t("space.close"), () => this.close());
		this.syncBar();
	}

	private syncBar(): void {
		this.el.querySelector(".opc-3d-spin")?.toggleClass("is-active", this.options().autoSpin);
		this.el.querySelector(".opc-3d-slide")?.toggleClass("is-active", this.options().slide);
		this.el.toggleClass("is-inside", !!this.inside);
		this.present?.bar.sync();
		this.pad?.sync();
		const path = this.el.querySelector<HTMLElement>(".opc-3d-path");
		if (!path) return;
		path.empty();
		const title = path.createSpan({ cls: "opc-3d-crumb is-map", text: this.t("space.title") });
		title.addEventListener("click", () => this.home(true));
		const shown = this.focus ?? (this.here && this.here !== HALL ? this.here : null);
		if (!shown) return;
		for (const id of pathTo(this.placed, shown)) {
			path.createSpan({ cls: "opc-3d-sep", text: "›" });
			const c = path.createSpan({ cls: "opc-3d-crumb", text: this.titleOf(id), attr: { "data-id": id } });
			c.addEventListener("click", () => this.focusOn(id, true));
		}
	}

	private titleOf(id: string, max = 28): string {
		const n = this.node(id);
		const s = n ? plainTitle(nodeText(n.getData())).trim() : "";
		return s.length > max ? `${s.slice(0, max - 1)}…` : s || "…";
	}

	private togglePanel(): void {
		if (this.panelEl) {
			this.panelEl.remove();
			this.panelEl = null;
		} else {
			this.panelEl = this.el.createDiv({ cls: "opc-zg-panel opc-3d-panel" });
			this.fillPanel();
		}
		this.el.querySelector(".opc-3d-options")?.toggleClass("is-active", !!this.panelEl);
	}

	private fillPanel(): void {
		if (!this.panelEl) return;
		renderSpacePanel(this.panelEl, {
			t: (k) => this.t(k),
			options: () => this.options(),
			set: (patch) => this.change(patch),
			close: () => this.togglePanel(),
		});
	}

	private change(patch: Partial<SpaceOptions>): void {
		this.setOptions(patch);
		this.fillPanel();
		this.picker.sync();
		this.applyOptions(patch);
	}

	private applyOptions(patch: Partial<SpaceOptions>): void {
		if ("reading" in patch) this.showReading();
		if ("nav" in patch) this.syncPad();
		if ("slide" in patch) this.syncBar();
		if ("modelAbove" in patch) this.tilt = null;
		if ("columnsSplit" in patch || "perRow" in patch) this.rowOf.clear();
		if (["layout", "faces", "cardWidth", "levelGap", "columnsDown", "columnsSplit", "perRow", "modelAbove", "stepsFit", "furnishedAs", "condensed", "theme", "tones"].some((k) => k in patch)) {
			const from = new Map(this.pos);
			this.spins.clear();
			if ("furnishedAs" in patch || "condensed" in patch) {
				// Another place altogether: stood in at once, before the same card.
				this.trail = new Trail();
				this.fly = null;
				this.rebuild();
				this.pos = new Map(this.placed.pos);
				if (this.focus && this.placed.pos.has(this.focus)) return this.focusOn(this.focus, false);
				return this.home(false);
			}
			this.rebuild();
			this.pos = from;
			if (this.focus) this.focusOn(this.focus, true);
			else this.home(true);
		} else this.later();
	}

	// ---------- finding your way ----------

	private syncPad(): void {
		const on = this.options().nav;
		this.el.querySelector(".opc-3d-nav-toggle")?.toggleClass("is-active", on);
		if (on) this.pad ??= new NavPad(this.el, (k) => this.t(k), (act) => this.find(act), (act) => this.canFind(act));
		else {
			this.pad?.destroy();
			this.pad = null;
		}
	}

	private canFind(act: NavAct): boolean {
		if (act === "back" || act === "on") return this.trail.can(act === "back" ? -1 : 1);
		if (act === "mother") return !!this.focus || (!!this.inside && this.inside.doorways.has(this.here));
		return act !== "child" || !!this.firstChild();
	}

	private find(act: NavAct): void {
		const to = this.fly?.keys.at(-1) ?? this.cam;
		if (this.inside && (act === "left" || act === "right")) return this.walkTo(lookFrom(eyeAt(to), to.yaw + (act === "left" ? 1 : -1) * (Math.PI / 4), 0, to.dist));
		if (this.inside && (act === "nearer" || act === "farther")) return this.stride((act === "nearer" ? 0.8 : -0.8) * this.options().cardWidth, true);
		if (act === "back" || act === "on") this.retrace(act === "back" ? -1 : 1);
		else if (act === "mother") this.up();
		else if (act === "child") this.down();
		else if (act === "left" || act === "right") this.flyTo({ ...to, yaw: to.yaw + (act === "left" ? 1 : -1) * (Math.PI / 4) }, this.pos, true);
		else if (act === "higher" || act === "lower") {
			const by = act === "higher" ? 0.28 : -0.28;
			if (this.inside) return this.walkTo(lookFrom(eyeAt(to), to.yaw, clampPitch(to.pitch + by), to.dist));
			const pitch = this.model ? modelPitch(to.pitch + by) : clampPitch(to.pitch + by);
			if (this.model) this.tilt = pitch;
			this.flyTo({ ...to, pitch }, this.pos, true);
		}
		else this.flyTo({ ...to, dist: this.far(to.dist * (act === "nearer" ? 1 / 1.35 : 1.35)) }, this.pos, true);
	}

	/** Back the way you came, or on along it again. */
	private retrace(by: 1 | -1): void {
		const place = this.trail.go(by);
		if (!place) return;
		this.arrival = place.cam;
		if (place.focus && this.placed.pos.has(place.focus)) this.focusOn(place.focus, true);
		else if (this.inside && place.here) this.enterRoom(place.here);
		else this.home(true);
	}

	/** Where the view stands now is the last place of the way walked. */
	private mark(cam: Camera, here = this.here): void {
		const width = this.options().cardWidth;
		this.trail.add({ cam: { ...cam }, focus: this.focus, here: this.inside ? (this.focus ? (this.inside.roomOf.get(this.focus) ?? "") : here) : "" }, (a, b) => a.focus === b.focus && a.here === b.here && Math.hypot(a.cam.target.x - b.cam.target.x, a.cam.target.y - b.cam.target.y, a.cam.target.z - b.cam.target.z) < width && (!this.house || Math.hypot(eye(a.cam).x - eye(b.cam).x, eye(a.cam).z - eye(b.cam).z) < width * 1.5));
		this.pad?.sync();
	}

	private firstChild(): string | undefined {
		if (!this.focus && this.inside && this.here !== HALL) return this.tree.kids(this.here).find((k) => this.placed.parent.get(k) === this.here);
		return this.focus ? this.tree.kids(this.focus).find((k) => this.placed.parent.get(k) === this.focus) : this.tree.tops[0];
	}

	private down(): void {
		const k = this.firstChild();
		if (k) this.focusOn(k, true);
	}

	/** Where a card shows, in pixels of the stage: its corners' bounds. */
	private boxOf(id: string): { l: number; t: number; r: number; b: number } | null {
		const p = this.pos.get(id);
		const h = this.blocks.get(id)?.half;
		if (!p || !h) return null;
		const [w, high] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const ax = axes(this.cam);
		const e = eye(this.cam);
		const out = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
		for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
			const q = project({ x: p.x + x * h.x, y: p.y + y * h.y, z: p.z + z * h.z }, this.cam, w / 2, high / 2, this.focal(), ax, e);
			if (!q) return null;
			out.l = Math.min(out.l, q.x);
			out.r = Math.max(out.r, q.x);
			out.t = Math.min(out.t, q.y);
			out.b = Math.max(out.b, q.y);
		}
		return out;
	}

	private placeArrows(): void {
		const box = this.focus && !this.fly ? this.boxOf(this.focus) : null;
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		if (!box || box.r < 0 || box.l > w || box.b < 0 || box.t > h) return this.arrows.hide();
		const p = this.placed.parent.get(this.focus!);
		const k = this.firstChild();
		const top = this.stage.offsetTop;
		// Under the sign of an open room or a group stand its cards: there the arrows go over it.
		const over = !!this.model && k !== null && box.t > 60;
		this.arrows.show({ l: box.l, r: box.r, b: (over ? box.t - 54 : box.b) + top }, { w, h: h + top }, p && p !== TOP ? this.titleOf(p) : null, k ? this.titleOf(k) : null);
	}

	/** Columns in rows: over each column in front that has several, the buttons for its rows. */
	private placeMarks(): void {
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const top = this.stage.offsetTop;
		const all = this.fly || !this.columns ? [] : [...this.columns.rows].flatMap(([mother, { list, at }]) => {
			const boxes = list[at]!.map((id) => this.boxOf(id)).filter((b) => b !== null);
			const [l, r, t, b] = [Math.min(...boxes.map((x) => x.l)), Math.max(...boxes.map((x) => x.r)), Math.min(...boxes.map((x) => x.t)), Math.max(...boxes.map((x) => x.b))];
			// Out of sight, or so small that the buttons would cover the cards.
			if (!boxes.length || r < 0 || l > w || b < 0 || t > h || r - l < 40) return [];
			const colors = list.map((ids) => cssOf(this.blocks.get(ids[0]!)?.colors.edge ?? this.background));
			return [{ mother, at, colors, x: (Math.max(l, 0) + Math.min(r, w)) / 2, y: Math.max(48, t - 6) + top }];
		});
		this.marks.show(all, w);
	}

	/**
	 * A tap on the floor of a room: the eye goes to stand there and looks at the card it was looking at;
	 * gone round a tower, at the card nearest to it on the side you then see.
	 */
	private stepTo(x: number, y: number): void {
		if (this.inside) return this.walkOver(x, y);
		if (this.model) {
			// Any side of a building: to its card.
			if (this.steps) {
				const hit = this.buildingAt(x, y);
				if (hit) this.focusOn(hit, true);
				return;
			}
			// The ground of an open room: over that room, whole.
			const g = this.groundAt(x, y);
			const on = g && [...this.seen].filter((id) => { const { lot } = this.model!.places.get(id)!; return Math.abs(g.x - lot.x) < lot.w / 2 && Math.abs(g.z - lot.z) < lot.d / 2; }).at(-1);
			if (on) this.focusOn(on, true);
			return;
		}
		if (!this.house || !this.focus) return;
		const { e, dir } = this.ray(x, y);
		if (dir.y <= 0) return;
		let hit: { room: string; at: Vec3; t: number } | null = null;
		for (const r of this.house.rooms.values()) {
			if (this.gone.has(r.id)) continue;
			const t = (r.max.y - e.y) / dir.y;
			const at = { x: e.x + dir.x * t, y: r.max.y, z: e.z + dir.z * t };
			if (t <= 0 || (hit && t >= hit.t) || at.x < r.min.x || at.x > r.max.x || at.z < r.min.z || at.z > r.max.z) continue;
			hit = { room: r.id, at, t };
		}
		if (!hit) return;
		const { at, room } = hit;
		let id: string = this.focus;
		if (this.towers) {
			// The cards whose side is seen from there.
			const y0 = this.pos.get(id)!.y;
			const seen = [...this.blocks.values()].filter((b) => {
				if (b.id !== b.of || b.face === null || b.face < 0 || this.house!.roomOf.get(b.id) !== room) return false;
				const p = this.pos.get(b.id)!;
				const n = FACES[b.face]!.n;
				return (at.x - p.x) * n.x + (at.z - p.z) * n.z > Math.hypot(at.x - p.x, at.z - p.z) * 0.35;
			});
			if (!seen.length) return;
			if (!seen.some((b) => b.id === id)) {
				const far = (b: Block) => {
					const p = this.pos.get(b.id)!;
					return Math.hypot(p.x - at.x, p.y - y0, p.z - at.z);
				};
				id = seen.reduce((a, b) => (far(b) < far(a) ? b : a)).id;
			}
		}
		const p = this.pos.get(id)!;
		const [dx, dz] = [at.x - p.x, at.z - p.z];
		this.arrival = { yaw: Math.atan2(dx, dz), pitch: 0.08, dist: Math.max(this.options().cardWidth * 1.1, Math.hypot(dx, dz)), target: { ...p } };
		this.focusOn(id, true);
	}

	private toggleSpin(): void {
		this.setOptions({ autoSpin: !this.options().autoSpin });
		this.syncBar();
		if (this.options().autoSpin) this.spinLoop();
	}

	// ---------- the map in space ----------

	private rebuild(): void {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas);
		const rtl = (this.rtl = canvasDirection(this.canvas) === "rtl");
		const kids = (id: string) => orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id);
		const roots = [...nodes.values()].filter((n) => !edges.some((e) => e.to === n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
		this.tree = { tops: roots, kids };
		this.sizes = boardSizes(this.ctx, [...nodes.keys()].flatMap((id) => this.node(id) ?? []));
		this.relayout();
		for (const b of this.blocks.values()) this.dropPicture(b);
		this.blocks.clear();
		const o = this.options();
		const cells = this.cells();
		for (const id of this.placed.pos.keys()) {
			const tower = this.towers?.blocks.get(id);
			const of = tower?.of ?? id;
			const n = this.node(of);
			if (!n) continue;
			const mine = cells.get(id) ?? [];
			const size = this.sizeOf(of);
			const wide = o.cardWidth * size.wide;
			const half = tower?.half ?? this.model?.places.get(id)?.lid.half ?? { x: wide / 2, y: (wide * (mine.length ? 1 : size.high)) / 2, z: this.columns ? o.cardWidth * SLAB : wide / 2 };
			this.blocks.set(id, { id, of, face: tower ? tower.face : this.model ? 4 : null, flat: !!this.columns, high: half.y / Math.max(half.x, half.z), index: this.blocks.size, half, colors: this.paint.of(n), dim: false, cells: mine, pic: null });
		}
		this.pieces = [];
		for (const id of this.blocks.keys()) {
			const p = this.placed.parent.get(id) ?? "";
			if (this.model || !this.blocks.has(p)) continue;
			if (!this.house) {
				this.pieces.push({ id, room: null });
				continue;
			}
			const ways = this.house.ways.get(id) ?? [];
			// On a tower the cards themselves stand on it: only those that lead on have a branch.
			if (this.towers && !ways.length) continue;
			this.pieces.push({ id, room: p }, ...ways.map((w) => ({ id, room: w.room })));
		}
		if (this.inside) this.built = "";
		else if (this.model) this.lifting = 0;
		else this.buildWalls();
		this.stale = true;
		// A small map: a place for each card that a screen reader, or a tutorial, can find.
		for (const s of this.spots.values()) s.remove();
		this.spots.clear();
		const mine = [...this.blocks.values()].filter((b) => b.id === b.of).map((b) => b.id);
		if (mine.length <= 40) for (const id of mine) this.spots.set(id, this.stage.createDiv({ cls: "opc-3d-spot", attr: { "data-id": id, role: "img", "aria-label": this.titleOf(id) } }));
		this.el.toggleClass("is-model", !!this.model);
		this.stage.querySelector(".opc-3d-none")?.remove();
		if (!this.placed.pos.size) this.stage.createDiv({ cls: "opc-3d-empty opc-3d-none", text: this.t("space.empty") });
	}

	/** One child per face: each mother's children on her block. */
	private cells(): Map<string, { id: string; cell: Cell }[]> {
		const out = new Map<string, { id: string; cell: Cell }[]>();
		// Only on the map: the columns and the model give every card the place of one plain block.
		if (!this.options().faces || this.house || this.columns || this.model) return out;
		const kids = new Map<string, string[]>();
		for (const [id, p] of this.placed.parent) if (p !== TOP) kids.set(p, [...(kids.get(p) ?? []), id]);
		for (const [p, ids] of kids) {
			const at = faceCells(ids.length, this.placed.grow?.get(p) ?? FACES[4]!.n);
			out.set(p, ids.map((id, i) => ({ id, cell: at[i]! })));
		}
		return out;
	}

	/** Places the cards again (layout, spins); they glide there with the next `flyTo`. */
	private relayout(): void {
		const o = this.options();
		this.house = this.towers = this.city = this.furnished = this.inside = this.columns = this.model = this.steps = null;
		if (this.cam.deep) this.cam = { ...this.cam, deep: undefined };
		/** The widest card there is. */
		const widest = o.cardWidth * Math.max(1, ...[...this.sizes.values()].map((s) => s.wide));
		if (o.mode === "house") this.placed = this.house = layoutHouse(this.tree, widest * 1.15 + o.levelGap * 0.25);
		else if (o.mode === "towers") {
			const high = (id: string) => this.sizeOf(id).high;
			this.placed = this.house = this.towers = layoutTowers(this.tree, { card: o.cardWidth, aisle: o.cardWidth * 1.3, high });
		} else if (o.mode === "city") {
			const high = (id: string) => this.sizeOf(id).high;
			this.placed = this.house = this.towers = this.city = layoutCity(this.tree, { card: o.cardWidth, aisle: 0, high });
		} else if (o.mode === "furnished" && o.furnishedAs !== "islands") {
			const saved = this.ctx.data.root(this.canvas).get().loci;
			this.placed = this.house = this.towers = this.inside = layoutInside(this.tree, { card: o.cardWidth, high: (id) => this.sizeOf(id).high, saved, real: o.furnishedAs === "building", library: o.furnishedAs === "library", condensed: o.condensed, theme: o.theme });
			this.keepLoci(this.inside, saved);
		} else if (o.mode === "furnished") {
			const high = (id: string) => this.sizeOf(id).high;
			const saved = this.ctx.data.root(this.canvas).get().loci;
			this.placed = this.house = this.towers = this.furnished = layoutFurnished(this.tree, { card: o.cardWidth, high, saved });
			this.keepLoci(this.furnished, saved);
		} else if (o.mode === "columns") {
			const half = (id: string) => {
				const s = this.sizeOf(id);
				return { x: (o.cardWidth * s.wide) / 2, y: (o.cardWidth * s.wide * s.high) / 2 };
			};
			this.placed = this.columns = layoutColumns(this.tree, { current: this.focus, half, level: o.levelGap * 0.45, gap: o.cardWidth * 0.14, deep: o.cardWidth * 1.1, down: o.columnsDown, rtl: this.rtl, split: this.splitter(), pick: this.rowOf });
		} else if (o.mode === "model") {
			const color = (c: string) => this.paint.read(colorAt(this.el, c), [0.5, 0.5, 0.5]);
			this.placed = this.model = layoutModel(this.tree, { card: o.cardWidth, wide: (id) => this.sizeOf(id).wide, high: (id) => this.sizeOf(id).high, grid: gridOf(this.ctx, this.canvas, this.tree.kids, color), rtl: this.rtl });
			this.lifting = 0;
		} else if (o.mode === "steps") {
			const how = { card: o.cardWidth, wide: (id: string) => this.sizeOf(id).wide, high: (id: string) => this.sizeOf(id).high, rtl: this.rtl, current: this.focus };
			if (o.stepsFit) {
				const at = this.looked ?? this.focus;
				this.placed = this.model = this.steps = layoutFit(this.tree, { ...how, current: at }, (m) => this.seenOn(m, at));
				this.cam = { ...this.cam, deep: true };
			} else this.placed = this.model = this.steps = layoutSteps(this.tree, how);
		} else this.placed = layoutSpace(this.tree, o.layout, {
			cardRoom: o.cardWidth * (o.faces ? 1.8 : 1.6),
			levelGap: o.levelGap + o.cardWidth * 0.5,
			pitch: { across: Math.max(o.cardWidth * 1.15, widest * 1.05) + o.levelGap * 0.25, up: o.cardWidth * 1.05 + o.levelGap * 0.2 },
			spins: this.spins,
			directions: o.faces ? (grow, n) => faceCells(n, grow).map(cellDirection) : undefined,
		});
		if (!this.pos.size) this.pos = new Map(this.placed.pos);
	}

	/** Table with infinite zoom: where the eye is over the roofs. Going to a card: what will be seen round it. */
	private seenOn(m: Steps, id: string | null): Seen | null {
		const at = id ? m.places.get(id) : undefined;
		if (!at) return null;
		if (id !== this.looked) return { x: at.lot.x, z: at.lot.z, w: at.lid.half.x * 6.4 };
		const { x, z } = this.cam.target;
		return { x, z, w: ((this.stage.clientWidth || 800) * this.cam.dist) / this.focal() };
	}

	/** Zoom and drags go over what is under the finger: its roof, however deep in the table. */
	private land(x: number, y: number): void {
		if (!this.cam.deep || !this.steps) return;
		const hit = this.buildingAt(x, y);
		this.level = hit ? -this.steps.places.get(hit)!.lot.up : (this.level ?? 0);
		this.cam = this.onGround(this.cam);
	}

	/** After a zoom or a drag: the names of the way to what is in the middle come beside it. */
	private settle(ms: number): void {
		window.clearTimeout(this.settling);
		if (!this.cam.deep) return;
		this.settling = window.setTimeout(() => {
			if (this.destroyed || !this.steps || this.pointers.size || this.fly) return;
			const r = this.stage.getBoundingClientRect();
			const middle = [r.left + r.width / 2, r.top + r.height / 2] as const;
			this.land(...middle);
			this.looked = this.buildingAt(...middle) ?? this.looked;
			const fromPos = new Map(this.pos);
			this.relayout();
			this.flyTo({ ...this.cam }, fromPos, true);
		}, ms);
	}

	/** The building under a point of the page, on any of its sides. */
	private buildingAt(x: number, y: number): string | null {
		const { e, dir } = this.ray(x, y);
		let hit: { id: string; t: number } | null = null;
		for (const { id, lot } of this.steps!.places.values()) {
			const t = hitBox(e, dir, { x: lot.x, y: -lot.up / 2, z: lot.z }, { x: lot.w / 2, y: lot.up / 2, z: lot.d / 2 });
			if (t !== null && (!hit || t < hit.t)) hit = { id, t };
		}
		return hit?.id ?? null;
	}

	/** Columns: how the cards of a mother are put in rows. */
	private splitter(): ((mother: string, kids: readonly string[]) => string[][]) | undefined {
		const o = this.options();
		if (o.columnsSplit === "one") return undefined;
		const grid = o.columnsSplit === "grid" ? gridOf(this.ctx, this.canvas, this.tree.kids, () => null) : null;
		return (mother, kids) => {
			const groups = grid && kids.length > 1 ? groupOf(grid(mother, kids)) : null;
			return splitColumn(kids, o.columnsSplit, o.perRow, (id) => (groups ? (groups.get(id) ?? "") : (this.node(id)?.color ?? "")));
		};
	}

	/** Columns in rows: one of a mother's rows to the front, and the eye before it. */
	private standBefore(mother: string, row: number): void {
		if (!this.columns) return;
		if (this.present) this.togglePresent();
		this.rowOf.set(mother, row);
		// A card of another row would keep that one in front.
		const left = this.focus;
		this.focus = mother === TOP ? null : mother;
		const fromPos = new Map(this.pos);
		this.relayout();
		this.keep = this.focus ? this.columns.front : new Set();
		this.showReading();
		const rows = this.columns.rows.get(mother);
		if (!rows) return;
		const slide = this.slides;
		const to = this.fit(rows.list[rows.at]!, { ...this.cam, ...(slide ? {} : { yaw: SEEN_FROM[0] * (this.rtl && !this.options().columnsDown ? -1 : 1), pitch: 0.12 }) });
		this.flyTo(to, fromPos, true, left);
		this.syncBar();
	}

	/** A drag with one finger moves the view, keeping its tilt, instead of turning it. */
	private get slides(): boolean {
		return !!this.model || (this.options().slide && !this.inside);
	}

	/** What each card is tied to stays with the map (no undo step), so a later edit changes none of it. */
	private keepLoci(f: Pick<Furnished, "loci">, saved: string | undefined): void {
		const loci = packLoci(f.loci, saved, this.canvas.nodes.keys());
		if (loci === (saved ?? "") || !this.ctx.data.isWritable(this.canvas)) return;
		try {
			this.ctx.data.root(this.canvas).set({ loci }, { history: false });
		} catch (error) {
			logError("[overpowered-canvas] could not keep the objects of the furnished rooms", error);
		}
	}

	/** How the cards lie without rooms: one of the map's layouts, or the columns. */
	private get kind(): SpaceLayout | "columns" {
		const o = this.options();
		return o.mode === "columns" ? "columns" : o.layout;
	}

	private sizeOf(id: string): FaceSize {
		return this.sizes.get(id) ?? USUAL;
	}

	private focal(): number {
		return Math.max(300, Math.min(this.stage.clientWidth, this.stage.clientHeight || 600)) * 1.1;
	}

	/** The camera that shows `ids` whole, looking at their middle. */
	private fit(ids: Iterable<string>, base: Camera): Camera {
		return this.fitPoints([...ids].map((id) => this.placed.pos.get(id)).filter((p): p is Vec3 => !!p), base, this.options().cardWidth * 0.75);
	}

	private fitPoints(pts: Vec3[], base: Camera, room: number): Camera {
		if (!pts.length) return base;
		const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length, z: a.z + p.z / pts.length }), { x: 0, y: 0, z: 0 });
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const focal = this.focal();
		let cam: Camera = { ...base, target: c, dist: Math.max(base.deep ? 0 : 500, (reach(pts, c) + room) * 3) };
		// Closer, and to their middle on screen, until they fill the view.
		for (let k = 0; k < 6; k++) {
			let [l, r, t, b] = [Infinity, -Infinity, Infinity, -Infinity];
			const ax = axes(cam);
			const e = eye(cam);
			for (const p of pts) {
				const q = project(p, cam, 0, 0, focal, ax, e);
				if (!q) continue;
				const m = room * q.scale;
				[l, r, t, b] = [Math.min(l, q.x - m), Math.max(r, q.x + m), Math.min(t, q.y - m), Math.max(b, q.y + m)];
			}
			cam = pan(cam, -(l + r) / 2, -(t + b) / 2, focal);
			cam.dist = Math.max(base.deep ? 0 : 400, cam.dist * Math.max(0.5, Math.max((r - l) / (w - 40), (b - t) / (h - 40))));
		}
		return cam;
	}

	/** The whole map (inside the furnished rooms: the first of them). */
	home(animate: boolean): void {
		if (this.inside) {
			const first = this.inside.sites.keys().next().value;
			if (first !== undefined) this.enterRoom(first, animate);
			else this.draw();
			return;
		}
		if (this.present) this.togglePresent();
		this.focus = null;
		this.keep = new Set();
		this.showReading();
		this.spins.clear();
		const fromPos = new Map(this.pos);
		const from: Camera = { yaw: 0.42, pitch: this.city ? 0.5 : this.furnished ? 0.72 : 0.26, dist: 0, target: { x: 0, y: 0, z: 0 } };
		if (this.model) {
			this.looked = this.level = null;
			if (this.steps) this.relayout();
			this.cam = { ...this.cam, yaw: this.stepsYaw() };
			this.flyTo(this.above([...this.model.places.values()].flatMap((p) => (p.room === TOP ? lotCorners(p.lot) : [])), 0), fromPos, animate);
			return this.syncBar();
		}
		if (!this.house) this.relayout();
		const to = this.house ? this.fitPoints([...this.house.rooms.values()].flatMap(corners), from, 0) : this.fit(this.placed.pos.keys(), from);
		this.flyTo(to, fromPos, animate);
		this.syncBar();
	}

	/** Flies to a card: its circle (and its mothers') turned toward the eye, other branches dimmed. */
	focusOn(id: string, animate: boolean): void {
		if (!this.placed.pos.has(id)) return;
		const left = this.focus;
		if (this.present) this.keepDistance();
		this.focus = id;
		if (this.model) return this.overCard(id, animate, left);
		const path = pathTo(this.placed, id);
		this.keep = new Set([...branchOf(this.placed, id), ...path]);
		this.showReading();
		const fromPos = new Map(this.pos);
		// The eye in front of a face, a little to its side: the text reads and the block shows its depth.
		let yaw = this.facing(this.cam.yaw);
		if (this.kind === "cone") {
			// Each card of the path to the front of its mother's circle, as seen from the eye.
			const front = Math.atan2(Math.cos(yaw), Math.sin(yaw));
			for (const k of path) {
				const p = this.placed.parent.get(k);
				const a = this.placed.angle.get(k);
				if (p === undefined || a === undefined) continue;
				if ((p === TOP ? this.tree.tops.length : this.tree.kids(p).length) <= 1) continue;
				this.spins.set(p, front - a);
			}
		}
		// On the sphere the eye goes round to the card's side instead (below).
		if (!this.house) this.relayout();
		const me = this.placed.pos.get(id)!;
		if (this.kind === "sphere" && Math.hypot(me.x, me.z) > 1) yaw = this.facing(Math.atan2(me.x, me.z) + ((this.present?.turns ?? 0) * Math.PI) / 2);
		if (this.furnished && needsNear(this.furnished) && this.house!.roomOf.get(id) !== this.detail) this.buildWalls();
		if (this.towers) {
			// In front of its side of the tower, a little from the left or the right.
			const side = this.towers.side.get(id);
			yaw = side === undefined ? this.facing(this.cam.yaw) : (side * Math.PI) / 2 + LEANS[(this.present?.turns ?? 0) % LEANS.length]!;
		}
		if (this.columns) {
			// As in the flat view: the columns of the way are whole, all the others stand faded behind them.
			this.keep = this.columns.front;
			yaw = SEEN_FROM[(this.present?.turns ?? 0) % SEEN_FROM.length]! * (this.rtl && !this.options().columnsDown ? -1 : 1);
			if (!this.present && !this.slides) return this.beside(id, yaw, fromPos, animate, left);
		}
		if (this.slides && !this.present) {
			// To the card, seen as everything is now: only nearer, if it was too far to read.
			const near = Math.max(600, this.focal() * 1.3) * Math.max(1, this.sizeOf(id).wide);
			this.flyTo({ ...this.cam, dist: Math.min(this.cam.dist, near), target: { ...me } }, fromPos, animate, left);
			return this.syncBar();
		}
		if (this.present || this.towers) return this.closeUp(id, yaw, fromPos, animate, left);
		if (this.house && this.house.rooms.has(id)) {
			// A card with a room: the room whole.
			const all = this.fitPoints(corners(this.house.rooms.get(id)!), { ...this.cam, yaw, pitch: 0.2 }, 0);
			this.flyTo({ ...all, dist: all.dist * 0.9 }, fromPos, animate, left);
			this.syncBar();
			return;
		}
		if (["tree", "close"].includes(this.kind) || this.house) yaw = this.clearest(id, yaw);
		let to = this.fit(branchOf(this.placed, id), { ...this.cam, yaw, pitch: 0.2 });
		// The card itself near the middle, at a readable size.
		const near = Math.max(600, this.focal() * 1.15) * Math.max(1, this.sizeOf(id).wide);
		const k = to.dist > near ? 0.12 : 0.4;
		to = { ...to, dist: Math.min(to.dist, near), target: { x: me.x, y: me.y + (to.target.y - me.y) * Math.min(k, (this.options().cardWidth * 0.8) / (Math.abs(to.target.y - me.y) || 1)), z: me.z } };
		this.flyTo(to, fromPos, animate, left);
		this.syncBar();
	}

	/** Model: the camera over a piece of it, from the side it is seen from now. */
	private above(pts: Vec3[], room: number, yaw = this.cam.yaw): Camera {
		return this.onGround(this.fitPoints(pts, { ...this.cam, yaw, pitch: this.tilt ?? (this.options().modelAbove ? DOWN.above : DOWN.tilted) }, room));
	}

	/** The level the view moves over: the ground, or the roof of the card looked at. */
	private get deck(): number {
		if (this.cam.deep && this.level !== null) return this.level;
		return (this.steps && this.focus && this.steps.pos.get(this.focus)?.y) || 0;
	}

	/** The table as buildings is seen a little from the side its columns go down to. */
	private stepsYaw(): number {
		return this.steps ? STEPS_YAW * (this.rtl ? -1 : 1) : 0;
	}

	/** The same view, looking at the ground: zooming then comes down to it. */
	private onGround(cam: Camera): Camera {
		const { f } = axes(cam);
		if (f.y < 0.2) return cam;
		const e = eye(cam);
		const t = (this.deck - e.y) / f.y;
		return t > 0 ? { ...cam, dist: t, target: { x: e.x + f.x * t, y: this.deck, z: e.z + f.z * t } } : cam;
	}

	/** Model: over a card's room (open, its sign at the entrance), or over the card; presenting, near the card itself. */
	private overCard(id: string, animate: boolean, left: string | null): void {
		if (this.steps) return this.overRoof(id, animate, left);
		const p = this.model!.places.get(id)!;
		this.showReading();
		const yaw = this.present ? MODEL_SEEN[this.present.turns % MODEL_SEEN.length]! : undefined;
		const { pos, half } = p.sign;
		const card = lotCorners({ x: pos.x, z: pos.z, w: half.x * 2, d: half.z * 2, up: -pos.y });
		const whole = !this.present && (p.opens || p.lot.w > half.x * 2);
		const pts = whole ? lotCorners(p.lot) : card;
		let to = this.above(pts, 0, yaw);
		// A card alone: with some of its surroundings, fewer while presenting.
		if (!whole) this.near = to.dist * (this.present ? 1.35 : 2);
		if (!whole) to = { ...to, dist: this.near * (this.present?.dist ?? 1) };
		else to = { ...to, dist: to.dist * 1.06 };
		this.flyTo(to, this.pos, animate, left);
		this.syncBar();
	}

	/** The table as buildings: down (or up) to a card's level, her mother on one side and her children on the other. */
	private overRoof(id: string, animate: boolean, left: string | null): void {
		this.looked = null;
		const fromPos = new Map(this.pos);
		// The roofs of the cards above it come along beside it.
		this.relayout();
		this.showReading();
		const m = this.steps!;
		this.level = this.cam.deep ? m.pos.get(id)!.y : null;
		const roof = (k: string) => {
			const { pos, half } = m.places.get(k)!.lid;
			return lotCorners({ x: pos.x, z: pos.z, w: half.x * 2, d: half.z * 2, up: -pos.y });
		};
		const yaw = this.present ? this.stepsYaw() + MODEL_SEEN[this.present.turns % MODEL_SEEN.length]! : this.cam.yaw;
		const mother = m.parent.get(id);
		const kids = this.present ? [] : this.tree.kids(id).filter((k) => m.parent.get(k) === id);
		let to = this.above([id, ...(!this.present && mother && mother !== TOP ? [mother] : []), ...kids].flatMap(roof), 0, yaw);
		const me = m.pos.get(id)!;
		const width = this.cam.deep ? m.places.get(id)!.lid.half.x * 2 : this.options().cardWidth * Math.max(1, this.sizeOf(id).wide);
		if (this.present) to = { ...to, dist: to.dist * 1.35 * (this.present.dist ?? 1) };
		else {
			// Never so far that it cannot be read (a card with very many children), nor closer than reading needs.
			const [least, most] = [(this.focal() * width) / 420, (this.focal() * width) / 150];
			const dist = Math.max(least, Math.min(most, to.dist * 1.08));
			const k = Math.min(1, dist / to.dist);
			to = { ...to, dist, target: { x: me.x + (to.target.x - me.x) * k, y: to.target.y, z: me.z + (to.target.z - me.z) * k } };
		}
		this.flyTo(to, fromPos, animate, left);
		this.syncBar();
	}

	/** The point of the ground under a point of the page. */
	private groundAt(x: number, y: number): Vec3 | null {
		const { e, dir } = this.ray(x, y);
		const t = (this.deck - e.y) / dir.y;
		return dir.y > 0 && t > 0 ? { x: e.x + dir.x * t, y: this.deck, z: e.z + dir.z * t } : null;
	}

	/** Model: the camera changed so that the ground that was under one point of the page is under another one now. */
	private hold(from: { x: number; y: number }, to: { x: number; y: number }, patch: Partial<Camera> = {}): void {
		const a = this.groundAt(from.x, from.y);
		this.cam = { ...this.cam, ...patch };
		const b = this.groundAt(to.x, to.y);
		if (!a || !b) return;
		// Not out of sight of the model.
		const far = this.size || Infinity;
		const keep = (v: number) => Math.max(-far, Math.min(far, v));
		this.cam.target = { x: keep(this.cam.target.x + a.x - b.x), y: this.deck, z: keep(this.cam.target.z + a.z - b.z) };
	}

	/** How near and how far the eye may go. */
	private far(dist: number): number {
		// Down to the smallest card there is, whatever its size.
		if (this.cam.deep) return Math.max(Math.min(...[...this.steps!.places.values()].map((p) => p.lid.half.x)) * 2, Math.min(Math.max(4000, this.size * 5), dist));
		return Math.max(150, Math.min(this.model ? Math.max(4000, this.size * 5) : 200000, dist));
	}

	/** The share of the view a room fills (0: out of sight). */
	private share(p: Place): number {
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const [ax, e, focal] = [axes(this.cam), eye(this.cam), this.focal()];
		const box = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
		for (const c of lotCorners(p.lot)) {
			const q = project(c, this.cam, w / 2, h / 2, focal, ax, e);
			// Partly behind the eye: it stands right over it.
			if (!q) return 1;
			[box.l, box.r, box.t, box.b] = [Math.min(box.l, q.x), Math.max(box.r, q.x), Math.min(box.t, q.y), Math.max(box.b, q.y)];
		}
		if (box.r < 0 || box.l > w || box.b < 0 || box.t > h) return 0;
		return Math.max((box.r - box.l) / w, (box.b - box.t) / h);
	}

	/** Model: rooms near enough open, the others shut; their cards on the way up or down. True while one moves. */
	private lids(): boolean {
		const m = this.model!;
		const now = performance.now();
		// The first time, and on a very large map, at once.
		const step = this.lifting && this.blocks.size <= MANY ? Math.min(0.1, (now - this.lifting) / LIFT_MS) : 1;
		const first = !this.lifting;
		// On the way back to the whole map the rooms shut as if they had never been opened.
		const home = !!this.fly && !this.focus;
		const held = new Set(this.focus ? [this.focus, ...roomsOf(m, this.focus)] : []);
		const seen = new Set<string>();
		let moving = false;
		let changed = first;
		// Mothers come first in the list.
		for (const id of m.depth.keys()) {
			const p = m.places.get(id);
			if (!p?.opens) continue;
			const was = this.lift.get(id) ?? 0;
			const inSight = p.room === TOP || seen.has(p.room);
			const want = inSight && stands(this.share(p), !home && this.opened.has(id), held.has(id)) ? 1 : 0;
			if (want) this.opened.add(id);
			else this.opened.delete(id);
			// Where it should be already: it stays (it went down and up again, and the view never rested).
			const t = !inSight ? 0 : want === was ? was : want > was ? Math.min(1, was + step) : Math.max(0, was - step);
			if (t > 0) seen.add(id);
			if (t !== was) changed = true;
			if (t !== want) moving = true;
			this.lift.set(id, t);
		}
		if (!changed) {
			this.lifting = now;
			return false;
		}
		for (const b of this.blocks.values()) {
			const p = m.places.get(b.id)!;
			const { pos, half } = p.opens ? lifted(p, smooth(this.lift.get(b.id) ?? 0)) : p.sign;
			this.pos.set(b.id, pos);
			b.half = half;
			b.high = half.z / half.x;
		}
		if (first || seen.size !== this.seen.size || [...seen].some((r) => !this.seen.has(r))) {
			this.seen = seen;
			this.buildWalls();
		}
		this.stale = true;
		this.lifting = now;
		return moving;
	}

	/** Columns: the card near the middle, with its mother on one side and its children on the other. */
	private beside(id: string, yaw: number, fromPos: Map<string, Vec3>, animate: boolean, left: string | null): void {
		const kids = this.tree.kids(id).filter((k) => this.placed.parent.get(k) === id);
		const near = kids.sort((a, b) => Math.hypot(...this.gapTo(a, id)) - Math.hypot(...this.gapTo(b, id))).slice(0, 4);
		const all = this.fit([id, ...pathTo(this.placed, id).slice(-2), ...near], { ...this.cam, yaw, pitch: 0.12 });
		const most = Math.max(600, this.focal() * 1.7);
		const me = this.placed.pos.get(id)!;
		// Nearer when all of them would be too small to read: the card then stays in sight.
		const k = Math.min(1, most / all.dist);
		this.flyTo({ ...all, dist: Math.min(all.dist, most), target: { x: me.x + (all.target.x - me.x) * k, y: me.y + (all.target.y - me.y) * k, z: me.z } }, fromPos, animate, left);
		this.syncBar();
	}

	private gapTo(a: string, b: string): [number, number] {
		const [p, q] = [this.placed.pos.get(a)!, this.placed.pos.get(b)!];
		return [p.x - q.x, p.y - q.y];
	}

	/** In front of a card, near enough to read it at once. */
	private closeUp(id: string, yaw: number, fromPos: Map<string, Vec3>, animate: boolean, left: string | null): void {
		const b = this.blocks.get(id);
		if (!b) return;
		if (this.inside) return this.walkUp(b, animate);
		const me = this.placed.pos.get(id)!;
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const wide = 2 * Math.max(b.half.x, b.half.z);
		// Furnished rooms: with the object under the card, and what it stands on.
		const under = this.furnished?.loci.has(id) && this.furnished.roomOf.get(id) !== id ? this.options().cardWidth * UNDER : 0;
		const tall = wide * b.high;
		const near = Math.max(wide / (0.42 * w), under ? (tall + under) / (0.74 * h) : tall / (0.5 * h)) * this.focal() + Math.min(b.half.x, b.half.z);
		const dist = near * (this.present?.dist ?? 1);
		this.flyTo({ yaw, pitch: 0.14, dist, target: { ...me, y: me.y + under / 2 } }, fromPos, animate, left);
		this.near = near;
		this.syncBar();
	}

	/** Zoomed in or out while presenting: the next cards are seen from as near. */
	private keepDistance(): void {
		if (this.present && this.near && !this.fly) this.present.dist = Math.max(0.5, Math.min(3, this.cam.dist / this.near));
	}

	// ---------- presenting ----------

	private readingOrder(): string[] {
		return (this.towers?.order ?? readingWalk(this.tree.tops, this.tree.kids)).filter((id) => this.blocks.has(id));
	}

	private togglePresent(): void {
		if (this.present) {
			this.present.bar.destroy();
			this.present = null;
			this.near = 0;
		} else {
			const order = () => this.present?.order ?? [];
			const cards = this.readingOrder();
			const first = this.focus ?? cards[0];
			if (!first) return;
			this.near = 0;
			this.present = { order: cards, dist: 1, turns: 0, bar: null as never };
			this.present.bar = new PresentBar(this.el, {
				t: (k, v) => this.t(k, v),
				titleOf: (id) => this.titleOf(id),
				state: () => ({ at: order().indexOf(this.focus ?? ""), of: order().length, sides: this.sides() }),
				step: (by) => {
					const id = order()[order().indexOf(this.focus ?? "") + by];
					if (id) this.focusOn(id, true);
				},
				show: (id) => this.focusOn(id, true),
				turn: () => this.turnRound(),
				stop: () => this.togglePresent(),
			});
			this.focusOn(first, true);
		}
		this.el.toggleClass("is-presenting", !!this.present);
		this.el.querySelector(".opc-3d-present")?.toggleClass("is-active", !!this.present);
	}

	/** The same card from another side; the cards after it are seen from there too. */
	private turnRound(): void {
		if (!this.present || !this.focus) return;
		this.present.turns++;
		if (this.towers || this.columns || this.model || this.kind === "sphere") return this.focusOn(this.focus, true);
		this.keepDistance();
		const to = this.fly?.keys.at(-1) ?? this.cam;
		this.flyTo({ ...to, yaw: to.yaw + Math.PI / 2 }, this.pos, true, this.focus);
		this.syncBar();
	}

	/** The cards the arrows lead to, as they lie on the screen round the one shown. */
	private sides(): Partial<Record<Side, string>> {
		const id = this.focus;
		const me = id && this.placed.pos.get(id);
		if (!id || !me) return {};
		const p = this.placed.parent.get(id);
		const mates = p === TOP || p === undefined ? this.tree.tops : this.tree.kids(p);
		const kids = this.tree.kids(id).filter((k) => this.placed.parent.get(k) === id);
		const { f, r, d } = axes(this.fly?.keys.at(-1) ?? this.cam);
		// On a tower: the same side, or round one corner (2: the side behind).
		const turnTo = (k: string) => Math.abs((this.towers?.side.get(k) ?? 0) - (this.towers?.side.get(id) ?? 0)) & 3;
		const at = (k: string, kin: boolean) => {
			const q = this.placed.pos.get(k)!;
			const v = { x: q.x - me.x, y: q.y - me.y, z: q.z - me.z };
			const deep = Math.abs(v.x * f.x + v.y * f.y + v.z * f.z);
			const [x, y] = [v.x * r.x + v.y * r.y + v.z * r.z, v.x * d.x + v.y * d.y + v.z * d.z];
			// One right behind or before the card counts as being far on its side.
			return { id: k, x: x * (1 + deep / 5000), y, kin };
		};
		return sidesOf([...(p && p !== TOP ? [at(p, true)] : []), ...kids.map((k) => at(k, true)), ...mates.filter((k) => k !== id && this.placed.pos.has(k) && turnTo(k) !== 2).map((k) => at(k, !!this.towers && turnTo(k) === 0))]);
	}

	/** The view in front of the face nearest to a direction, turned a little. */
	private facing(yaw: number): number {
		return Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2) + 0.3;
	}

	/** Of the four sides, the one from which the fewest blocks stand before a card. */
	private clearest(id: string, yaw: number): number {
		const p = this.placed.pos.get(id)!;
		let best = yaw;
		let least = Infinity;
		for (const turn of [0, 1, -1, 2]) {
			const y = yaw + (turn * Math.PI) / 2;
			const e = eye({ yaw: y, pitch: 0.2, dist: this.focal() * 1.15, target: p });
			const dir = { x: p.x - e.x, y: p.y - e.y, z: p.z - e.z };
			let n = 0;
			for (const b of this.blocks.values()) {
				const t = b.id === id ? null : hitBox(e, dir, this.placed.pos.get(b.id)!, b.half);
				if (t !== null && t < 1) n++;
			}
			if (n < least) [least, best] = [n, y];
		}
		return best;
	}

	/** The card flown to, whole: its links work and its pictures show. */
	private showReading(): void {
		this.reader?.unload();
		this.reader = null;
		this.readEl?.remove();
		this.readEl = null;
		const n = this.focus ? this.node(this.focus) : undefined;
		if (!n) return;
		if (!this.options().reading) {
			// Folded away: a button brings it back.
			this.readEl = this.button(this.el, "read-open", "book-open", this.t("space.reading.on"), () => {
				this.setOptions({ reading: true });
				this.fillPanel();
				this.showReading();
			});
			return;
		}
		const el = (this.readEl = this.el.createDiv({ cls: "opc-3d-read" }));
		this.button(el, "read-close", "x", this.t("space.reading.off"), () => {
			this.setOptions({ reading: false });
			this.fillPanel();
			this.showReading();
		});
		this.reader = new Component();
		this.reader.load();
		const card = el.createDiv({ cls: "opc-columns-card opc-3d-read-card", attr: { dir: "auto", "data-id": n.id } });
		const font = this.faces.canvasFontSize();
		void this.faces.fill(card, n, { actual: false, font, canvasFont: font }, this.reader);
		this.faces.tintBackground(card);
	}

	private up(): void {
		if (this.inside) {
			// From a card to the room's door on the other side of which its mother hangs.
			const mother = this.focus ? this.placed.parent.get(this.focus) : this.here;
			if (mother && this.placed.pos.has(mother)) this.focusOn(mother, true);
			else this.home(true);
			return;
		}
		if (!this.focus) return;
		const p = this.placed.parent.get(this.focus);
		if (!p || p === TOP) this.home(true);
		else this.focusOn(p, true);
	}

	// ---------- walking through furnished rooms ----------

	/** Into a room, whichever way leads there, to where one sees it whole. */
	enterRoom(id: string, animate = true): void {
		const s = this.inside;
		if (!s?.sites.has(id)) return;
		if (this.present) this.togglePresent();
		this.focus = null;
		this.keep.clear();
		this.showReading();
		this.walkTo(this.arrival ?? standIn(s, id), id, animate);
		this.arrival = null;
		this.syncBar();
	}

	/** Up to a card, with its object under it, as near as the room lets the eye stand. */
	private walkUp(b: Block, animate: boolean): void {
		const s = this.inside!;
		const c = this.options().cardWidth;
		const room = s.roomOf.get(b.id)!;
		const site = s.sites.get(room)!;
		const me = s.pos.get(b.id)!;
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const under = (s.under.get(b.id) ?? 0) * c;
		const tall = 2 * b.half.y;
		const near = Math.max(c / (0.42 * w), (tall + under) / (0.74 * h)) * this.focal() * (this.present?.dist ?? 1);
		const yaw = ((s.side.get(b.id) ?? 0) * Math.PI) / 2 + [0.16, 0.6, -0.6][(this.present?.turns ?? 0) % 3]!;
		const mid = { ...me, y: me.y + under / 2 };
		// As far back as wished, but never into the wall behind.
		let e = mid;
		for (let k = near; k > c * 0.6; k *= 0.94) {
			e = { x: mid.x + Math.sin(yaw) * k, y: mid.y, z: mid.z + Math.cos(yaw) * k };
			const q = keepIn(site, e, 0.3 * c);
			if (Math.hypot(q.x - e.x, q.z - e.z) < 1) break;
		}
		e = keepIn(site, e, 0.3 * c);
		const far = Math.hypot(e.x - mid.x, e.z - mid.z);
		const to = lookFrom(e, Math.atan2(e.x - mid.x, e.z - mid.z), Math.atan2(mid.y - e.y, far), c);
		this.near = near;
		this.walkTo(this.arrival ?? to, room, animate);
		this.arrival = null;
		this.syncBar();
	}

	/** Walks to a place in a room: through every door on the way; to one far off, at once. */
	private walkTo(to: Camera, room = this.here, animate = true): void {
		const s = this.inside!;
		this.mark(to, room);
		const between = s.sites.has(this.here) ? roomsBetween(s, this.here, room) : [room];
		if (!animate || between.length > 4 || !between.includes(this.here)) {
			const jump = () => {
				if (this.destroyed || this.inside !== s) return;
				this.stage.removeClass("is-fading");
				this.cam = to;
				this.here = room;
				this.fly = null;
				this.doors.clear();
				this.setDims();
				this.syncBar();
				this.later();
			};
			if (!animate) return jump();
			this.fly = null;
			this.stage.addClass("is-fading");
			window.setTimeout(jump, 160);
			return;
		}
		const keys: Camera[] = [{ ...this.cam }];
		/** In a room with galleries: round them and over the stairs. */
		const brisk = new Set<number>();
		const foot = (id: string, end: Camera) => {
			for (const k of onFoot(s, s.sites.get(id)!, eyeAt(keys.at(-1)!), eyeAt(end))) brisk.add(keys.push(k) - 1);
		};
		const doors: { id: string; key: number }[] = [];
		for (let i = 1; i < between.length; i++) {
			const back = s.doorways.get(between[i - 1]!)?.mother === between[i];
			const id = back ? between[i - 1]! : between[i]!;
			const pass = throughDoor(s, id, back);
			foot(between[i - 1]!, pass[0]!);
			doors.push({ id, key: keys.length });
			keys.push(...pass);
		}
		foot(room, to);
		keys.push(to);
		// At one speed, however long the way; turning takes time too.
		const o = this.options();
		const at = [0];
		for (let i = 1; i < keys.length; i++) {
			const [a, b] = [eyeAt(keys[i - 1]!), eyeAt(keys[i]!)];
			const flat = Math.hypot(b.x - a.x, b.z - a.z);
			// Straight up or down is a lift: faster than on foot, and never long.
			const far = flat < 0.01 * o.cardWidth ? Math.min(8, (Math.abs(b.y - a.y) / o.cardWidth) * 0.5) : Math.hypot(flat, b.y - a.y) / o.cardWidth;
			const turn = Math.abs(Math.atan2(Math.sin(keys[i]!.yaw - keys[i - 1]!.yaw), Math.cos(keys[i]!.yaw - keys[i - 1]!.yaw)));
			// Round a gallery and over its stairs at a brisk pace: the way is long.
			const pace = brisk.has(i) ? 0.55 : 1;
			at.push(at[i - 1]! + Math.max(1, pace * far * (26000 / o.walkSpeed), pace * turn * (32000 / o.turnSpeed), i === doors[0]?.key ? SWING_MS : 0));
		}
		const ms = Math.max(FLY_MS, at.at(-1)!);
		this.way = doors;
		this.fly = { keys, rooms: between, fromPos: this.pos, toPos: this.pos, still: true, t0: performance.now(), walk: { at: at.map((x) => x / at.at(-1)!), ms } };
		this.loop();
	}

	/** The doors gone through on this walk, and the key each comes before. */
	private way: { id: string; key: number }[] = [];

	/** Steps forward or back; against an open door, through it. */
	private stride(by: number, glide = false): void {
		const s = this.inside!;
		const site = s.sites.get(this.here);
		if (!site || this.fly?.rooms.length! > 1) return;
		const c = this.options().cardWidth;
		const from = (glide && this.fly?.keys.at(-1)) || this.cam;
		const e = eyeAt(from);
		const lv = levelsOf(s, site);
		const feet = settle(lv, feetOf(s, site, e));
		const to = { x: e.x - Math.sin(from.yaw) * by, y: toEye(s, site, feet).y, z: e.z - Math.cos(from.yaw) * by };
		const kept = keepIn(site, to, 0.35 * c);
		const end = toRoom(site, kept);
		// On a level of its own: along the gallery, over the stairs, never off the edge.
		const q = lv.ups.length > 1 ? toEye(s, site, walk(lv, feet, end.x / c, end.z / c)) : kept;
		if (by > 0 && Math.hypot(kept.x - to.x, kept.z - to.z) > 0.25 * by) {
			const door = this.doorAhead(e, from.yaw, 0.8);
			if (door) return door === this.here ? this.leave() : this.enterRoom(door);
		}
		this.focus = null;
		this.showReading();
		const cam = lookFrom(q, from.yaw, by ? from.pitch * 0.9 : from.pitch, from.dist);
		if (glide) return this.walkTo(cam);
		this.cam = cam;
		this.later();
	}

	/** Out of the room, to before its door. */
	private leave(): void {
		const mother = this.inside!.doorways.get(this.here)?.mother;
		if (mother === undefined) return;
		if (this.placed.pos.has(this.here)) this.focusOn(this.here, true);
		else this.enterRoom(mother);
	}

	/** The middle of a doorway, seen from this room. */
	private doorOf(id: string): Vec3 {
		const { path } = this.inside!.doorways.get(id)!;
		return id === this.here ? path.at(-1)! : path[0]!;
	}

	/** The door before the eye, no farther than `reach` widths of a card. */
	private doorAhead(e: Vec3, yaw: number, reach: number): string | null {
		const s = this.inside!;
		const site = s.sites.get(this.here);
		if (!site) return null;
		const c = this.options().cardWidth;
		let best: string | null = null;
		let near = reach * c;
		for (const id of [...site.doors.map((d) => d.id), ...(s.doorways.has(this.here) ? [this.here] : [])]) {
			const p = this.doorOf(id);
			const [x, z] = [p.x - e.x, p.z - e.z];
			// One on another level is not before one.
			if (Math.abs(p.y - eyeOver(s, site) * c - e.y) > 0.6 * c) continue;
			const far = Math.hypot(x, z);
			if (far < near && (-Math.sin(yaw) * x - Math.cos(yaw) * z) / (far || 1) > 0.86) [near, best] = [far, id];
		}
		return best;
	}

	/** A tap on a doorway goes through it; on the floor, there. */
	private walkOver(x: number, y: number): void {
		const s = this.inside!;
		const site = s.sites.get(this.here);
		if (!site) return;
		const c = this.options().cardWidth;
		const { e, dir } = this.ray(x, y);
		const door = this.doorHit(e, dir);
		if (door) return door === this.here ? this.leave() : this.enterRoom(door);
		if (site.ups.length > 1) return this.climbOver(e, dir);
		if (dir.y <= 0) return;
		const t = (site.floor - e.y) / dir.y;
		const at = { x: e.x + dir.x * t, y: site.floor - eyeOver(s, site) * c, z: e.z + dir.z * t };
		if (!isIn(site, { ...at, y: site.floor })) return;
		const p = keepIn(site, at, 0.35 * c);
		const f = this.focus && this.pos.get(this.focus);
		const far = f ? Math.hypot(p.x - f.x, p.z - f.z) : 0;
		// Still looking at the card before one.
		this.walkTo(f && far > 1 ? lookFrom(p, Math.atan2(p.x - f.x, p.z - f.z), Math.atan2(f.y - p.y, far), c) : lookFrom(p, this.cam.yaw, 0, c));
	}

	/** A tap in a room with galleries: on a floor, there on foot; on the stairs, up or down them. */
	private climbOver(e: Vec3, dir: Vec3): void {
		const s = this.inside!;
		const site = s.sites.get(this.here)!;
		const c = this.options().cardWidth;
		const lv = levelsOf(s, site);
		const [a, b] = [toRoom(site, e), toRoom(site, { x: e.x + dir.x * c, y: e.y + dir.y * c, z: e.z + dir.z * c })];
		const at = floorSeen(lv, { x: a.x / c, z: a.z / c, up: a.y / c }, { x: (b.x - a.x) / c, z: (b.z - a.z) / c, up: (b.y - a.y) / c });
		if (!at) return;
		let to = at;
		const near = lv.ups.find((u) => Math.abs(u - at.up) < 0.02);
		if (near === undefined) {
			// A step: to the end of that flight one is not at.
			const k = lv.ups.filter((u) => u < at.up).length - 1;
			const up = levelOf(lv, settle(lv, feetOf(s, site, e))) <= k;
			to = { x: at.x, z: (up ? -1 : 1) * (lv.run + 0.4), up: lv.ups[up ? k + 1 : k]! };
		}
		const p = keepIn(site, toEye(s, site, to), 0.35 * c);
		this.walkTo(lookFrom(p, near === undefined ? ((site.turn + 3) * Math.PI) / 2 : this.cam.yaw, 0, c));
	}

	/** The doorway of this room a line of sight goes to. */
	private doorHit(e: Vec3, dir: Vec3): string | null {
		const s = this.inside!;
		const site = s.sites.get(this.here);
		if (!site) return null;
		const c = this.options().cardWidth;
		for (const id of [...site.doors.map((d) => d.id), ...(s.doorways.has(this.here) ? [this.here] : [])]) {
			const way = s.doorways.get(id)!;
			const p = this.doorOf(id);
			const turn = id === this.here ? way.dirs.at(-1)! : way.dirs[0]!;
			const [nx, nz] = [Math.round(Math.sin((turn * Math.PI) / 2)), Math.round(Math.cos((turn * Math.PI) / 2))];
			const den = dir.x * nx + dir.z * nz;
			if (Math.abs(den) < 1e-9) continue;
			const t = ((p.x - e.x) * nx + (p.z - e.z) * nz) / den;
			if (t <= 0) continue;
			const q = { x: e.x + dir.x * t, y: e.y + dir.y * t, z: e.z + dir.z * t };
			const across = Math.abs((q.x - p.x) * nz - (q.z - p.z) * nx);
			if (across < (DOOR.w / 2 + 0.05) * c && p.y - q.y > -0.02 * c && p.y - q.y < DOOR.h * c) return id;
		}
		return null;
	}

	/** Where the eye is, which doors swing, what is seen: before every frame inside. True while a door moves. */
	private tend(now: number): boolean {
		const s = this.inside!;
		const e = eyeAt(this.cam);
		const f = this.fly;
		if (f?.walk && this.way.length) {
			const t = Math.min(1, (now - f.t0) / f.walk.ms);
			const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
			this.way.forEach((d, i) => {
				// It opens as one walks up to it, and shuts once the next one is reached.
				const from = f.walk!.at[d.key - 1]!;
				const until = this.way[i + 1] ? f.walk!.at[this.way[i + 1]!.key]! : 1;
				if (eased >= from * 0.999 && eased < until) this.doors.set(d.id, { open: this.doors.get(d.id)?.open ?? 0, want: 1 });
				else if (this.doors.has(d.id)) this.doors.get(d.id)!.want = 0;
			});
			const at = f.rooms.find((id) => isIn(s.sites.get(id)!, e));
			if (at !== undefined && at !== this.here) {
				this.here = at;
				this.syncBar();
			}
		} else if (!f) {
			const ahead = this.doorAhead(e, this.cam.yaw, OPENS);
			for (const [id, d] of this.doors) if (id !== ahead) d.want = 0;
			if (ahead) this.doors.set(ahead, { open: this.doors.get(ahead)?.open ?? 0, want: 1 });
		}
		const dt = this.doorLast ? Math.min(60, now - this.doorLast) : 16;
		let moving = false;
		for (const [id, d] of this.doors) {
			if (d.open !== d.want) moving = true;
			d.open = d.want ? Math.min(1, d.open + dt / SWING_MS) : Math.max(0, d.open - dt / SWING_MS);
			if (!d.open && !d.want) this.doors.delete(id);
		}
		this.doorLast = moving ? now : 0;
		// Seen: this room, the way in to it, and all that lies behind doors that are not shut.
		const seen = new Set([this.here]);
		for (let grew = true; grew; ) {
			grew = false;
			for (const [id, d] of this.doors) {
				const m = s.doorways.get(id)?.mother;
				if (!m || (!d.open && !d.want) || seen.has(id) === seen.has(m)) continue;
				seen.add(id).add(m);
				grew = true;
			}
		}
		const key = [...seen].sort().join();
		if (key !== this.built) {
			this.built = key;
			this.shown = seen;
			this.buildWalls();
			this.gone = new Set([...s.sites.keys()].filter((id) => !seen.has(id)));
			this.setDims();
		}
		const at = s.sites.get(this.here);
		const near = [...(at?.doors.map((d) => d.id) ?? []), this.here, ...[...seen].flatMap((id) => (id === this.here ? [] : (s.sites.get(id)?.doors.map((d) => d.id) ?? []))), ...seen];
		this.gl.setTubes(doorLeaves(s, [...new Set(near)].filter((id) => s.doorways.has(id)).map((id) => ({ id, open: smooth(this.doors.get(id)?.open ?? 0) })), this.insideColors()), true);
		return moving;
	}

	private insideColors() {
		const [bg, text] = [this.background, this.paint.read("var(--text-normal)", [0.2, 0.2, 0.2])];
		const mixed = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
		const quiet = this.options().tones === "calm";
		return { tone: (c: Rgb) => mixed(quiet ? calm(c) : c, bg, 0.1), of: this.branchColors(), dark: mixed(bg, text, 0.42) };
	}

	/** Turns the view: round what it looks at, or, inside a room, on the spot. */
	private turnView(yaw: number, pitch: number): void {
		const p = clampPitch(this.cam.pitch + pitch);
		if (this.model) this.cam = { ...this.cam, yaw: this.cam.yaw + yaw, pitch: (this.tilt = modelPitch(this.cam.pitch + pitch)) };
		else if (this.inside) this.cam = lookFrom(eyeAt(this.cam), this.cam.yaw - yaw, clampPitch(this.cam.pitch - pitch), this.cam.dist);
		else this.cam = { ...this.cam, yaw: this.cam.yaw + yaw, pitch: p };
	}

	private zoomBy(k: number): void {
		if (this.inside) return this.stride(-Math.log(k) * 1.6 * this.options().cardWidth);
		const r = this.stage.getBoundingClientRect();
		this.land(r.left + r.width / 2, r.top + r.height / 2);
		this.cam = { ...this.cam, dist: this.far(this.cam.dist * k) };
		this.settle(300);
		this.later();
	}

	/** The eye's way to another room: along the branch, through its windows (none: straight there). */
	private through(left: string | null): { keys: Camera[]; rooms: string[] } {
		const { house } = this;
		const from = left && house?.roomOf.get(left);
		const to = this.focus && house?.roomOf.get(this.focus);
		if (!house || !from || !to || from === to) return { keys: [], rooms: to ? [to] : [] };
		const up = this.placed.parent.get(from) === to;
		if (!up && this.placed.parent.get(to) !== from) return { keys: [], rooms: [to] };
		const bridges = (this.city ?? this.furnished)?.bridges;
		if (bridges) {
			// Over the bridge, looking along it.
			const { a, b } = bridges.get(up ? from : to)!;
			const k = up ? -1 : 1;
			return { keys: [{ yaw: Math.atan2((a.x - b.x) * k, (a.z - b.z) * k), pitch: 0.5, dist: this.options().cardWidth * 4.5, target: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 } }], rooms: [] };
		}
		const ways: Turn3[] = (house.ways.get(up ? from : to) ?? []).filter((w) => !w.bend);
		const list = up ? [...ways].reverse() : ways;
		let yaw = this.cam.yaw;
		const keys = list.map((w): Camera => {
			const k = up ? -1 : 1;
			if (!w.way.y) yaw = Math.atan2(-w.way.x * k, -w.way.z * k);
			return { yaw, pitch: w.way.y ? Math.sign(w.way.y * k) * 1.25 : 0, dist: 170, target: w.at };
		});
		const rooms = [from, ...ways.map((w) => w.room)];
		return { keys, rooms: up ? [to, ...ways.slice(0, -1).map((w) => w.room).filter((r) => r !== to), from].reverse() : rooms };
	}

	private flyTo(to: Camera, fromPos: Map<string, Vec3>, animate: boolean, left: string | null = null): void {
		if (this.arrival) to = this.arrival;
		this.arrival = null;
		this.mark(to);
		this.growing = null;
		if (this.steps) {
			const by = new Map<string, { from: Half; to: Half }>();
			for (const b of this.blocks.values()) {
				const half = this.steps.places.get(b.id)?.lid.half;
				if (half && half.x !== b.half.x) by.set(b.id, { from: b.half, to: half });
			}
			if (animate && this.blocks.size <= MANY) this.growing = by;
			else for (const [id, h] of by) this.blocks.get(id)!.half = h.to;
			if (by.size) this.stale = true;
		}
		if (!animate) {
			this.cam = to;
			if (this.model) this.lifting = 0;
			else this.pos = new Map(this.placed.pos);
			this.fly = null;
			this.stale = true;
			this.setDims();
			this.draw();
			return;
		}
		// A large map keeps its data: the cards take their new places at once, the eye flies.
		const same = (!!this.model && !this.steps) || [...this.placed.pos].every(([id, p]) => {
			const q = fromPos.get(id);
			return q && Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + Math.abs(q.z - p.z) < 0.5;
		});
		if (same || this.blocks.size > MANY) {
			if (!this.model || this.steps) this.pos = new Map(this.placed.pos);
			fromPos = this.pos;
		}
		this.stale ||= !same;
		this.setDims();
		const way = this.through(left);
		// Two small places far from each other: up first, so that where they lie is seen.
		const [p, q] = [this.cam.target, to.target];
		const away = Math.hypot(p.x - q.x, p.z - q.z);
		if (to.deep && away > 6 * Math.max(this.cam.dist, to.dist)) way.keys.push({ ...to, yaw: this.cam.yaw, dist: away * 1.1, target: { x: (p.x + q.x) / 2, y: Math.min(p.y, q.y), z: (p.z + q.z) / 2 } });
		this.fly = { keys: [{ ...this.cam }, ...way.keys, to], rooms: way.rooms, fromPos, toPos: new Map(this.placed.pos), still: fromPos === this.pos, t0: performance.now() };
		this.loop();
	}

	// ---------- frames ----------

	/** Draws at the next frame (once, however many moves ask for it). */
	private later(): void {
		this.loop();
	}

	/** One frame loop for the fly-to animation and the auto spin; it stops when neither runs. */
	private loop(): void {
		if (this.frame || this.destroyed) return;
		const step = (now: number) => {
			this.frame = 0;
			if (this.destroyed) return;
			let again = false;
			if (this.fly) {
				const f = this.fly;
				const legs = f.keys.length - 1;
				const walk = f.walk;
				const t = Math.min(1, (now - f.t0) / (walk?.ms ?? FLY_MS + (legs - 1) * 650));
				const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
				const leg = Math.min(legs - 1, Math.floor(e * legs));
				if (walk) {
					let i = 1;
					while (i < legs && walk.at[i]! < e) i++;
					const [a, b] = [f.keys[i - 1]!, f.keys[i]!];
					const k = Math.min(1, (e - walk.at[i - 1]!) / (walk.at[i]! - walk.at[i - 1]! || 1));
					const [p, q] = [eyeAt(a), eyeAt(b)];
					const m = mix(a, b, k);
					this.cam = lookFrom({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, z: p.z + (q.z - p.z) * k }, m.yaw, m.pitch, m.dist);
				} else this.cam = mix(f.keys[leg]!, f.keys[leg + 1]!, e * legs - leg);
				if (!f.still) {
					const pos = new Map<string, Vec3>();
					for (const [id, b] of f.toPos) {
						const a = f.fromPos.get(id) ?? b;
						pos.set(id, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z + (b.z - a.z) * e });
					}
					this.pos = pos;
					this.stale = true;
				}
				if (this.growing) {
					for (const [id, h] of this.growing) {
						const b = this.blocks.get(id);
						const k = t >= 1 ? 1 : e;
						const on = (u: number, v: number) => (k === 1 ? v : u * (v / u) ** k);
						if (b) b.half = { x: on(h.from.x, h.to.x), y: on(h.from.y, h.to.y), z: on(h.from.z, h.to.z) };
					}
					if (this.growing.size) this.stale = true;
					if (t >= 1) this.growing = null;
				}
				if (t >= 1) {
					this.fly = null;
					again = true; // once more at rest: sharp texts, and the arrows
					this.syncBar();
				} else again = true;
			}
			if (this.options().autoSpin && !this.pointers.size && !this.present && !this.inside && !this.model) {
				const dt = this.spinLast ? Math.min(0.1, (now - this.spinLast) / 1000) : 0;
				if (!this.fly) this.cam = { ...this.cam, yaw: this.cam.yaw + SPIN_SPEED * dt };
				again = true;
			}
			this.spinLast = again && this.options().autoSpin ? now : 0;
			if (this.inside && this.tend(now)) again = true;
			this.draw();
			if (again && !this.frame) this.frame = requestAnimationFrame(step);
		};
		this.frame = requestAnimationFrame(step);
	}

	private spinLoop(): void {
		this.spinLast = 0;
		this.loop();
	}

	private dimmed(id: string): boolean {
		// Round a tower nothing fades: what stands before the eye is another room, and that is left out.
		return this.focus !== null && !this.towers && !this.model && !this.keep.has(id);
	}

	/** Which blocks and branches are faded (not of the branch flown to). */
	private setDims(): void {
		const out = (room: string | null | undefined) => !!room && this.gone.has(room);
		for (const b of this.blocks.values()) b.dim = this.dimmed(b.of);
		if (this.inside) return this.gl.setDims(this.levels(), null);
		const { segs, sides } = this.round();
		this.gl.setDims(this.levels(), this.pieces.map((p) => (out(p.room) ? 2 : this.dimmed(p.id) ? 1 : this.crowded() ? CUT : 0)), tubeVerts(segs, sides));
	}

	/** How each block shows: whole, faded, or not at all. */
	private levels(): number[] {
		return [...this.blocks.values()].map((b) => (this.out(b) ? 2 : b.dim ? 1 : 0));
	}

	/** Close cards, or one shown alone: what stands before it goes, its own branch too. */
	private crowded(): boolean {
		return this.focus !== null && !this.city && !this.furnished && (!!this.present || !!this.towers || (!this.house && this.kind === "close"));
	}

	/** The blocks that stand before the card looked at. */
	private sortBlocks(f: Vec3, e: Vec3): void {
		const cut = this.towers ? 0 : this.cutAt();
		const crowded = this.crowded();
		const now = new Set<string>();
		if (cut) for (const b of this.blocks.values()) {
			if (b.id === this.focus || (!b.dim && !crowded)) continue;
			const p = this.pos.get(b.id)!;
			// Beside the card a block may stay, as long as its middle is not nearer.
			if ((p.x - e.x) * f.x + (p.y - e.y) * f.y + (p.z - e.z) * f.z < cut - (b.dim ? 0 : this.options().cardWidth * 0.6)) now.add(b.id);
		}
		// On the walls of a furnished room: a card is not there for who stands behind it.
		if (this.furnished || this.inside) for (const b of this.blocks.values()) {
			const p = this.pos.get(b.id)!;
			const n = FACES[b.face ?? 0]!.n;
			if ((e.x - p.x) * n.x + (e.z - p.z) * n.z < 0) now.add(b.id);
		}
		if (now.size === this.before.size && [...now].every((b) => this.before.has(b))) return;
		this.before = now;
		this.gl.setDims(this.levels(), null);
	}

	private round(): { segs: number; sides: number } {
		return this.blocks.size > MANY ? { segs: 7, sides: 4 } : { segs: 24, sides: 8 };
	}

	/** Sends the blocks and branches to the graphics card (only when cards moved). */
	private send(): void {
		this.stale = false;
		const o = this.options();
		const boxes = new Float32Array(this.blocks.size * BOX_VERTS * BOX_STRIDE);
		const z = this.zoomed;
		for (const b of this.blocks.values()) {
			const h = b.high;
			writeBox(boxes, b.index * BOX_VERTS * BOX_STRIDE, this.framed(this.pos.get(b.id)!), z.k === 1 ? b.half : { x: b.half.x * z.k, y: b.half.y * z.k, z: b.half.z * z.k }, b.colors.fill, b.colors.edge, (f) => (b.face === f || (b.face === null && (!b.flat || f === 0 || f === 2)) ? faceUv(this.model ? 0 : f, h, b.cells.length > 0) : [0, 0, 0, 0]), this.cam.deep ? (8 * b.half.x * z.k) / (o.cardWidth * this.sizeOf(b.of).wide) : 4);
		}
		this.gl.setBoxes(boxes);
		// A branch leaves from the top and comes in from below, or the other way for one that grows
		// down: the sides, where the text is read, stay free.
		const down = (id: string, away: Vec3): boolean => (this.kind === "cone" ? true : (this.placed.grow?.get(id) ?? away).y > 0.2);
		const { segs, sides } = this.round();
		const each = tubeVerts(segs, sides) * TUBE_STRIDE;
		if (this.inside) {
			this.size = o.cardWidth * 60;
			this.setDims();
			return;
		}
		const tubes = new Float32Array(this.pieces.length * each);
		const colorOf = this.branchColors();
		if (this.house) this.route(this.house, tubes, each, colorOf);
		else this.pieces.forEach(({ id }, i) => {
			const p = this.placed.parent.get(id)!;
			const [from, to] = [this.blocks.get(p)!, this.blocks.get(id)!];
			const [a, b] = [this.pos.get(p)!, this.pos.get(id)!];
			if (this.columns) {
				// From the side toward the next level to the near side of the child, thinner the deeper.
				const out = o.columnsDown ? 5 : this.rtl ? 3 : 1;
				const into = o.columnsDown ? 4 : this.rtl ? 1 : 3;
				const r = o.cardWidth * Math.max(0.01, 0.022 * 0.85 ** ((this.placed.depth.get(id) ?? 1) - 1));
				writeTube(tubes, i * each, { a: facePoint(a, from.half, out), na: FACES[out]!.n, b: facePoint(b, to.half, into), nb: FACES[into]!.n, ra: r, rb: r * 0.8, color: colorOf(id) }, segs, sides);
				return;
			}
			const cell = from.cells.find((k) => k.id === id)?.cell;
			const away = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
			const len = Math.hypot(away.x, away.y, away.z) || 1;
			const way = { x: away.x / len, y: away.y / len, z: away.z / len };
			// On the sphere each branch leaves toward its child; else all leave from one side.
			const free = this.kind === "sphere" || this.kind === "close";
			const out = cell?.face ?? (this.kind === "close" ? faceToward(way) : free ? (way.y > 0 ? 5 : 4) : down(p, way) ? 5 : 4);
			const into = cell ? faceToward({ x: -way.x, y: -way.y, z: -way.z }) : this.kind === "close" ? faceToward({ x: -way.x, y: -way.y, z: -way.z }) : (free ? way.y > 0 : down(id, way)) ? 4 : 5;
			const depth = this.placed.depth.get(id) ?? 1;
			const r = o.cardWidth * Math.max(0.012, 0.04 * 0.72 ** (depth - 1));
			const start = cell ? facePoint(a, from.half, out, (cell.col + 0.5) / cell.cols, (cell.row + (cell.face < 4 ? 0.9 : 0.5)) / cell.rows) : facePoint(a, from.half, out);
			writeTube(tubes, i * each, { a: start, na: FACES[out]!.n, b: facePoint(b, to.half, into, 0.5, into < 4 ? 0.92 : 0.5), nb: FACES[into]!.n, ra: r, rb: r * 0.72, color: colorOf(id) }, segs, sides);
		});
		this.gl.setTubes(tubes);
		this.setDims();
		const all = [...this.pos.values()];
		this.size = all.length ? reach(all, this.model ? { x: 0, y: 0, z: 0 } : this.cam.target) * (this.model ? 1.3 : 1) : 0;
	}

	private framed(p: Vec3): Vec3 {
		const z = this.zoomed;
		return { x: (p.x - z.x) * z.k, y: (p.y - z.y) * z.k, z: (p.z - z.z) * z.k };
	}

	/** Infinite zoom: the picture brought near again when the eye has gone far from where it was made. */
	private bringNear(): void {
		const z = this.zoomed;
		if (!this.cam.deep) {
			if (z.k !== 1 || z.x || z.y || z.z) {
				this.zoomed = { k: 1, x: 0, y: 0, z: 0 };
				this.stale = true;
			}
			return;
		}
		const { dist, target: t } = this.cam;
		const now = dist * z.k;
		const off = Math.hypot(t.x - z.x, t.y - z.y, t.z - z.z) * z.k;
		if (now > 250 && now < 6000 && off < 4000) return;
		this.zoomed = { k: 1200 / dist, x: t.x, y: t.y, z: t.z };
		this.stale = true;
		this.buildWalls();
	}

	/** Neither the card nor one above it has a color. */
	private colorless(id: string | undefined): boolean {
		while (id && id !== TOP) {
			if (this.blocks.get(id)?.colors.own) return false;
			id = this.placed.parent.get(id);
		}
		return true;
	}

	/** A branch has its card's color, or the nearest one above it. */
	private branchColors(): (id: string) => Rgb {
		const color = new Map<string, Rgb>();
		const plain = this.paint.read("var(--text-muted)", [0.5, 0.5, 0.5]);
		const of = (id: string): Rgb => {
			const known = color.get(id);
			if (known) return known;
			const b = this.blocks.get(id);
			color.set(id, plain);
			const quarter = this.city?.buildings.get(id);
			const thing = (this.furnished ?? this.inside)?.loci.get(id);
			const c = !b ? plain : b.colors.own ? b.colors.edge : thing && this.colorless(id) ? HUES[thing.color]! : quarter && this.colorless(id) && this.placed.parent.get(id) !== TOP ? HUES[quarter.quarter]! : of(this.placed.parent.get(id) ?? TOP);
			color.set(id, c);
			return c;
		};
		return of;
	}

	/** Model: a room's own color (its card's), or one that sets it apart from its sisters and its mother. */
	private modelHues(): (id: string) => Rgb {
		const m = this.model!;
		const at = new Map<string, number>();
		const sisters = new Map<string, number>();
		for (const id of m.depth.keys()) {
			const p = m.places.get(id);
			if (!p?.opens) continue;
			const n = sisters.get(p.room) ?? 0;
			sisters.set(p.room, n + 1);
			at.set(id, (at.get(p.room) ?? -2) + 2 + n);
		}
		return (id) => {
			const c = this.blocks.get(id)?.colors;
			return c?.own ? c.edge : HUES[at.get(id)! % HUES.length]!;
		};
	}

	/** The branches of the modes with rooms: to each window, on through it, and to the card. */
	private route(house: House, out: Float32Array, each: number, colorOf: (id: string) => Rgb): void {
		const { segs, sides } = this.round();
		const width = this.options().cardWidth;
		let i = 0;
		for (let n = 0; n < this.pieces.length; ) {
			const { id } = this.pieces[n]!;
			const from = this.blocks.get(this.towers ? id : this.placed.parent.get(id)!)!;
			const to = this.blocks.get(this.city ? CORE + id : this.towers ? CAP + id : id)!;
			const ways = house.ways.get(id) ?? [];
			const [a, b] = [this.pos.get(from.id)!, this.pos.get(to.id)!];
			const toward = (p: Vec3, q: Vec3) => faceToward({ x: q.x - p.x, y: q.y - p.y, z: q.z - p.z });
			const face = this.furnished ? 4 : this.towers ? this.leaves(from, a, ways[0]?.at ?? b) : ways.length ? faceToward(ways[0]!.way) : toward(a, b);
			let at = facePoint(a, from.half, face, 0.5, 0.5);
			let na: Vec3 = FACES[face]!.n;
			const r = width * Math.max(0.014, 0.036 * 0.8 ** ((this.placed.depth.get(id) ?? 1) - 1)) * (this.towers ? 0.5 : 1);
			const color = colorOf(id);
			// On a tower: down onto its head, so no branch crosses its name.
			// In the citadel: along the bridge, to the foot of its building.
			const into = this.city ? faceToward({ x: a.x - b.x, y: 0, z: a.z - b.z }) : this.towers ? 4 : ways.length ? faceToward({ x: -ways.at(-1)!.way.x, y: -ways.at(-1)!.way.y, z: -ways.at(-1)!.way.z }) : toward(b, a);
			for (let k = 0; k <= ways.length; k++, n++) {
				const w = ways[k];
				const end = w ? w.at : facePoint(b, to.half, into, 0.5, into < 4 ? (this.city ? 0.99 : 0.92) : 0.5);
				const nb = w ? { x: -w.way.x, y: -w.way.y, z: -w.way.z } : FACES[into]!.n;
				writeTube(out, i++ * each, { a: at, na, b: end, nb, ra: r, rb: w ? r : r * 0.8, color }, segs, sides);
				at = end;
				if (w) na = w.way;
			}
		}
	}

	/** Where a branch leaves a tower's card: its border, on the side nearest a corner, so it never runs over a text. */
	private leaves(from: Block, at: Vec3, to: Vec3): number {
		const n = FACES[from.face!]!.n;
		const m = this.pos.get(CORE + this.house!.roomOf.get(from.id)!) ?? at;
		const [u, v] = n.x ? [at.z - m.z, to.z - at.z] : [at.x - m.x, to.x - at.x];
		const s = (Math.abs(u) > 1 ? u : v) < 0 ? -1 : 1;
		return faceToward(n.x ? { x: 0, y: 0, z: s } : { x: s, y: 0, z: 0 });
	}

	private buildWalls(): void {
		this.walls = [];
		if (!this.house && !this.model) return this.gl.setWalls(new Float32Array(0));
		if (this.inside) {
			const { data, parts } = insideShapes(this.inside, this.shown, this.insideColors());
			this.gl.setWalls(data);
			// Of a room with its door shut, the corridor before it is still seen from inside.
			this.walls = parts;
			return;
		}
		const [bg, text] = [this.background, this.paint.read("var(--text-normal)", [0.2, 0.2, 0.2])];
		const mixed = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
		const plain = mixed(bg, text, 0.12);
		const tint = (id: string, k: number): Rgb => {
			const c = this.blocks.get(id)?.colors;
			return c?.own ? mixed(plain, c.edge, k) : plain;
		};
		if (this.steps) {
			const m = this.steps;
			const building = (id: string): Rgb => {
				const c = this.blocks.get(id)?.colors;
				return c?.own ? c.edge : HUES[m.family.get(id)! % HUES.length]!;
			};
			const data = stepsShapes(m, this.options().cardWidth, { building, pale: (c, k) => mixed(c, bg, k), ground: mixed(bg, text, 0.08) }, this.zoomed);
			this.gl.setWalls(data);
			this.walls = [{ room: "", first: 0, count: data.length / TUBE_STRIDE }];
			return;
		}
		if (this.model) {
			const hue = this.modelHues();
			const data = modelShapes(this.model, this.seen, { room: hue, pale: (c, k) => mixed(c, bg, k), plain: mixed(bg, text, 0.4) });
			this.gl.setWalls(data);
			this.walls = [{ room: "", first: 0, count: data.length / TUBE_STRIDE }];
			return;
		}
		if (this.city) {
			const own = this.branchColors();
			const hue = (b: Building): Rgb => own(b.id);
			const { data, parts } = cityShapes(this.city, this.options().cardWidth, { stone: (b) => mixed(mixed(bg, text, 0.16), hue(b), 0.22), roof: (b) => mixed(hue(b), bg, 0.12), ground: mixed(bg, text, 0.1), dark: mixed(bg, text, 0.42) });
			this.gl.setWalls(data);
			this.walls = parts;
			return;
		}
		if (this.furnished) {
			this.detail = (this.focus && this.furnished.roomOf.get(this.focus)) || this.furnished.sites.keys().next().value || null;
			const { data, parts, loose } = furnishedShapes(this.furnished, this.options().cardWidth, { tone: (c) => mixed(c, bg, 0.1), bridge: this.branchColors(), ground: mixed(bg, text, 0.1), dark: mixed(bg, text, 0.42) }, this.detail);
			this.gl.setWalls(data, loose);
			this.walls = parts;
			return;
		}
		const { data, parts } = houseWalls(this.house!, {
			wall: (id) => tint(id, 0.16),
			floor: (id) => mixed(tint(id, 0.26), text, 0.1),
			frame: this.branchColors(),
		});
		this.gl.setWalls(data);
		this.walls = parts;
	}

	/** The rooms left out of this frame: those that stand before the one looked into. */
	private sortRooms(e: Vec3): void {
		if (!this.house || this.inside) return;
		const { house, fly } = this;
		let room = this.focus ? house.roomOf.get(this.focus) : undefined;
		if (fly?.rooms.length) {
			// On the way along a branch: the room the eye is in, whichever it is.
			const inside = (id: string) => {
				const r = house.rooms.get(id);
				return !!r && e.x >= r.min.x && e.x <= r.max.x && e.y >= r.min.y && e.y <= r.max.y && e.z >= r.min.z && e.z <= r.max.z;
			};
			const late = performance.now() - fly.t0 > FLY_MS;
			room = fly.rooms.find(inside) ?? (late ? room : fly.rooms[0]);
		}
		const gone = this.city ? this.hiding(this.city.buildings, e) : this.furnished ? this.hiding(this.furnished.sites, e) : room ? before(house, room, e, (this.focus && house.roomOf.get(this.focus) === room && this.pos.get(this.focus)) || undefined) : new Set<string>();
		if (gone.size === this.gone.size && [...gone].every((r) => this.gone.has(r))) return;
		this.gone = gone;
		this.setDims();
	}

	/** The buildings between the eye and the card looked at, unless the eye is far off. */
	private hiding(places: ReadonlyMap<string, { id: string; x: number; z: number; island: number }>, e: Vec3): Set<string> {
		const out = new Set<string>();
		const p = this.focus && this.pos.get(this.focus);
		if (!p || this.cam.dist > this.options().cardWidth * 9) return out;
		const [x, z] = [p.x - e.x, p.z - e.z];
		const l = x * x + z * z || 1;
		for (const b of places.values()) {
			if (b.id === this.house!.roomOf.get(this.focus!)) continue;
			const t = Math.max(0, Math.min(1, ((b.x - e.x) * x + (b.z - e.z) * z) / l));
			if (Math.hypot(e.x + x * t - b.x, e.z + z * t - b.z) < b.island * 1.15) out.add(b.id);
		}
		return out;
	}

	private dropPicture(b: Block): void {
		if (!b.pic) return;
		this.gl.drop(b.pic.tex);
		this.kept -= b.pic.size;
		b.pic = null;
	}

	private sheetOf(id: string) {
		const n = this.node(id);
		const s = this.sizeOf(id);
		return n ? this.sheets.of(n, s.natural, s.high) : null;
	}

	/** Makes a block's text picture; false when it has it already. */
	private makePicture(b: Block, want: number): boolean {
		const faces = b.cells.length > 0;
		const px = [128, 256, 512, 1024].find((p) => p >= want) ?? 1024;
		const side = faces ? Math.min(512, px) : px;
		if (b.pic && b.pic.px >= side) return false;
		const h = b.high;
		// The card as the board shows it: made once, a moment later the first time (the view draws again then).
		const name = this.sheetOf(b.of);
		const kids = b.cells.map((k) => ({ cell: k.cell, sheet: this.sheetOf(k.id), css: cssOf(this.blocks.get(k.id)!.colors.edge) }));
		if (!name || kids.some((k) => !k.sheet)) return false;
		const pic = faces
			? this.maker.facesPicture({ name, color: b.colors.ink, kids: kids.map((k) => ({ ...k, sheet: k.sheet! })) }, side)
			: this.maker.picture(name, h, side, b.colors.ink);
		const tex = this.gl.texture(pic);
		if (!tex) return false;
		this.dropPicture(b);
		const size = faces ? side * side * 8 : side * side * pictureRatio(h);
		b.pic = { tex, px: side, size, used: this.draws };
		this.kept += size;
		return true;
	}

	/** One frame. Texts still to be made ask for another one. */
	draw(): void {
		if (this.destroyed || !this.gl.ok) return;
		this.draws++;
		this.bringNear();
		if (this.stale) this.send();
		const w = this.stage.clientWidth || 800;
		const h = this.stage.clientHeight || 600;
		const focal = this.focal();
		const ratio = Math.min(2, this.el.ownerDocument.defaultView?.devicePixelRatio || 1);
		const ax = axes(this.cam);
		const e = eye(this.cam);
		const width = this.options().cardWidth;
		this.sortRooms(e);
		this.sortBlocks(ax.f, e);
		const rising = this.model ? this.lids() : false;
		if (this.stale) this.send();
		const cutAt = this.cutAt();
		// The blocks whose text shows, the largest first.
		const { texts } = this.options();
		const near: { b: Block; px: number }[] = [];
		for (const b of this.blocks.values()) {
			const pr = project(this.pos.get(b.id)!, this.cam, w / 2, h / 2, focal, ax, e);
			const spot = this.spots.get(b.id);
			const px = pr ? 2 * Math.max(b.half.x, b.half.z) * pr.scale : 0;
			const seen = !!pr && pr.x > -px && pr.x < w + px && pr.y > -px && pr.y < h + px && !this.out(b);
			if (spot) {
				spot.style.display = seen ? "" : "none";
				if (seen) spot.style.transform = `translate(${pr.x.toFixed(1)}px,${pr.y.toFixed(1)}px)`;
			}
			if (seen && b.face !== -1 && px >= TEXT_FROM[texts]) near.push({ b, px: b.dim ? px * 0.5 : px });
		}
		near.sort((a, b) => b.px - a.px);
		near.length = Math.min(near.length, TEXT_MAX[texts]);
		let made = 0;
		let more = false;
		for (const { b, px } of near) {
			if (made >= TEXTS_PER_FRAME) {
				if (!b.pic) more = true;
			} else if (this.makePicture(b, this.fly ? Math.min(256, px * ratio) : px * ratio)) made++;
			if (b.pic) b.pic.used = this.draws;
		}
		if (made >= TEXTS_PER_FRAME || (made && this.fly) || rising) more = true;
		if (this.kept > TEXT_BUDGET) {
			const old = [...this.blocks.values()].filter((b) => b.pic && b.pic.used < this.draws).sort((a, b) => a.pic!.used - b.pic!.used);
			for (const b of old) {
				if (this.kept <= TEXT_BUDGET * 0.8) break;
				this.dropPicture(b);
			}
		}
		const shown = near.flatMap(({ b }) => (b.pic ? [{ index: b.index, tex: b.pic.tex }] : []));
		const span = this.inside ? width * 14 : Math.max(this.cam.dist, 1);
		// What stands before the card is left out where it would cover it, and stays beside it.
		// (Its own branches leave from its middle: they are kept up to its front.)
		const half = this.focus ? this.blocks.get(this.focus)?.half : undefined;
		const cut = this.furnished || !half ? cutAt : Math.min(cutAt, this.cam.dist - Math.min(half.x, half.z) * 0.8);
		const box = cutAt ? this.boxOf(this.focus!) : null;
		const hole = box ? ([box.l - 6, box.t - 6, box.r + 6, box.b + 6] as const) : null;
		const { k } = this.zoomed;
		const cam = this.cam.deep ? { ...this.cam, dist: this.cam.dist * k, target: this.framed(this.cam.target) } : this.cam;
		this.gl.draw(cam, { w, h, focal, ratio, reach: (this.size + Math.hypot(e.x, e.y, e.z) * 0.1 + width * 4) * k, fog: this.model ? [cam.dist * 3, cam.dist * 9] : [span * 0.95, span * 0.95 + Math.max(span * 1.6, this.size)], bg: this.background, cut, hole: this.furnished ? null : hole }, shown, this.house ? { alpha: this.focus || this.city || this.furnished || this.inside ? 1 : GLASS, parts: this.walls.filter((p) => !this.gone.has(p.room)) } : this.model ? { alpha: 1, parts: this.walls } : undefined);
		this.placeArrows();
		this.placeMarks();
		if (more) this.later();
	}

	/** What is nearer than this is left out: it would stand before the card flown to. */
	private cutAt(): number {
		if (!this.focus || this.fly || this.inside || this.model) return 0;
		if (this.furnished) return Math.max(0, this.cam.dist - this.options().cardWidth * 0.8);
		return this.towers ? Math.max(0, this.cam.dist - 90) : this.cam.dist * 1.02;
	}

	private out(b: Block): boolean {
		if (this.model) {
			const room = this.model.places.get(b.id)!.room;
			return room !== TOP && !this.seen.has(room);
		}
		return this.before.has(b.id) || this.gone.has(this.house?.roomOf.get(b.id) ?? "");
	}

	/** Where a card shows, in pixels of the page (null: out of sight). For checks and tutorials. */
	screenOf(id: string): { x: number; y: number; w: number; dim: boolean; text: boolean } | null {
		const p = this.pos.get(id);
		const b = this.blocks.get(id);
		const r = this.stage.getBoundingClientRect();
		const pr = p && b ? project(p, this.cam, r.width / 2, r.height / 2, this.focal()) : null;
		if (!pr || !b || pr.x < 0 || pr.y < 0 || pr.x > r.width || pr.y > r.height) return null;
		return { x: r.left + pr.x, y: r.top + pr.y, w: 2 * Math.max(b.half.x, b.half.z) * pr.scale, dim: b.dim, text: !!b.pic && b.pic.used === this.draws };
	}

	/** The line of sight through a point of the page. */
	private ray(x: number, y: number): { e: Vec3; dir: Vec3 } {
		const r = this.stage.getBoundingClientRect();
		const { f, r: right, d } = axes(this.cam);
		const [a, b, k] = [x - r.left - r.width / 2, y - r.top - r.height / 2, this.focal()];
		return { e: eye(this.cam), dir: { x: f.x * k + right.x * a + d.x * b, y: f.y * k + right.y * a + d.y * b, z: f.z * k + right.z * a + d.z * b } };
	}

	/** The card under a point of the page. */
	private at(x: number, y: number): string | null {
		const { f } = axes(this.cam);
		const k = this.focal();
		const { e, dir } = this.ray(x, y);
		let best: string | null = null;
		let near = Infinity;
		// Inside a room only what hangs in it: the rest is behind its walls, or behind a door (see walkOver).
		if (this.inside && this.doorHit(e, dir)) return null;
		for (const c of this.blocks.values()) {
			if (this.inside && (this.inside.roomOf.get(c.id) !== this.here || c.id.startsWith(CAP))) continue;
			// A little room round small blocks, for a finger.
			const p = this.pos.get(c.id)!;
			const depth = (p.x - e.x) * f.x + (p.y - e.y) * f.y + (p.z - e.z) * f.z;
			if (this.out(c)) continue;
			const grow = Math.max(0, (12 * depth) / k - c.half.y);
			const t = hitBox(e, dir, p, { x: c.half.x + grow, y: c.half.y + grow, z: c.half.z + grow });
			if (t !== null && t < near) [near, best] = [t, c.of];
		}
		// A shut room is its card, wherever it is touched.
		if (this.model) for (const p of this.model.places.values()) {
			if (!p.opens || this.seen.has(p.id) || (p.room !== TOP && !this.seen.has(p.room))) continue;
			const t = hitBox(e, dir, { x: p.lot.x, y: -p.lot.up - p.tall / 2, z: p.lot.z }, { x: p.lot.w / 2, y: p.tall / 2, z: p.lot.d / 2 });
			if (t !== null && t < near) [near, best] = [t, p.id];
		}
		return best;
	}

	// ---------- board ----------

	/** Closes the view and shows the card on the board. */
	showOnBoard(id: string | null): void {
		const n = id ? this.node(id) : undefined;
		this.close();
		if (!n) return;
		this.canvas.selectOnly(n);
		this.canvas.zoomToSelection();
	}

	/** The map changed: drawn again from its cards, keeping the camera and the focus. */
	refresh(): void {
		if (this.destroyed) return;
		this.rebuild();
		this.pos = new Map(this.placed.pos);
		if (this.model) {
			this.present?.bar.sync();
			for (const id of this.lift.keys()) if (!this.model.places.get(id)?.opens) this.lift.delete(id);
		}
		if (this.inside) {
			// The rooms may lie elsewhere now: before the same card, or in the same room.
			this.fly = null;
			this.trail = new Trail();
			if (!this.inside.sites.has(this.here)) this.here = "";
			if (!this.focus || !this.placed.pos.has(this.focus)) return this.here ? this.enterRoom(this.here, false) : this.home(false);
			this.focusOn(this.focus, false);
		}
		if (this.focus && !this.placed.pos.has(this.focus)) this.focus = null;
		if (this.present) {
			if (this.focus) this.present.order = this.readingOrder();
			else this.togglePresent();
		}
		if (this.focus) this.keep = this.columns?.front ?? new Set([...branchOf(this.placed, this.focus), ...pathTo(this.placed, this.focus)]);
		this.syncBar();
		this.showReading();
		this.later();
	}

	// ---------- fingers, mouse, keys ----------

	private readonly onDown = (e: PointerEvent): void => {
		if (e.button > 0) return;
		e.preventDefault();
		try {
			this.stage.setPointerCapture?.(e.pointerId);
		} catch {
			// a pointer made by a tutorial: nothing to capture
		}
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
		if (this.pointers.size === 1) this.moved = false;
		else this.moved = true; // a second finger: never a tap
		this.pair = this.pointers.size === 2 ? { from: new Map([...this.pointers].map(([id, q]) => [id, { x: q.x, y: q.y }])), tilts: null } : null;
		if (this.fly) this.fly = null;
		const win = this.el.ownerDocument.defaultView!;
		const move = (ev: PointerEvent) => this.onMove(ev);
		const up = (ev: PointerEvent) => {
			if (!this.pointers.has(ev.pointerId)) return;
			const p = this.pointers.get(ev.pointerId)!;
			this.pointers.delete(ev.pointerId);
			if (!this.pointers.size) {
				win.removeEventListener("pointermove", move, true);
				win.removeEventListener("pointerup", up, true);
				win.removeEventListener("pointercancel", up, true);
				if (!this.moved && ev.type === "pointerup") this.tap(p.x0, p.y0);
				else {
					this.mark(this.cam);
					this.settle(120);
				}
				if (this.options().autoSpin) this.spinLoop();
				this.present?.bar.sync();
			}
		};
		if (this.pointers.size === 1) {
			win.addEventListener("pointermove", move, true);
			win.addEventListener("pointerup", up, true);
			win.addEventListener("pointercancel", up, true);
		}
	};

	private onMove(e: PointerEvent): void {
		const p = this.pointers.get(e.pointerId);
		if (!p) return;
		if (this.pointers.size === 1) {
			if (!this.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < TAP_PX) return;
			this.moved = true;
			const dx = e.clientX - p.x;
			const dy = e.clientY - p.y;
			const turn = (this.inside ? 0.000024 : 0.00006) * this.options().turnSpeed;
			const from = { x: p.x, y: p.y };
			p.x = e.clientX;
			p.y = e.clientY;
			// Over the model a drag moves it, as in the grid; Shift turns it.
			if (this.model && !e.shiftKey) {
				this.land(from.x, from.y);
				this.hold(from, p);
			}
			else if (!this.model && this.slides !== e.shiftKey) this.slide(from, p);
			else this.turnView(-dx * turn, dy * turn);
			this.later();
			return;
		}
		// Two fingers: pinch zooms, moving them together moves the map.
		const [a, b] = [...this.pointers.values()] as [typeof p, typeof p];
		const turned = Math.atan2(b.y - a.y, b.x - a.x);
		const before = { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
		p.x = e.clientX;
		p.y = e.clientY;
		const after = { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
		if (this.inside) return this.stride((after.d - before.d) * 0.006 * this.options().cardWidth * (this.options().walkSpeed / 100));
		if (this.model) {
			if (this.tilting()) {
				this.turnView(0, (after.my - before.my) * 0.006);
				return this.later();
			}
			// Not told apart yet: nothing moves.
			if (this.pair?.tilts === null) return;
			// The ground stays under both fingers: nearer, moved and turned with them.
			const by = Math.atan2(b.y - a.y, b.x - a.x) - turned;
			const yaw = this.cam.yaw + Math.atan2(Math.sin(by), Math.cos(by));
			this.land(before.mx, before.my);
			this.hold({ x: before.mx, y: before.my }, { x: after.mx, y: after.my }, { ...(before.d > 10 && after.d > 10 ? { dist: this.far(this.cam.dist * (before.d / after.d)) } : {}), yaw });
			return this.later();
		}
		let cam = pan(this.cam, after.mx - before.mx, after.my - before.my, this.focal());
		if (before.d > 10 && after.d > 10) cam = { ...cam, dist: Math.max(150, Math.min(200000, cam.dist * (before.d / after.d))) };
		this.cam = cam;
		this.later();
	}

	/** Two fingers going up or down side by side tilt the model; apart, together sideways or round each other they do not. */
	private tilting(): boolean {
		const pair = this.pair;
		if (!pair) return false;
		if (pair.tilts === null) {
			const by = [...this.pointers].map(([id, q]) => ({ x: q.x - (pair.from.get(id)?.x ?? q.x), y: q.y - (pair.from.get(id)?.y ?? q.y) }));
			const far = by.map((d) => Math.hypot(d.x, d.y));
			// Both have moved, or one so far that the other one is meant to stay.
			if (Math.min(...far) < PAIR_PX / 2 && Math.max(...far) < PAIR_PX * 2) return false;
			pair.tilts = by.every((d) => Math.abs(d.y) > Math.abs(d.x) * 1.5 && Math.abs(d.y) >= PAIR_PX / 2) && by[0]!.y * by[1]!.y > 0;
		}
		return pair.tilts;
	}

	/** Moves the view sideways: over the columns their plane stays under the finger, else as seen on the screen. */
	private slide(from: { x: number; y: number }, to: { x: number; y: number }): void {
		const z = this.cam.target.z;
		const on = (p: { x: number; y: number }): Vec3 | null => {
			const { e, dir } = this.ray(p.x, p.y);
			const t = (z - e.z) / dir.z;
			return t > 0 && Math.abs(dir.z) > 0.25 * Math.hypot(dir.x, dir.y, dir.z) ? { x: e.x + dir.x * t, y: e.y + dir.y * t, z } : null;
		};
		const [a, b] = this.columns ? [on(from), on(to)] : [null, null];
		if (a && b) this.cam = { ...this.cam, target: { x: this.cam.target.x + a.x - b.x, y: this.cam.target.y + a.y - b.y, z } };
		else this.cam = pan(this.cam, to.x - from.x, to.y - from.y, this.focal());
	}

	private tap(x: number, y: number): void {
		const now = performance.now();
		const last = this.lastTap;
		// Twice in the same place: the same card, although the view has begun to fly to it.
		const again = !!last.id && now - last.t < 400 && Math.hypot(x - last.x, y - last.y) < 30;
		const id = again ? last.id : this.at(x, y);
		if (!id) return this.stepTo(x, y);
		this.lastTap = { id, t: now, x, y };
		if (again || (this.focus === id && !this.fly)) {
			if (again) this.showOnBoard(id);
			return;
		}
		this.focusOn(id, true);
	}

	private readonly onWheel = (e: WheelEvent): void => {
		e.preventDefault();
		if (this.inside) return this.stride(-e.deltaY * 0.004 * this.options().cardWidth * (this.options().walkSpeed / 100));
		this.land(e.clientX, e.clientY);
		this.settle(300);
		if (this.model) this.hold({ x: e.clientX, y: e.clientY }, e.shiftKey ? { x: e.clientX - e.deltaX, y: e.clientY - e.deltaY } : { x: e.clientX, y: e.clientY }, e.shiftKey ? {} : { dist: this.far(this.cam.dist * Math.exp(e.deltaY * 0.0015)) });
		else if (e.shiftKey) this.cam = pan(this.cam, -e.deltaX, -e.deltaY, this.focal());
		else this.cam = { ...this.cam, dist: Math.max(150, Math.min(200000, this.cam.dist * Math.exp(e.deltaY * 0.0015))) };
		this.later();
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		if (this.present?.bar.key(e)) return;
		const turn = 0.0012 * this.options().turnSpeed;
		switch (e.key) {
			case "Escape":
				this.close();
				break;
			case "ArrowLeft":
				this.turnView(this.inside ? -turn : turn, 0);
				break;
			case "ArrowRight":
				this.turnView(this.inside ? turn : -turn, 0);
				break;
			case "ArrowUp":
				if (this.inside) this.stride(0.5 * this.options().cardWidth, true);
				else this.turnView(0, turn);
				break;
			case "ArrowDown":
				if (this.inside) this.stride(-0.5 * this.options().cardWidth, true);
				else this.turnView(0, -turn);
				break;
			case "+":
			case "=":
				this.zoomBy(1 / 1.2);
				break;
			case "-":
				this.zoomBy(1.2);
				break;
			case "Backspace":
				this.up();
				break;
			case "Home":
				this.home(true);
				break;
			case "Enter":
				if (this.focus) this.showOnBoard(this.focus);
				break;
			default:
				return;
		}
		e.preventDefault();
		e.stopPropagation();
		if (!this.destroyed) this.later();
	};
}
