/**
 * Rooms, the 3D view's second way (23 Dec spec, session 16): you stand in a room, a card with
 * children, whose children hang on its four walls. Turn to see the walls, walk closer to read,
 * hold a card to move it to another place or wall, and go through a door (a card with children
 * of its own) into its room. The way back is on the back wall.
 *
 * Same camera and projection as the map in space (camera.ts); the cards lie flat on the walls
 * (rooms.ts maps each one onto the screen with a matrix3d), the walls, floor and ceiling are SVG
 * polygons clipped at the eye. The walls' order is saved in the board's x-opc `rooms`; text is not
 * edited here. Nothing runs while nothing moves.
 */
import { Component, setIcon, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { plainTitle } from "../../ui/title-text";
import { canvasDirection, mutate } from "../shared";
import { CardFaces } from "../presentation/card-face";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { NEAR, axes, clampPitch, mix, project, type Camera } from "./camera";
import { TOP, layoutSpace, type Vec3 } from "./layout";
import { HALL, WALLS, dropIndex, hitWall, layoutRoom, moveCard, quadMatrix, wallCorners, wallPoint, wallYaw, wallsOf, type Room, type Slot } from "./rooms";
import type { SpaceOptions } from "./options";

const TAP_PX = 7;
const HOLD_MS = 450;
const WALK_MS = 520;
const GAP = 40;
const MARGIN = 140;
/** Closest the eye comes to a wall. */
const KEEP_OFF = 180;
const BACK_ID = "\u0000back";

interface Face {
	el: HTMLElement;
	h: number;
	last: string;
	shown: boolean;
	door: boolean;
}

export class RoomsView {
	readonly el: HTMLElement;
	private stage: HTMLElement;
	private svg: SVGSVGElement;
	private layer: HTMLElement;
	private owner = new Component();
	private faces: CardFaces;
	private parent = new Map<string, string>();
	private kids: (id: string) => string[] = () => [];
	private tops: string[] = [];
	/** The room you are in: a card id, or HALL. */
	roomId = "";
	room: Room = { S: 1600, H: 1000, slots: [], walls: [[], [], [], []] };
	private cards = new Map<string, Face>();
	/** Where the eye stands, and where it looks. */
	me: Vec3 = { x: 0, y: 0, z: 0 };
	yaw = 0;
	pitch = 0;
	/** The card last walked to (for "Show on the board"). */
	near: string | null = null;
	private anim: { from: Camera; to: Camera; t0: number; ms: number; done?: () => void } | null = null;
	private frame = 0;
	private pointers = new Map<number, { x: number; y: number; x0: number; y0: number }>();
	private moved = false;
	private hold = 0;
	lifted: string | null = null;
	private lastTap = { id: "", t: 0 };
	private polys: SVGPolygonElement[] = [];
	private destroyed = false;
	/** Frames drawn (for checks: nothing is drawn while idle). */
	draws = 0;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		readonly canvas: CanvasLike,
		private readonly options: () => SpaceOptions,
		private readonly onClose: () => void,
		private readonly toMap: (focus: string | null) => void,
		start: string | null,
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.owner.load();
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-3d is-rooms", attr: { dir: "ltr", tabindex: "-1" } });
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.buildBar();
		this.stage = this.el.createDiv({ cls: "opc-3d-stage" });
		this.svg = this.stage.createSvg("svg", { cls: "opc-room-walls" });
		for (let i = 0; i < WALLS + 2; i++) this.polys.push(this.svg.createSvg("polygon", { cls: ["opc-room-plane", i < WALLS ? "is-wall" : i === WALLS ? "is-floor" : "is-ceiling"] }));
		this.layer = this.stage.createDiv({ cls: "opc-room-cards" });
		this.stage.addEventListener("pointerdown", this.onDown);
		this.stage.addEventListener("wheel", this.onWheel, { passive: false });
		this.readTree();
		const first = this.tops.length > 1 ? HALL : (this.tops[0] ?? "");
		let room = first;
		let face: string | null = null;
		if (start && this.parent.has(start)) {
			if (this.kidsOf(start).length) room = start;
			else {
				const p = this.parent.get(start)!;
				room = p === TOP ? first : p;
				face = start;
			}
		}
		this.enter(room, null);
		if (face) this.walkTo(face, false);
		this.el.focus({ preventScroll: true });
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		cancelAnimationFrame(this.frame);
		window.clearTimeout(this.hold);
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

	// ---------- the tree ----------

	private readTree(): void {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const kids = (id: string) => orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id);
		this.tops = [...nodes.values()].filter((n) => !edges.some((e) => e.to === n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
		// One walk of the tree (no loops): who is whose mother.
		const placed = layoutSpace({ tops: this.tops, kids }, "cone", { cardRoom: 1, levelGap: 1 });
		this.parent = placed.parent;
		this.kids = kids;
	}

	/** A room's cards: its children (each card once), or the first cards for the hall. */
	private kidsOf(id: string): string[] {
		if (id === HALL) return this.tops;
		return this.kids(id).filter((k) => this.parent.get(k) === id);
	}

	private stored(): Record<string, string[][]> {
		return { ...((this.ctx.data.root(this.canvas).get() as { rooms?: Record<string, string[][]> }).rooms ?? {}) };
	}

	private titleOf(id: string): string {
		const n = this.node(id);
		const s = n ? plainTitle(nodeText(n.getData())).trim() : "";
		return s.length > 28 ? `${s.slice(0, 27)}…` : s || "…";
	}

	/** The room above: a card, the hall, or none. */
	private above(id: string): string | null {
		if (id === HALL) return null;
		const p = this.parent.get(id);
		if (p === undefined) return null;
		if (p === TOP) return this.tops.length > 1 ? HALL : null;
		return p;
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
		this.button(tools, "to-map", "orbit", this.t("space.toMap"), () => this.toMap(this.roomId === HALL ? null : this.roomId));
		this.button(tools, "back", "door-open", this.t("space.back"), () => this.goBack());
		this.button(tools, "turn-left", "rotate-ccw", this.t("space.turnLeft"), () => this.turn(Math.PI / 2));
		this.button(tools, "turn-right", "rotate-cw", this.t("space.turnRight"), () => this.turn(-Math.PI / 2));
		this.button(tools, "walk-back", "zoom-out", this.t("space.walkBack"), () => this.walk(-300));
		this.button(tools, "walk-on", "zoom-in", this.t("space.walkOn"), () => this.walk(300));
		this.button(tools, "board", "locate", this.t("space.board"), () => this.showOnBoard(this.near ?? (this.roomId === HALL ? null : this.roomId)));
		this.button(tools, "close", "x", this.t("space.close"), () => this.close());
	}

	private syncBar(): void {
		const path = this.el.querySelector<HTMLElement>(".opc-3d-path");
		if (!path) return;
		path.empty();
		const chain: string[] = [];
		for (let r: string | null = this.roomId; r; r = this.above(r)) chain.unshift(r);
		const title = path.createSpan({ cls: "opc-3d-crumb is-map", text: this.t("space.rooms") });
		title.addEventListener("click", () => this.enter(chain[0] ?? this.roomId, null));
		for (const r of chain) {
			path.createSpan({ cls: "opc-3d-sep", text: "›" });
			const c = path.createSpan({ cls: "opc-3d-crumb", text: r === HALL ? this.t("space.hall") : this.titleOf(r), attr: { "data-id": r } });
			c.addEventListener("click", () => r !== this.roomId && this.enter(r, null));
		}
		this.el.querySelector(".opc-3d-back")?.toggleClass("is-disabled", !this.above(this.roomId));
	}

	// ---------- rooms ----------

	/** Goes into a room; `from`: the room you came out of (you face its door). */
	enter(id: string, from: string | null): void {
		this.roomId = id;
		this.near = null;
		this.lifted = null;
		for (const c of this.cards.values()) c.el.remove();
		this.cards.clear();
		this.layer.empty();
		const kids = this.kidsOf(id);
		const walls = wallsOf(kids, this.stored()[id]);
		const make = (cid: string, cls: string, door: boolean) => {
			const n = this.node(cid);
			if (!n) return;
			const el = this.layer.createDiv({ cls: `opc-columns-card opc-room-card ${cls}`, attr: { dir: "auto", "data-id": cid } });
			el.style.width = `${cls === "is-title" ? Math.round(this.options().cardWidth * 1.5) : this.options().cardWidth}px`;
			const font = this.faces.canvasFontSize();
			const pending = this.faces.fill(el, n, { actual: false, font, canvasFont: font }, this.owner);
			this.faces.tintBackground(el);
			if (door) {
				el.addClass("is-door");
				const badge = el.createDiv({ cls: "opc-room-door-badge", attr: { "aria-label": this.t("space.door") } });
				setIcon(badge, "door-open");
				badge.createSpan({ text: String(this.kidsOf(cid).length) });
			}
			const face: Face = { el, h: 80, last: "", shown: true, door };
			this.cards.set(cid, face);
			const measure = () => {
				if (this.destroyed || this.roomId !== id) return;
				face.h = Math.max(40, el.scrollHeight || 80);
				el.style.height = `${face.h}px`;
				this.soon();
			};
			if (pending) void pending.then(() => requestAnimationFrame(measure));
			else requestAnimationFrame(measure);
		};
		if (id !== HALL) make(id, "is-title", false);
		for (const k of kids) make(k, "", this.kidsOf(k).length > 0);
		const up = this.above(id);
		if (up !== null) {
			const el = this.layer.createDiv({ cls: "opc-room-card opc-room-back", attr: { "data-id": BACK_ID } });
			el.style.width = `${this.options().cardWidth}px`;
			setIcon(el.createDiv({ cls: "opc-room-back-icon" }), "door-open");
			el.createDiv({ cls: "opc-room-back-text", text: this.t("space.backTo", { name: up === HALL ? this.t("space.hall") : this.titleOf(up) }) });
			this.cards.set(BACK_ID, { el, h: 90, last: "", shown: true, door: true });
		}
		this.room = this.layoutNow(walls);
		this.tint();
		// In the middle of the room, facing the front wall, or the door you came through.
		this.me = { x: 0, y: 0, z: 0 };
		const door = from ? this.room.slots.find((s) => s.id === from) : undefined;
		this.yaw = door ? wallYaw(door.wall) : 0;
		this.pitch = 0;
		this.anim = null;
		this.syncBar();
		this.draw();
	}

	private layoutNow(walls: string[][]): Room {
		const h = (cid: string) => this.cards.get(cid)?.h ?? 80;
		const title = this.roomId !== HALL && this.cards.has(this.roomId) ? { id: this.roomId, w: Math.round(this.options().cardWidth * 1.5), h: h(this.roomId) } : undefined;
		const back = this.cards.has(BACK_ID) ? { id: BACK_ID, w: this.options().cardWidth, h: h(BACK_ID) } : undefined;
		return layoutRoom(walls, h, { cardWidth: this.options().cardWidth, gap: GAP, margin: MARGIN }, { title, back });
	}

	/** Heights known: the room laid out again (a moment later, once). */
	private soonTimer = 0;
	private soon(): void {
		if (this.soonTimer) return;
		this.soonTimer = window.setTimeout(() => {
			this.soonTimer = 0;
			if (this.destroyed) return;
			this.room = this.layoutNow(this.room.walls);
			for (const c of this.cards.values()) c.last = "";
			this.clampMe();
			this.draw();
		}, 30);
	}

	/** The room's color on its walls. */
	private tint(): void {
		const n = this.roomId === HALL ? undefined : this.node(this.roomId);
		const probe = createDiv();
		if (n) this.faces.colorCard(probe, n);
		const color = probe.style.getPropertyValue("--opc-card-color");
		if (color) this.stage.style.setProperty("--opc-room-color", color);
		else this.stage.style.removeProperty("--opc-room-color");
	}

	private goBack(): void {
		const up = this.above(this.roomId);
		if (up === null) return;
		const from = this.roomId;
		this.fade(() => this.enter(up, from));
	}

	/** Through a door: walk up to it, then into its room. */
	private goThrough(id: string): void {
		const s = this.room.slots.find((x) => x.id === id);
		if (!s) return this.fade(() => this.enter(id, null));
		this.walkTo(id, true, () => this.fade(() => this.enter(id, null)));
	}

	private fade(then: () => void): void {
		this.stage.addClass("is-fading");
		window.setTimeout(() => {
			if (this.destroyed) return;
			then();
			this.stage.removeClass("is-fading");
		}, 160);
	}

	// ---------- the eye ----------

	/** The camera for the eye at `me`, looking along yaw / pitch (the orbit target 1 unit ahead). */
	cam(me = this.me, yaw = this.yaw, pitch = this.pitch): Camera {
		const cp = Math.cos(pitch);
		return { yaw, pitch, dist: 1, target: { x: me.x - Math.sin(yaw) * cp, y: me.y + Math.sin(pitch), z: me.z - Math.cos(yaw) * cp } };
	}

	private eyeOf(c: Camera): Vec3 {
		const cp = Math.cos(c.pitch);
		return { x: c.target.x + Math.sin(c.yaw) * cp, y: c.target.y - Math.sin(c.pitch), z: c.target.z + Math.cos(c.yaw) * cp };
	}

	private clampMe(): void {
		const h = this.room.S / 2 - KEEP_OFF;
		const v = this.room.H / 2 - 120;
		this.me = { x: Math.max(-h, Math.min(h, this.me.x)), y: Math.max(-v, Math.min(v, this.me.y)), z: Math.max(-h, Math.min(h, this.me.z)) };
	}

	private focal(): number {
		return Math.max(300, Math.min(this.stage.clientWidth || 800, this.stage.clientHeight || 600)) * 0.9;
	}

	/** Turns on the spot (radians, left is positive). */
	private turn(by: number): void {
		this.animateTo(this.cam(this.me, this.yaw + by, 0));
	}

	/** Walks forward (negative: back), staying inside the room. */
	private walk(by: number): void {
		const f = { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
		const before = this.me;
		this.me = { x: this.me.x + f.x * by, y: this.me.y, z: this.me.z + f.z * by };
		this.clampMe();
		const to = this.me;
		this.me = before;
		this.animateTo(this.cam(to, this.yaw, this.pitch));
	}

	/** Walks up to a card, facing its wall, close enough to read it. */
	walkTo(id: string, animate = true, done?: () => void): void {
		const s = id === this.roomId ? this.room.title : id === BACK_ID ? this.room.back : this.room.slots.find((x) => x.id === id);
		if (!s) return;
		this.near = id === BACK_ID ? null : id;
		const w = this.stage.clientWidth || 800;
		const d = Math.max(KEEP_OFF + 40, Math.min(this.room.S / 2, (s.w * this.focal()) / (0.62 * w)));
		const mid = wallPoint(s.wall, s.u + s.w / 2, s.v + s.h / 2, this.room.S, this.room.H, d);
		const to = this.cam({ x: mid.x, y: Math.max(-this.room.H / 2 + 120, Math.min(this.room.H / 2 - 120, mid.y)), z: mid.z }, wallYaw(s.wall), 0);
		// Looking up or down a little when the card is higher or lower than the eye can go.
		const e = this.eyeOf(to);
		const pitch = clampPitch(Math.atan2(mid.y - e.y, d));
		const target = this.cam(e, wallYaw(s.wall), pitch);
		if (!animate) {
			this.me = e;
			this.yaw = target.yaw;
			this.pitch = target.pitch;
			this.draw();
			done?.();
			return;
		}
		this.animateTo(target, done);
	}

	private animateTo(to: Camera, done?: () => void): void {
		this.anim = { from: this.cam(), to, t0: performance.now(), ms: WALK_MS, done };
		this.loop();
	}

	private loop(): void {
		if (this.frame || this.destroyed) return;
		const step = (now: number) => {
			this.frame = 0;
			if (this.destroyed || !this.anim) return;
			const a = this.anim;
			const t = Math.min(1, (now - a.t0) / a.ms);
			const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
			const c = mix(a.from, a.to, e);
			this.me = this.eyeOf(c);
			this.yaw = c.yaw;
			this.pitch = c.pitch;
			this.draw();
			if (t < 1) this.frame = requestAnimationFrame(step);
			else {
				this.anim = null;
				a.done?.();
			}
		};
		this.frame = requestAnimationFrame(step);
	}

	// ---------- drawing ----------

	draw(): void {
		if (this.destroyed) return;
		this.draws++;
		const w = this.stage.clientWidth || 800;
		const h = this.stage.clientHeight || 600;
		const cx = w / 2;
		const cy = h / 2;
		const focal = this.focal();
		const cam = this.cam();
		const ax = axes(cam);
		const e = this.me;
		const { S, H } = this.room;
		// Walls, floor, ceiling: clipped at the eye, then on the screen.
		const planes: Vec3[][] = [0, 1, 2, 3].map((k) => wallCorners(k, S, H));
		planes.push([
			{ x: -S / 2, y: H / 2, z: -S / 2 },
			{ x: S / 2, y: H / 2, z: -S / 2 },
			{ x: S / 2, y: H / 2, z: S / 2 },
			{ x: -S / 2, y: H / 2, z: S / 2 },
		]);
		planes.push([
			{ x: -S / 2, y: -H / 2, z: -S / 2 },
			{ x: S / 2, y: -H / 2, z: -S / 2 },
			{ x: S / 2, y: -H / 2, z: S / 2 },
			{ x: -S / 2, y: -H / 2, z: S / 2 },
		]);
		planes.forEach((pts, i) => {
			const local = pts.map((p) => {
				const d = { x: p.x - e.x, y: p.y - e.y, z: p.z - e.z };
				return { x: d.x * ax.r.x + d.y * ax.r.y + d.z * ax.r.z, y: d.x * ax.d.x + d.y * ax.d.y + d.z * ax.d.z, z: d.x * ax.f.x + d.y * ax.f.y + d.z * ax.f.z };
			});
			const clipped = clipNear(local, NEAR);
			const poly = this.polys[i]!;
			poly.setAttribute("points", clipped.map((p) => `${(cx + (p.x * focal) / p.z).toFixed(1)},${(cy + (p.y * focal) / p.z).toFixed(1)}`).join(" "));
		});
		// The cards, flat on their walls.
		const slots: Slot[] = [...this.room.slots];
		if (this.room.title) slots.push(this.room.title);
		if (this.room.back) slots.push(this.room.back);
		for (const s of slots) {
			const c = this.cards.get(s.id);
			if (!c) continue;
			const corners = [wallPoint(s.wall, s.u, s.v, S, H, 2), wallPoint(s.wall, s.u + s.w, s.v, S, H, 2), wallPoint(s.wall, s.u + s.w, s.v + s.h, S, H, 2), wallPoint(s.wall, s.u, s.v + s.h, S, H, 2)];
			const pr = corners.map((p) => project(p, cam, cx, cy, focal, ax, e));
			const off = pr.some((p) => !p) || pr.every((p) => p!.x < 0) || pr.every((p) => p!.x > w) || pr.every((p) => p!.y < 0) || pr.every((p) => p!.y > h);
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
			const tf = quadMatrix(s.w, s.h, pr as { x: number; y: number }[]);
			const depth = pr.reduce((m, p) => m + p!.depth, 0) / 4;
			const key = `${tf}|${Math.round(depth)}`;
			if (key !== c.last) {
				c.last = key;
				c.el.style.transform = tf;
				c.el.style.zIndex = String(100000 - Math.round(depth));
			}
		}
	}

	// ---------- board ----------

	showOnBoard(id: string | null): void {
		const n = id ? this.node(id) : undefined;
		this.close();
		if (!n) return;
		this.canvas.selectOnly(n);
		this.canvas.zoomToSelection();
	}

	/** The map changed: the room drawn again (or the first room, if this one is gone). */
	refresh(): void {
		if (this.destroyed || this.lifted) return;
		this.readTree();
		const keep = { me: this.me, yaw: this.yaw, pitch: this.pitch };
		const id = this.roomId === HALL ? (this.tops.length > 1 ? HALL : (this.tops[0] ?? "")) : this.parent.has(this.roomId) ? this.roomId : this.tops.length > 1 ? HALL : (this.tops[0] ?? "");
		this.enter(id, null);
		if (id === this.roomId) {
			this.me = keep.me;
			this.yaw = keep.yaw;
			this.pitch = keep.pitch;
			this.clampMe();
			this.draw();
		}
	}

	// ---------- moving a card ----------

	private rayAt(x: number, y: number): Vec3 {
		const r = this.stage.getBoundingClientRect();
		const f = this.focal();
		const { f: fw, r: rt, d } = axes(this.cam());
		const sx = (x - r.left - r.width / 2) / f;
		const sy = (y - r.top - r.height / 2) / f;
		return { x: fw.x + rt.x * sx + d.x * sy, y: fw.y + rt.y * sx + d.y * sy, z: fw.z + rt.z * sx + d.z * sy };
	}

	private lift(id: string): void {
		this.lifted = id;
		this.cards.get(id)?.el.addClass("is-lifted");
	}

	private dragLifted(x: number, y: number): void {
		const id = this.lifted;
		if (!id) return;
		const hit = hitWall(this.me, this.rayAt(x, y), this.room.S, this.room.H);
		if (!hit) return;
		const idx = dropIndex(this.room, hit.wall, hit.u, hit.v, id);
		const walls = moveCard(this.room.walls, id, hit.wall, idx);
		if (JSON.stringify(walls) === JSON.stringify(this.room.walls)) return;
		this.room = this.layoutNow(walls);
		this.draw();
	}

	private drop(): void {
		const id = this.lifted;
		if (!id) return;
		this.lifted = null;
		this.cards.get(id)?.el.removeClass("is-lifted");
		const all = this.stored();
		all[this.roomId] = this.room.walls.map((w) => [...w]);
		mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ rooms: all } as never));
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
		this.moved = this.pointers.size > 1;
		if (this.anim) {
			this.anim = null;
		}
		window.clearTimeout(this.hold);
		// Held still on a card of a wall: lifted, to move it.
		const card = (e.target as HTMLElement | null)?.closest<HTMLElement>(".opc-room-card");
		const cid = card?.dataset.id;
		if (cid && this.pointers.size === 1 && this.room.slots.some((s) => s.id === cid)) {
			this.hold = window.setTimeout(() => {
				if (!this.moved && this.pointers.size === 1) this.lift(cid);
			}, HOLD_MS);
		}
		const win = this.el.ownerDocument.defaultView!;
		const move = (ev: PointerEvent) => this.onMove(ev);
		const up = (ev: PointerEvent) => {
			if (!this.pointers.has(ev.pointerId)) return;
			const p = this.pointers.get(ev.pointerId)!;
			this.pointers.delete(ev.pointerId);
			if (this.pointers.size) return;
			window.clearTimeout(this.hold);
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
			if (this.lifted) return this.drop();
			if (!this.moved && ev.type === "pointerup") this.tap(p.x0, p.y0);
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
		if (this.lifted) {
			p.x = e.clientX;
			p.y = e.clientY;
			this.dragLifted(e.clientX, e.clientY);
			return;
		}
		if (this.pointers.size === 1) {
			if (!this.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < TAP_PX) return;
			this.moved = true;
			window.clearTimeout(this.hold);
			const dx = e.clientX - p.x;
			const dy = e.clientY - p.y;
			p.x = e.clientX;
			p.y = e.clientY;
			// The walls follow the finger.
			const k = 1 / this.focal();
			this.yaw += dx * k;
			this.pitch = clampPitch(this.pitch - dy * k);
			this.draw();
			return;
		}
		// Two fingers: spreading them walks forward, pinching walks back.
		const [a, b] = [...this.pointers.values()] as [typeof p, typeof p];
		const before = Math.hypot(a.x - b.x, a.y - b.y);
		p.x = e.clientX;
		p.y = e.clientY;
		const after = Math.hypot(a.x - b.x, a.y - b.y);
		const f = { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
		const step = (after - before) * 2.5;
		this.me = { x: this.me.x + f.x * step, y: this.me.y, z: this.me.z + f.z * step };
		this.clampMe();
		this.draw();
	}

	private tap(x: number, y: number): void {
		const hit = this.el.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-room-card");
		const id = hit?.dataset.id;
		if (!id) return;
		if (id === BACK_ID) return this.goBack();
		if (this.cards.get(id)?.door) return this.goThrough(id);
		const now = performance.now();
		const again = this.lastTap.id === id && now - this.lastTap.t < 400;
		this.lastTap = { id, t: now };
		if (again) return this.showOnBoard(id);
		this.walkTo(id, true);
	}

	private readonly onWheel = (e: WheelEvent): void => {
		e.preventDefault();
		if (this.anim) this.anim = null;
		const f = { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
		const step = -e.deltaY * 1.2;
		this.me = { x: this.me.x + f.x * step, y: this.me.y, z: this.me.z + f.z * step };
		this.clampMe();
		this.draw();
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		switch (e.key) {
			case "Escape":
				this.close();
				break;
			case "ArrowLeft":
				this.turn(Math.PI / 8);
				break;
			case "ArrowRight":
				this.turn(-Math.PI / 8);
				break;
			case "ArrowUp":
				this.walk(200);
				break;
			case "ArrowDown":
				this.walk(-200);
				break;
			case "Backspace":
				this.goBack();
				break;
			case "Home":
				this.animateTo(this.cam({ x: 0, y: 0, z: 0 }, this.yaw, 0));
				break;
			case "Enter":
				this.showOnBoard(this.near);
				break;
			default:
				return;
		}
		e.preventDefault();
		e.stopPropagation();
	};
}

/** A polygon in eye space cut where it goes behind the eye (z < near). */
export function clipNear(pts: Vec3[], near: number): Vec3[] {
	const out: Vec3[] = [];
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i]!;
		const b = pts[(i + 1) % pts.length]!;
		const ain = a.z >= near;
		const bin = b.z >= near;
		if (ain) out.push(a);
		if (ain !== bin) {
			const t = (near - a.z) / (b.z - a.z);
			out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: near });
		}
	}
	return out;
}
