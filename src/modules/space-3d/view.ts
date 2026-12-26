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
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { plainTitle } from "../../ui/title-text";
import { canvasDirection } from "../shared";
import { CardFaces } from "../presentation/card-face";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { axes, clampPitch, eye, mix, pan, project, reach, type Camera } from "./camera";
import { cellDirection, faceCells, facePoint, faceToward, hitBox, tubeVerts, writeBox, writeTube, BOX_STRIDE, BOX_VERTS, FACES, TUBE_STRIDE, type Cell, type Half, type Rgb } from "./boxes";
import { BlockPaint, cssOf, type BlockColors } from "./colors";
import { SpaceGL } from "./gl";
import { TOP, branchOf, layoutSpace, pathTo, type Placed, type Vec3 } from "./layout";
import { renderSpacePanel, type SpaceOptions } from "./options";
import { TextMaker, blockHeight, faceUv, pictureRatio, type FaceText } from "./text";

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
const SPIN_SPEED = 0.18; // radians per second

interface Block {
	id: string;
	index: number;
	half: Half;
	text: FaceText;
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
	private pathEl: HTMLElement;
	private owner = new Component();
	private faces: CardFaces;
	private blocks = new Map<string, Block>();
	/** The cards a branch goes to, in the order they are drawn. */
	private branches: string[] = [];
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
	private fly: { from: Camera; to: Camera; fromPos: Map<string, Vec3>; toPos: Map<string, Vec3>; still: boolean; t0: number } | null = null;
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
		private readonly toRooms: (focus: string | null) => void = () => {},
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
		if (!this.gl.ok) this.stage.createDiv({ cls: "opc-3d-empty", text: this.t("space.noGraphics") });
		this.paint = new BlockPaint(ctx, this.faces, this.el);
		this.background = this.paint.read("var(--background-primary)", [1, 1, 1]);
		this.maker = new TextMaker(this.el.ownerDocument, getComputedStyle(this.el).fontFamily || "sans-serif");
		this.stage.addEventListener("pointerdown", this.onDown);
		this.stage.addEventListener("wheel", this.onWheel, { passive: false });
		this.pathEl = this.el.querySelector<HTMLElement>(".opc-3d-path")!;
		this.rebuild();
		this.home(false);
		if (this.start && this.placed.pos.has(this.start)) this.focusOn(this.start, false);
		if (this.options().autoSpin) this.spinLoop();
		this.el.focus({ preventScroll: true });
		let first = true;
		this.resize = new ResizeObserver(() => {
			if (!first) this.later();
			first = false;
		});
		this.resize.observe(this.stage);
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		cancelAnimationFrame(this.frame);
		this.resize.disconnect();
		this.gl.destroy();
		this.reader?.unload();
		this.owner.unload();
		this.el.remove();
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
		this.button(tools, "to-rooms", "door-open", this.t("space.toRooms"), () => this.toRooms(this.focus));
		this.button(tools, "options", "sliders-horizontal", this.t("space.options"), () => this.togglePanel());
		this.button(tools, "spin", "rotate-3d", this.t("space.spin"), () => this.toggleSpin());
		this.button(tools, "up", "corner-left-up", this.t("space.up"), () => this.up());
		this.button(tools, "home", "maximize", this.t("space.home"), () => this.home(true));
		this.button(tools, "board", "locate", this.t("space.board"), () => this.showOnBoard(this.focus));
		this.button(tools, "zoom-out", "zoom-out", this.t("space.zoomOut"), () => this.zoomBy(1.35));
		this.button(tools, "zoom-in", "zoom-in", this.t("space.zoomIn"), () => this.zoomBy(1 / 1.35));
		this.button(tools, "close", "x", this.t("space.close"), () => this.close());
		this.syncBar();
	}

	private syncBar(): void {
		this.el.querySelector(".opc-3d-spin")?.toggleClass("is-active", this.options().autoSpin);
		const path = this.el.querySelector<HTMLElement>(".opc-3d-path");
		if (!path) return;
		path.empty();
		const title = path.createSpan({ cls: "opc-3d-crumb is-map", text: this.t("space.title") });
		title.addEventListener("click", () => this.home(true));
		if (!this.focus) return;
		for (const id of pathTo(this.placed, this.focus)) {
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
			set: (patch) => {
				this.setOptions(patch);
				this.fillPanel();
				this.applyOptions(patch);
			},
			close: () => this.togglePanel(),
		});
	}

	private applyOptions(patch: Partial<SpaceOptions>): void {
		if ("reading" in patch) this.showReading();
		if ("layout" in patch || "faces" in patch || "cardWidth" in patch || "levelGap" in patch) {
			const from = new Map(this.pos);
			this.spins.clear();
			this.rebuild();
			this.pos = from;
			if (this.focus) this.focusOn(this.focus, true);
			else this.home(true);
		} else this.later();
	}

	private toggleSpin(): void {
		this.setOptions({ autoSpin: !this.options().autoSpin });
		this.syncBar();
		if (this.options().autoSpin) this.spinLoop();
	}

	// ---------- the map in space ----------

	private rebuild(): void {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const kids = (id: string) => orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id);
		const roots = [...nodes.values()].filter((n) => !edges.some((e) => e.to === n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
		this.tree = { tops: roots, kids };
		this.relayout();
		for (const b of this.blocks.values()) this.dropPicture(b);
		this.blocks.clear();
		const o = this.options();
		const cells = this.cells();
		for (const id of this.placed.pos.keys()) {
			const n = this.node(id);
			if (!n) continue;
			const text = this.maker.fit(nodeText(n.getData()));
			const mine = cells.get(id) ?? [];
			const h = mine.length ? 1 : blockHeight(text.lines.length);
			this.blocks.set(id, { id, index: this.blocks.size, half: { x: o.cardWidth / 2, y: (o.cardWidth * h) / 2, z: o.cardWidth / 2 }, text, colors: this.paint.of(n), dim: false, cells: mine, pic: null });
		}
		this.branches = [...this.blocks.keys()].filter((id) => this.blocks.has(this.placed.parent.get(id) ?? ""));
		this.stale = true;
		// A small map: a place for each card that a screen reader, or a tutorial, can find.
		for (const s of this.spots.values()) s.remove();
		this.spots.clear();
		if (this.blocks.size <= 40) for (const id of this.blocks.keys()) this.spots.set(id, this.stage.createDiv({ cls: "opc-3d-spot", attr: { "data-id": id, role: "img", "aria-label": this.titleOf(id) } }));
		this.stage.querySelector(".opc-3d-none")?.remove();
		if (!this.placed.pos.size) this.stage.createDiv({ cls: "opc-3d-empty opc-3d-none", text: this.t("space.empty") });
	}

	/** One child per face: each mother's children on her block. */
	private cells(): Map<string, { id: string; cell: Cell }[]> {
		const out = new Map<string, { id: string; cell: Cell }[]>();
		if (!this.options().faces) return out;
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
		this.placed = layoutSpace(this.tree, o.layout, {
			cardRoom: o.cardWidth * (o.faces ? 1.8 : 1.6),
			levelGap: o.levelGap + o.cardWidth * 0.5,
			spins: this.spins,
			directions: o.faces ? (grow, n) => faceCells(n, grow).map(cellDirection) : undefined,
		});
		if (!this.pos.size) this.pos = new Map(this.placed.pos);
	}

	private focal(): number {
		return Math.max(300, Math.min(this.stage.clientWidth, this.stage.clientHeight || 600)) * 1.1;
	}

	/** The camera that shows `ids` whole, looking at their middle. */
	private fit(ids: Iterable<string>, base: Camera): Camera {
		const pts = [...ids].map((id) => this.placed.pos.get(id)).filter((p): p is Vec3 => !!p);
		if (!pts.length) return base;
		const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length, z: a.z + p.z / pts.length }), { x: 0, y: 0, z: 0 });
		const room = this.options().cardWidth * 0.75;
		const [w, h] = [this.stage.clientWidth || 800, this.stage.clientHeight || 600];
		const focal = this.focal();
		let cam: Camera = { ...base, target: c, dist: Math.max(500, (reach(pts, c) + room) * 3) };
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
			cam.dist = Math.max(400, cam.dist * Math.max(0.5, Math.max((r - l) / (w - 40), (b - t) / (h - 40))));
		}
		return cam;
	}

	/** The whole map. */
	home(animate: boolean): void {
		this.focus = null;
		this.keep.clear();
		this.showReading();
		this.spins.clear();
		const fromPos = new Map(this.pos);
		this.relayout();
		const to = this.fit(this.placed.pos.keys(), { yaw: 0.42, pitch: 0.26, dist: 0, target: { x: 0, y: 0, z: 0 } });
		this.flyTo(to, fromPos, animate);
		this.syncBar();
	}

	/** Flies to a card: its circle (and its mothers') turned toward the eye, other branches dimmed. */
	focusOn(id: string, animate: boolean): void {
		if (!this.placed.pos.has(id)) return;
		this.focus = id;
		const path = pathTo(this.placed, id);
		this.keep = new Set([...branchOf(this.placed, id), ...path]);
		this.showReading();
		const fromPos = new Map(this.pos);
		// The eye in front of a face, a little to its side: the text reads and the block shows its depth.
		let yaw = this.facing(this.cam.yaw);
		if (this.options().layout === "cone") {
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
		this.relayout();
		const me = this.placed.pos.get(id)!;
		if (this.options().layout === "sphere" && Math.hypot(me.x, me.z) > 1) yaw = this.facing(Math.atan2(me.x, me.z));
		if (this.options().layout === "tree") yaw = this.clearest(id, yaw);
		let to = this.fit(branchOf(this.placed, id), { ...this.cam, yaw, pitch: 0.2 });
		// The card itself near the middle, at a readable size.
		const near = Math.max(600, this.focal() * 1.15);
		const k = to.dist > near ? 0.12 : 0.4;
		to = { ...to, dist: Math.min(to.dist, near), target: { x: me.x, y: me.y + (to.target.y - me.y) * Math.min(k, (this.options().cardWidth * 0.8) / (Math.abs(to.target.y - me.y) || 1)), z: me.z } };
		this.flyTo(to, fromPos, animate);
		this.syncBar();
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
		if (!n || !this.options().reading) return;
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
		if (!this.focus) return;
		const p = this.placed.parent.get(this.focus);
		if (!p || p === TOP) this.home(true);
		else this.focusOn(p, true);
	}

	private zoomBy(k: number): void {
		this.cam = { ...this.cam, dist: Math.max(150, Math.min(200000, this.cam.dist * k)) };
		this.later();
	}

	private flyTo(to: Camera, fromPos: Map<string, Vec3>, animate: boolean): void {
		if (!animate) {
			this.cam = to;
			this.pos = new Map(this.placed.pos);
			this.fly = null;
			this.stale = true;
			this.setDims();
			this.draw();
			return;
		}
		// A large map keeps its data: the cards take their new places at once, the eye flies.
		const same = [...this.placed.pos].every(([id, p]) => {
			const q = fromPos.get(id);
			return q && Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + Math.abs(q.z - p.z) < 0.5;
		});
		if (same || this.blocks.size > MANY) {
			this.pos = new Map(this.placed.pos);
			fromPos = this.pos;
		}
		this.stale ||= !same;
		this.setDims();
		this.fly = { from: { ...this.cam }, to, fromPos, toPos: new Map(this.placed.pos), still: fromPos === this.pos, t0: performance.now() };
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
				const t = Math.min(1, (now - f.t0) / FLY_MS);
				const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
				this.cam = mix(f.from, f.to, e);
				if (!f.still) {
					const pos = new Map<string, Vec3>();
					for (const [id, b] of f.toPos) {
						const a = f.fromPos.get(id) ?? b;
						pos.set(id, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z + (b.z - a.z) * e });
					}
					this.pos = pos;
					this.stale = true;
				}
				if (t >= 1) this.fly = null;
				else again = true;
			}
			if (this.options().autoSpin && !this.pointers.size) {
				const dt = this.spinLast ? Math.min(0.1, (now - this.spinLast) / 1000) : 0;
				if (!this.fly) this.cam = { ...this.cam, yaw: this.cam.yaw + SPIN_SPEED * dt };
				again = true;
			}
			this.spinLast = this.options().autoSpin ? now : 0;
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
		return this.focus !== null && !this.keep.has(id);
	}

	/** Which blocks and branches are faded (not of the branch flown to). */
	private setDims(): void {
		const dims = [...this.blocks.values()].map((b) => ((b.dim = this.dimmed(b.id)) ? 1 : 0));
		const { segs, sides } = this.round();
		this.gl.setDims(dims, this.branches.map((id) => (this.dimmed(id) ? 1 : 0)), tubeVerts(segs, sides));
	}

	private round(): { segs: number; sides: number } {
		return this.blocks.size > MANY ? { segs: 7, sides: 4 } : { segs: 24, sides: 8 };
	}

	/** Sends the blocks and branches to the graphics card (only when cards moved). */
	private send(): void {
		this.stale = false;
		const o = this.options();
		const boxes = new Float32Array(this.blocks.size * BOX_VERTS * BOX_STRIDE);
		for (const b of this.blocks.values()) {
			const h = b.half.y / b.half.x;
			writeBox(boxes, b.index * BOX_VERTS * BOX_STRIDE, this.pos.get(b.id)!, b.half, b.colors.fill, b.colors.edge, (f) => faceUv(f, h, b.cells.length > 0));
		}
		this.gl.setBoxes(boxes);
		// A branch leaves from the top and comes in from below, or the other way for one that grows
		// down: the sides, where the text is read, stay free.
		const down = (id: string, away: Vec3): boolean => (o.layout === "cone" ? true : (this.placed.grow?.get(id) ?? away).y > 0.2);
		const color = new Map<string, Rgb>();
		const plain = this.paint.read("var(--text-muted)", [0.5, 0.5, 0.5]);
		const { segs, sides } = this.round();
		const each = tubeVerts(segs, sides) * TUBE_STRIDE;
		const tubes = new Float32Array(this.branches.length * each);
		const colorOf = (id: string): Rgb => {
			const known = color.get(id);
			if (known) return known;
			const b = this.blocks.get(id);
			color.set(id, plain);
			const c = !b ? plain : b.colors.own ? b.colors.edge : colorOf(this.placed.parent.get(id) ?? TOP);
			color.set(id, c);
			return c;
		};
		this.branches.forEach((id, i) => {
			const p = this.placed.parent.get(id)!;
			const [from, to] = [this.blocks.get(p)!, this.blocks.get(id)!];
			const [a, b] = [this.pos.get(p)!, this.pos.get(id)!];
			const cell = from.cells.find((k) => k.id === id)?.cell;
			const away = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
			const len = Math.hypot(away.x, away.y, away.z) || 1;
			const way = { x: away.x / len, y: away.y / len, z: away.z / len };
			// On the sphere each branch leaves toward its child; else all leave from one side.
			const out = cell?.face ?? (o.layout === "sphere" ? (way.y > 0 ? 5 : 4) : down(p, way) ? 5 : 4);
			const into = cell ? faceToward({ x: -way.x, y: -way.y, z: -way.z }) : (o.layout === "sphere" ? way.y > 0 : down(id, way)) ? 4 : 5;
			const depth = this.placed.depth.get(id) ?? 1;
			const r = o.cardWidth * Math.max(0.012, 0.04 * 0.72 ** (depth - 1));
			const start = cell ? facePoint(a, from.half, out, (cell.col + 0.5) / cell.cols, (cell.row + (cell.face < 4 ? 0.9 : 0.5)) / cell.rows) : facePoint(a, from.half, out);
			writeTube(tubes, i * each, { a: start, na: FACES[out]!.n, b: facePoint(b, to.half, into, 0.5, into < 4 ? 0.92 : 0.5), nb: FACES[into]!.n, ra: r, rb: r * 0.72, color: colorOf(id) }, segs, sides);
		});
		this.gl.setTubes(tubes);
		this.setDims();
		const all = [...this.pos.values()];
		this.size = all.length ? reach(all, this.cam.target) : 0;
	}

	private dropPicture(b: Block): void {
		if (!b.pic) return;
		this.gl.drop(b.pic.tex);
		this.kept -= b.pic.size;
		b.pic = null;
	}

	/** Makes a block's text picture; false when it has it already. */
	private makePicture(b: Block, want: number): boolean {
		const faces = b.cells.length > 0;
		const px = [128, 256, 512, 1024].find((p) => p >= want) ?? 1024;
		const side = faces ? Math.min(512, px) : px;
		if (b.pic && b.pic.px >= side) return false;
		const h = b.half.y / b.half.x;
		const pic = faces
			? this.maker.facesPicture({ name: b.text, color: b.colors.ink, kids: b.cells.map((k) => ({ cell: k.cell, text: this.titleOf(k.id, 80), css: cssOf(this.blocks.get(k.id)!.colors.edge) })) }, side)
			: this.maker.picture(b.text, h, side, b.colors.ink);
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
		if (this.stale) this.send();
		const w = this.stage.clientWidth || 800;
		const h = this.stage.clientHeight || 600;
		const focal = this.focal();
		const ratio = Math.min(2, this.el.ownerDocument.defaultView?.devicePixelRatio || 1);
		const ax = axes(this.cam);
		const e = eye(this.cam);
		const width = this.options().cardWidth;
		const cutAt = this.cutAt();
		// The blocks whose text shows, the largest first.
		const { texts } = this.options();
		const near: { b: Block; px: number }[] = [];
		for (const b of this.blocks.values()) {
			const pr = project(this.pos.get(b.id)!, this.cam, w / 2, h / 2, focal, ax, e);
			const spot = this.spots.get(b.id);
			const px = pr ? width * pr.scale : 0;
			const seen = !!pr && pr.x > -px && pr.x < w + px && pr.y > -px && pr.y < h + px && !(b.dim && pr.depth < cutAt);
			if (spot) {
				spot.style.display = seen ? "" : "none";
				if (seen) spot.style.transform = `translate(${pr.x.toFixed(1)}px,${pr.y.toFixed(1)}px)`;
			}
			if (seen && px >= TEXT_FROM[texts]) near.push({ b, px: b.dim ? px * 0.5 : px });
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
		if (made >= TEXTS_PER_FRAME || (made && this.fly)) more = true;
		if (this.kept > TEXT_BUDGET) {
			const old = [...this.blocks.values()].filter((b) => b.pic && b.pic.used < this.draws).sort((a, b) => a.pic!.used - b.pic!.used);
			for (const b of old) {
				if (this.kept <= TEXT_BUDGET * 0.8) break;
				this.dropPicture(b);
			}
		}
		const shown = near.flatMap(({ b }) => (b.pic ? [{ index: b.index, tex: b.pic.tex }] : []));
		const span = Math.max(this.cam.dist, 1);
		this.gl.draw(this.cam, { w, h, focal, ratio, reach: this.size + Math.hypot(e.x, e.y, e.z) * 0.1 + width * 4, fog: [span * 0.95, span * 0.95 + Math.max(span * 1.6, this.size)], bg: this.background, cut: cutAt }, shown);
		if (more) this.later();
	}

	/** Faded blocks nearer than this are left out: they would stand before the card flown to. */
	private cutAt(): number {
		return this.focus && !this.fly ? this.cam.dist * 1.02 : 0;
	}

	/** Where a card shows, in pixels of the page (null: out of sight). For checks and tutorials. */
	screenOf(id: string): { x: number; y: number; w: number; dim: boolean; text: boolean } | null {
		const p = this.pos.get(id);
		const b = this.blocks.get(id);
		const r = this.stage.getBoundingClientRect();
		const pr = p && b ? project(p, this.cam, r.width / 2, r.height / 2, this.focal()) : null;
		if (!pr || !b || pr.x < 0 || pr.y < 0 || pr.x > r.width || pr.y > r.height) return null;
		return { x: r.left + pr.x, y: r.top + pr.y, w: this.options().cardWidth * pr.scale, dim: b.dim, text: !!b.pic && b.pic.used === this.draws };
	}

	/** The card under a point of the page. */
	private at(x: number, y: number): string | null {
		const r = this.stage.getBoundingClientRect();
		const { f, r: right, d } = axes(this.cam);
		const [a, b, k] = [x - r.left - r.width / 2, y - r.top - r.height / 2, this.focal()];
		const dir = { x: f.x * k + right.x * a + d.x * b, y: f.y * k + right.y * a + d.y * b, z: f.z * k + right.z * a + d.z * b };
		const e = eye(this.cam);
		const cutAt = this.cutAt();
		let best: string | null = null;
		let near = Infinity;
		for (const c of this.blocks.values()) {
			// A little room round small blocks, for a finger.
			const p = this.pos.get(c.id)!;
			const depth = (p.x - e.x) * f.x + (p.y - e.y) * f.y + (p.z - e.z) * f.z;
			if (c.dim && depth < cutAt) continue;
			const grow = Math.max(0, (12 * depth) / k - c.half.y);
			const t = hitBox(e, dir, p, { x: c.half.x + grow, y: c.half.y + grow, z: c.half.z + grow });
			if (t !== null && t < near) [near, best] = [t, c.id];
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
		if (this.focus && !this.placed.pos.has(this.focus)) this.focus = null;
		if (this.focus) this.keep = new Set([...branchOf(this.placed, this.focus), ...pathTo(this.placed, this.focus)]);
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
				if (this.options().autoSpin) this.spinLoop();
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
			const turn = 0.00006 * this.options().turnSpeed;
			p.x = e.clientX;
			p.y = e.clientY;
			this.cam = { ...this.cam, yaw: this.cam.yaw - dx * turn, pitch: clampPitch(this.cam.pitch + dy * turn) };
			this.later();
			return;
		}
		// Two fingers: pinch zooms, moving them together moves the map.
		const [a, b] = [...this.pointers.values()] as [typeof p, typeof p];
		const before = { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
		p.x = e.clientX;
		p.y = e.clientY;
		const after = { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
		let cam = pan(this.cam, after.mx - before.mx, after.my - before.my, this.focal());
		if (before.d > 10 && after.d > 10) cam = { ...cam, dist: Math.max(150, Math.min(200000, cam.dist * (before.d / after.d))) };
		this.cam = cam;
		this.later();
	}

	private tap(x: number, y: number): void {
		const now = performance.now();
		const last = this.lastTap;
		// Twice in the same place: the same card, although the view has begun to fly to it.
		const again = !!last.id && now - last.t < 400 && Math.hypot(x - last.x, y - last.y) < 30;
		const id = again ? last.id : this.at(x, y);
		if (!id) return;
		this.lastTap = { id, t: now, x, y };
		if (again || (this.focus === id && !this.fly)) {
			if (again) this.showOnBoard(id);
			return;
		}
		this.focusOn(id, true);
	}

	private readonly onWheel = (e: WheelEvent): void => {
		e.preventDefault();
		if (e.shiftKey) this.cam = pan(this.cam, -e.deltaX, -e.deltaY, this.focal());
		else this.cam = { ...this.cam, dist: Math.max(150, Math.min(200000, this.cam.dist * Math.exp(e.deltaY * 0.0015))) };
		this.later();
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		const turn = 0.0012 * this.options().turnSpeed;
		switch (e.key) {
			case "Escape":
				this.close();
				break;
			case "ArrowLeft":
				this.cam = { ...this.cam, yaw: this.cam.yaw + turn };
				break;
			case "ArrowRight":
				this.cam = { ...this.cam, yaw: this.cam.yaw - turn };
				break;
			case "ArrowUp":
				this.cam = { ...this.cam, pitch: clampPitch(this.cam.pitch + turn) };
				break;
			case "ArrowDown":
				this.cam = { ...this.cam, pitch: clampPitch(this.cam.pitch - turn) };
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
