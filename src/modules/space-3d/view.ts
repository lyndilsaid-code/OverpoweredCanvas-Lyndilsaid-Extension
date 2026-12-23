/**
 * The 3D view (23 Dec spec, session 15): the map's cards in space, with their colors.
 *
 * Cards are real card faces (the board's text, links, pictures), always turned toward the eye,
 * placed by our own projection (camera.ts): no CSS 3D, so text stays sharp and the view behaves
 * the same on every device. One drag turns the map, two fingers zoom and move it, the wheel zooms.
 * A tap on a card flies to it, turns its circle so it comes to the front and dims what is not its
 * branch; a second tap on it shows it on the board.
 *
 * Big maps: a card is drawn as a small colored chip while it is far (its text is filled the first
 * time it comes near), cards behind the eye are not drawn, and nothing runs while nothing moves
 * (auto spin and the fly-to animation are the only frame loops, and both stop by themselves).
 */
import { Component, Menu, setIcon, type App } from "obsidian";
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
import { SPACE_LAYOUTS, TOP, branchOf, layoutSpace, pathTo, type Placed, type SpaceLayout, type Vec3 } from "./layout";

export interface SpaceOptions {
	/** Which way the view opens: the map in space, or its rooms. */
	mode: "map" | "rooms";
	layout: SpaceLayout;
	autoSpin: boolean;
	/** Width of a card in the view (world units at scale 1). */
	cardWidth: number;
	levelGap: number;
}

/** Below this scale a card is a chip (no text). */
export const FAR_SCALE = 0.32;
const TAP_PX = 7;
const FLY_MS = 550;
const SPIN_SPEED = 0.18; // radians per second

interface CardView {
	el: HTMLElement;
	filled: boolean;
	h: number;
	shown: boolean;
	last: string;
	far: boolean;
	dim: boolean;
}

export class SpaceView {
	readonly el: HTMLElement;
	private stage: HTMLElement;
	private svg: SVGSVGElement;
	private layer: HTMLElement;
	private pathEl: HTMLElement;
	private owner = new Component();
	private faces: CardFaces;
	private cards = new Map<string, CardView>();
	private lines = new Map<string, SVGLineElement>();
	private placed: Placed = { pos: new Map(), parent: new Map(), depth: new Map(), angle: new Map() };
	/** Positions on screen right now (animated between layouts). */
	private pos = new Map<string, Vec3>();
	private spins = new Map<string, number>();
	cam: Camera = { yaw: 0, pitch: 0.35, dist: 1500, target: { x: 0, y: 0, z: 0 } };
	focus: string | null = null;
	private keep = new Set<string>();
	private tree: { tops: string[]; kids: (id: string) => string[] } = { tops: [], kids: () => [] };
	private fly: { from: Camera; to: Camera; fromPos: Map<string, Vec3>; toPos: Map<string, Vec3>; t0: number } | null = null;
	private frame = 0;
	private spinLast = 0;
	private pointers = new Map<number, { x: number; y: number; x0: number; y0: number }>();
	private moved = false;
	private lastTap = { id: "", t: 0 };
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
		this.svg = this.stage.createSvg("svg", { cls: "opc-3d-lines" });
		this.layer = this.stage.createDiv({ cls: "opc-3d-cards" });
		this.stage.addEventListener("pointerdown", this.onDown);
		this.stage.addEventListener("wheel", this.onWheel, { passive: false });
		this.pathEl = this.el.querySelector<HTMLElement>(".opc-3d-path")!;
		this.rebuild();
		this.home(false);
		if (this.start && this.placed.pos.has(this.start)) this.focusOn(this.start, false);
		if (this.options().autoSpin) this.spinLoop();
		this.el.focus({ preventScroll: true });
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		cancelAnimationFrame(this.frame);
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
		this.button(tools, "layout", "orbit", this.t("space.layout"), (e) => this.layoutMenu(e));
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

	private titleOf(id: string): string {
		const n = this.node(id);
		const s = n ? plainTitle(nodeText(n.getData())).trim() : "";
		return s.length > 28 ? `${s.slice(0, 27)}…` : s || "…";
	}

	private layoutMenu(e: MouseEvent): void {
		const menu = new Menu();
		for (const l of SPACE_LAYOUTS) {
			menu.addItem((i) =>
				i
					.setTitle(this.t(`space.layout.${l}`))
					.setChecked(this.options().layout === l)
					.onClick(() => {
						this.setOptions({ layout: l });
						this.spins.clear();
						this.relayout();
						if (this.focus) this.focusOn(this.focus, true);
						else this.home(true);
					}),
			);
		}
		menu.showAtMouseEvent(e);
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
		// Cards and lines for every placed card (their text comes when they are near).
		for (const [id, c] of this.cards) if (!this.placed.pos.has(id)) (c.el.remove(), this.cards.delete(id));
		for (const id of this.placed.pos.keys()) {
			if (this.cards.has(id)) continue;
			const n = this.node(id);
			if (!n) continue;
			const el = this.layer.createDiv({ cls: "opc-columns-card opc-3d-card is-far", attr: { dir: "auto", "data-id": id } });
			el.style.width = `${this.options().cardWidth}px`;
			this.faces.colorCard(el, n);
			this.cards.set(id, { el, filled: false, h: 60, shown: true, last: "", far: true, dim: false });
		}
		this.svg.empty();
		this.lines.clear();
		for (const [id, p] of this.placed.parent) {
			if (p === TOP || !this.placed.pos.has(id)) continue;
			const l = this.svg.createSvg("line", { cls: "opc-3d-line", attr: { "data-to": id } });
			this.lines.set(id, l);
		}
		if (!this.placed.pos.size) this.layer.createDiv({ cls: "opc-3d-empty", text: this.t("space.empty") });
	}

	/** Places the cards again (layout, spins); they glide there with the next `flyTo`. */
	private relayout(): void {
		const o = this.options();
		this.placed = layoutSpace(this.tree, o.layout, { cardRoom: o.cardWidth * 1.25, levelGap: o.levelGap, spins: this.spins });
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
		const r = reach(pts, c) + this.options().cardWidth * 0.6;
		const half = Math.max(150, Math.min(this.stage.clientWidth, this.stage.clientHeight || 600) / 2 - 30);
		return { ...base, target: c, dist: Math.max(500, (r * this.focal()) / half + r * 0.5) };
	}

	/** The whole map. */
	home(animate: boolean): void {
		this.focus = null;
		this.keep.clear();
		this.spins.clear();
		const fromPos = new Map(this.pos);
		this.relayout();
		const to = this.fit(this.placed.pos.keys(), { yaw: 0, pitch: 0.35, dist: 0, target: { x: 0, y: 0, z: 0 } });
		this.flyTo(to, fromPos, animate);
		this.syncBar();
	}

	/** Flies to a card: its circle (and its mothers') turned toward the eye, other branches dimmed. */
	focusOn(id: string, animate: boolean): void {
		if (!this.placed.pos.has(id)) return;
		this.focus = id;
		const path = pathTo(this.placed, id);
		this.keep = new Set([...branchOf(this.placed, id), ...path]);
		const fromPos = new Map(this.pos);
		if (this.options().layout === "cone") {
			// Each card of the path to the front of its mother's circle, as seen from the eye.
			const front = Math.atan2(Math.cos(this.cam.yaw), Math.sin(this.cam.yaw));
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
		let to = this.fit(branchOf(this.placed, id), this.cam);
		if (this.options().layout === "sphere") {
			const yaw = Math.atan2(me.x, me.z);
			to = { ...to, yaw: Number.isFinite(yaw) && Math.hypot(me.x, me.z) > 1 ? yaw : this.cam.yaw };
		}
		// The card itself a little above the middle, at a readable size.
		to = { ...to, dist: Math.min(to.dist, Math.max(600, this.focal() * 1.05)), target: { x: (to.target.x + me.x) / 2, y: (to.target.y + me.y) / 2, z: (to.target.z + me.z) / 2 } };
		this.flyTo(to, fromPos, animate);
		this.syncBar();
	}

	private up(): void {
		if (!this.focus) return;
		const p = this.placed.parent.get(this.focus);
		if (!p || p === TOP) this.home(true);
		else this.focusOn(p, true);
	}

	private zoomBy(k: number): void {
		this.cam = { ...this.cam, dist: Math.max(150, Math.min(200000, this.cam.dist * k)) };
		this.draw();
	}

	private flyTo(to: Camera, fromPos: Map<string, Vec3>, animate: boolean): void {
		if (!animate) {
			this.cam = to;
			this.pos = new Map(this.placed.pos);
			this.fly = null;
			this.draw();
			return;
		}
		this.fly = { from: { ...this.cam }, to, fromPos, toPos: new Map(this.placed.pos), t0: performance.now() };
		this.loop();
	}

	// ---------- frames ----------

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
				const pos = new Map<string, Vec3>();
				for (const [id, b] of f.toPos) {
					const a = f.fromPos.get(id) ?? b;
					pos.set(id, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z + (b.z - a.z) * e });
				}
				this.pos = pos;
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
			if (again) this.frame = requestAnimationFrame(step);
		};
		this.frame = requestAnimationFrame(step);
	}

	private spinLoop(): void {
		this.spinLast = 0;
		this.loop();
	}

	/** Draws every card and line where the camera sees them (only what changed is written). */
	draw(): void {
		if (this.destroyed) return;
		this.draws++;
		const w = this.stage.clientWidth || 800;
		const h = this.stage.clientHeight || 600;
		const cx = w / 2;
		const cy = h / 2;
		const focal = this.focal();
		const ax = axes(this.cam);
		const e = eye(this.cam);
		const fogNear = this.cam.dist * 0.9;
		const fogFar = this.cam.dist * 3.2;
		const width = this.options().cardWidth;
		const seen = new Map<string, { x: number; y: number; s: number; o: number }>();
		for (const [id, c] of this.cards) {
			const p = this.pos.get(id);
			const pr = p ? project(p, this.cam, cx, cy, focal, ax, e) : null;
			const off = !pr || pr.x < -width * pr.scale || pr.x > w + width * pr.scale || pr.y < -400 * pr.scale || pr.y > h + 400 * pr.scale;
			if (off) {
				if (c.shown) {
					c.el.style.display = "none";
					c.shown = false;
				}
				continue;
			}
			if (!c.shown) {
				c.el.style.display = "";
				c.shown = true;
			}
			const s = pr.scale;
			const far = s < FAR_SCALE;
			if (!far && !c.filled) this.fillCard(id, c);
			if (far !== c.far) {
				c.far = far;
				c.el.toggleClass("is-far", far);
			}
			const dim = this.focus !== null && !this.keep.has(id);
			if (dim !== c.dim) {
				c.dim = dim;
				c.el.toggleClass("is-dim", dim);
			}
			const fog = Math.max(0.28, Math.min(1, 1 - (pr.depth - fogNear) / (fogFar - fogNear)));
			const ch = far ? 24 : c.h;
			const cw = far ? 24 : width;
			const tf = `translate(${(pr.x - (cw * s) / 2).toFixed(1)}px,${(pr.y - (ch * s) / 2).toFixed(1)}px) scale(${s.toFixed(4)})`;
			const z = String(1000000 - Math.round(pr.depth));
			const key = `${tf}|${z}|${fog.toFixed(2)}`;
			if (key !== c.last) {
				c.last = key;
				c.el.style.transform = tf;
				c.el.style.zIndex = z;
				c.el.style.opacity = fog.toFixed(2);
			}
			seen.set(id, { x: pr.x, y: pr.y, s, o: fog });
		}
		for (const [id, l] of this.lines) {
			const a = seen.get(id);
			const p = this.placed.parent.get(id);
			const b = p ? seen.get(p) : undefined;
			if (!a || !b) {
				if (l.style.display !== "none") l.style.display = "none";
				continue;
			}
			l.style.display = "";
			l.setAttribute("x1", b.x.toFixed(1));
			l.setAttribute("y1", b.y.toFixed(1));
			l.setAttribute("x2", a.x.toFixed(1));
			l.setAttribute("y2", a.y.toFixed(1));
			l.style.strokeWidth = Math.max(0.6, Math.min(4, 2 * Math.sqrt(a.s * b.s))).toFixed(2);
			l.style.opacity = Math.min(a.o, b.o).toFixed(2);
			l.toggleClass("is-dim", this.focus !== null && !(this.keep.has(id) && this.keep.has(p!)));
		}
	}

	/** A card's text, the first time it is near; its height is known once it is drawn. */
	private fillCard(id: string, c: CardView): void {
		const n = this.node(id);
		c.filled = true;
		if (!n) return;
		const font = this.faces.canvasFontSize();
		const pending = this.faces.fill(c.el, n, { actual: false, font, canvasFont: font }, this.owner);
		this.faces.tintBackground(c.el);
		const measure = () => {
			if (this.destroyed) return;
			c.h = Math.max(30, c.el.scrollHeight || 60);
			c.last = "";
			if (!this.frame) this.draw();
		};
		if (pending) void pending.then(() => requestAnimationFrame(measure));
		else requestAnimationFrame(measure);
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
		this.draw();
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
			p.x = e.clientX;
			p.y = e.clientY;
			this.cam = { ...this.cam, yaw: this.cam.yaw - dx * 0.006, pitch: clampPitch(this.cam.pitch + dy * 0.006) };
			this.draw();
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
		this.draw();
	}

	private tap(x: number, y: number): void {
		const hit = this.el.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-3d-card");
		const id = hit?.dataset.id;
		if (!id) return;
		const now = performance.now();
		const again = this.lastTap.id === id && now - this.lastTap.t < 400;
		this.lastTap = { id, t: now };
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
		this.draw();
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		const turn = 0.12;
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
		this.draw();
	};
}
