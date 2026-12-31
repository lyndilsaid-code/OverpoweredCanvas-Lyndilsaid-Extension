/**
 * Rooms, the 3D view's second way (23 Dec spec, session 16; boards, doors and smooth moves asked for
 * on 26 Dec): you stand in a room, a card with children, whose children hang on its four walls on
 * boards like the grid's. Turn to see the walls, walk closer to read, hold a card to move it to
 * another place or wall. A card with children of its own is a box with a door: near it the door
 * opens and shows its room, and you walk through. The way back is a door in the back wall.
 *
 * Only the room you are in is loaded, and the one behind the door that is open. While you go
 * through, the two rooms share one space (`Passage` in rooms.ts); past the doorway they change
 * places. A room draws itself (room-scene.ts). The walls' order is saved in the board's x-opc
 * `rooms`; text is not edited here. Nothing runs while nothing moves.
 */
import { cardCarryHost } from "../../core/card-carry";
import { setIcon, type App } from "obsidian";
import { numberIn, textIn } from "../../core/canvas-modes";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { plainLine, plainTitle } from "../../ui/title-text";
import { canvasDirection, mutate } from "../shared";
import { USUAL, boardSizes, type FaceSize } from "./face-size";
import { CardFaces } from "../presentation/card-face";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { axes, clampPitch, type Camera } from "./camera";
import { BlockPaint } from "./colors";
import { TOP, layoutSpace, type Vec3 } from "./layout";
import { BACK_ID, RoomScene, outline, rect, trace, type Look, type Pt, type SceneHost } from "./room-scene";
import { HALL, WALL_T, carry, carryBack, common, dropIndex, fromWall, hitWall, moveCard, passage, wallPoint, wallYaw, wallsOf, type Passage, type Pose, type Room } from "./rooms";
import { CardArrows, NavPad, Trail, type NavAct } from "./nav";
import { ModePicker, renderSpacePanel, type SpaceMode, type SpaceOptions } from "./options";
import { barButtonsHost } from "../bar-buttons/api";
import { PresentBar, readingWalk, type Side } from "./present";

const TAP_PX = 7;
const HOLD_MS = 450;
/** Closest the eye comes to a wall. */
const KEEP_OFF = 180;
/** Presenting: straight before the card, from its right, from its left. */
const SIDEWAYS = [0, 0.75, -0.75] as const;
/** A door you look at opens from this far, and closes again beyond the second. */
const OPENS = 460;
const CLOSES = 600;
const SWING_MS = 420;
/** The eye passes from room to room this far from the doorway (the opening fills the view there). */
const CROSS = 45;
/** Pushing on against a door by this much goes through it. */
const PUSH = 120;

/** An open (or opening) door of the room you are in, and the room behind it. */
interface Opening {
	scene: RoomScene;
	/** The door in this room, and the same one in the next. */
	door: string;
	other: string;
	pass: Passage;
	/** 0 closed, 1 open; and where it is going. */
	t: number;
	want: 0 | 1;
}

const smooth = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const near = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class RoomsView {
	readonly el: HTMLElement;
	private stage: HTMLElement;
	private board: HTMLCanvasElement;
	private behind: HTMLElement;
	private hinge: HTMLElement;
	private front: HTMLElement;
	private faces: CardFaces;
	private host: SceneHost;
	private parent = new Map<string, string>();
	private kids: (id: string) => string[] = () => [];
	private tops: string[] = [];
	/** The room you are in. */
	private scene!: RoomScene;
	private opening: Opening | null = null;
	/** Where the eye stands, and where it looks. */
	me: Vec3 = { x: 0, y: 0, z: 0 };
	yaw = 0;
	pitch = 0;
	/** The card last walked to (for "Show on the board"). */
	near: string | null = null;
	/** Where the fingers want the eye: it glides there. */
	private aim: Pose | null = null;
	private ease = 60;
	private speed: { t: number; yaw: number; pitch: number }[] = [];
	private anim: { keys: Pose[]; at: number[]; t0: number; ms: number; done?: () => void } | null = null;
	/** Going through a door: fingers wait. `go`: what follows once the door is open. */
	private passing = false;
	private go: (() => void) | null = null;
	private push = 0;
	/** Card by card: which one is shown, all of them in order, and the side they are seen from. */
	private present: { bar: PresentBar; at: string; order: string[]; side: number } | null = null;
	private picker!: ModePicker;
	private pad: NavPad | null = null;
	private arrows: CardArrows;
	private trail = new Trail<{ room: string; pose: Pose; near: string | null }>();
	/** On the way to a place been to: arriving there adds none. */
	private retracing = false;
	/** Just come in, not moved yet: while the cards take their sizes you stay where the room is seen best. */
	private fresh = false;
	private frame = 0;
	private last = 0;
	private panelEl: HTMLElement | null = null;
	private resize: ResizeObserver;
	private pointers = new Map<number, { x: number; y: number; x0: number; y0: number }>();
	private moved = false;
	private hold = 0;
	lifted: string | null = null;
	private lastTap = { id: "", t: 0 };
	private destroyed = false;
	private sizes = new Map<string, FaceSize>();
	/** Frames drawn (for checks: nothing is drawn while idle). */
	draws = 0;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		readonly canvas: CanvasLike,
		private readonly options: () => SpaceOptions,
		private readonly setOptions: (patch: Partial<SpaceOptions>) => void,
		private readonly onClose: () => void,
		private readonly go3d: (mode: SpaceMode, focus: string | null) => void,
		start: string | null,
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-3d is-rooms", attr: { dir: "ltr", tabindex: "-1" } });
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.buildBar();
		this.stage = this.el.createDiv({ cls: "opc-3d-stage" });
		this.board = this.stage.createEl("canvas", { cls: "opc-room-walls" });
		this.behind = this.stage.createDiv({ cls: "opc-room-layer is-behind" });
		this.hinge = this.stage.createDiv({ cls: "opc-room-layer is-hinge" });
		this.front = this.stage.createDiv({ cls: "opc-room-layer is-front" });
		this.host = {
			faces: this.faces,
			paint: new BlockPaint(ctx, this.faces, this.el),
			cardWidth: () => this.options().cardWidth,
			sizeOf: (id) => this.sizes.get(id) ?? USUAL,
			kidsOf: (id) => this.kidsOf(id),
			above: (id) => this.above(id),
			titleOf: (id) => this.titleOf(id),
			nameOf: (id) => {
				const n = this.node(id);
				return n ? plainLine(nodeText(n.getData())) : "";
			},
			wallsFor: (id) => this.wallsFor(id),
			oneWall: () => this.oneWall,
			node: (id) => this.node(id),
			t: (key, vars) => this.t(key, vars),
			changed: (scene) => {
				if (scene === this.scene && !this.passing) this.me = this.fresh ? this.middle(this.room) : this.inRoom(this.me);
				this.link();
				this.draw();
			},
		};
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
		this.arrows = new CardArrows(this.el, (k, v) => this.t(k, v), () => this.toMother(), () => this.toChild());
		this.enter(room, null, false);
		if (face) this.walkTo(face, false);
		this.mark();
		this.syncPad();
		this.resize = new ResizeObserver(() => this.draw());
		this.resize.observe(this.stage);
		this.el.focus({ preventScroll: true });
	}

	get roomId(): string {
		return this.scene?.id ?? "";
	}

	get room(): Room {
		return this.scene.room;
	}

	/** The rooms loaded right now: the one you are in, and the one behind an open door. */
	get loaded(): string[] {
		return this.opening ? [this.roomId, this.opening.scene.id] : [this.roomId];
	}

	private offBar: (() => void) | undefined;

	destroy(): void {
		this.offBar?.();
		if (this.destroyed) return;
		this.destroyed = true;
		cancelAnimationFrame(this.frame);
		window.clearTimeout(this.hold);
		this.resize.disconnect();
		this.scene.destroy();
		this.opening?.scene.destroy();
		this.el.remove();
	}

	/** The room and where one stands in it, to come back to when the canvas reopens. */
	place(): Record<string, unknown> {
		return { room: this.roomId, me: { ...this.me }, yaw: this.yaw, pitch: this.pitch };
	}

	showPlace(p: Record<string, unknown>): void {
		const room = textIn(p.room);
		if (!room || (room !== this.roomId && !(this.parent.has(room) && this.kidsOf(room).length))) return;
		if (room !== this.roomId) this.enter(room, null, false);
		const me = p.me as Partial<Vec3> | undefined;
		const [x, y, z, yaw, pitch] = [me?.x, me?.y, me?.z, p.yaw, p.pitch].map((v) => numberIn(v));
		if (x == null || y == null || z == null || yaw == null || pitch == null) return;
		this.me = this.inRoom({ x, y, z });
		this.yaw = yaw;
		this.pitch = pitch;
		this.fresh = false;
		this.draw();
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
		this.sizes = boardSizes(this.ctx, [...nodes.keys()].flatMap((id) => this.node(id) ?? []));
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

	private get oneWall(): boolean {
		return this.options().roomWalls === "one";
	}

	/** Where the cards were hung by hand: each arrangement keeps its own. */
	private stored(): Record<string, string[][]> {
		const root = this.ctx.data.root(this.canvas).get() as { rooms?: Record<string, string[][]>; roomsOneWall?: Record<string, string[][]> };
		return { ...((this.oneWall ? root.roomsOneWall : root.rooms) ?? {}) };
	}

	/** A room's cards, wall by wall. */
	private wallsFor(id: string): string[][] {
		const kids = this.kidsOf(id);
		const stored = this.stored()[id];
		if (!this.oneWall) return wallsOf(kids, stored);
		const order = (stored?.[0] ?? []).filter((k) => kids.includes(k));
		return [[...order, ...kids.filter((k) => !order.includes(k))], [], [], []];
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
		this.offBar = barButtonsHost.viewBar?.(tools, "space", { edge: "right" });
		this.picker = new ModePicker(tools, "rooms", { t: (k) => this.t(k), options: () => this.options(), set: (patch) => this.change(patch), go: (m) => this.go3d(m, this.present?.at ?? (this.roomId === HALL ? null : this.roomId)) });
		this.button(tools, "nav-toggle", "compass", this.t("space.nav.toggle"), () => this.change({ nav: !this.options().nav }));
		this.button(tools, "present", "presentation", this.t("space.present"), () => this.togglePresent());
		this.button(tools, "back", "door-open", this.t("space.back"), () => this.goBack());
		this.button(tools, "board", "locate", this.t("space.board"), () => this.showOnBoard(this.near ?? (this.roomId === HALL ? null : this.roomId)));
		this.button(tools, "options", "sliders-horizontal", this.t("space.options"), () => this.togglePanel());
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
		renderSpacePanel(
			this.panelEl,
			{
				t: (k) => this.t(k),
				options: () => this.options(),
				set: (patch) => this.change(patch),
				close: () => this.togglePanel(),
			},
			true,
		);
	}

	private change(patch: Partial<SpaceOptions>): void {
		this.setOptions(patch);
		this.fillPanel();
		this.picker.sync();
		if ("nav" in patch) this.syncPad();
		if (patch.cardWidth !== undefined) this.refresh();
		if (patch.roomWalls) {
			// The same room hung the other way, seen from its middle; the presentation goes on from its card.
			this.trail = new Trail();
			this.enter(this.roomId, null);
			if (this.present) {
				this.present.order = this.readingOrder();
				this.present.bar.sync();
				this.travel();
			}
		}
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

	/** The card the arrows start from: the one walked up to, else the room's own. */
	private get here(): string {
		return this.near ?? this.roomId;
	}

	private canFind(act: NavAct): boolean {
		if (act === "back" || act === "on") return this.trail.can(act === "back" ? -1 : 1);
		if (act === "mother") return !!this.near || !!this.above(this.roomId);
		return act !== "child" || this.kidsOf(this.here).length > 0;
	}

	private find(act: NavAct): void {
		if (this.passing) return;
		if (act === "back" || act === "on") this.retrace(act === "back" ? -1 : 1);
		else if (act === "mother") this.toMother();
		else if (act === "child") this.toChild();
		else if (act === "left" || act === "right") this.turn(((act === "left" ? 1 : -1) * Math.PI) / 2);
		else this.walk(act === "nearer" ? 300 : -300);
	}

	/** To the card this one hangs from: out of the room, up to its door. */
	private toMother(): void {
		if (this.passing) return;
		const mother = this.roomId;
		if (this.above(mother)) this.goThrough(BACK_ID, () => this.walkTo(mother));
		else this.walkPath([{ me: this.middle(this.room), yaw: 0, pitch: 0 }]);
	}

	/** To its first child: into its room, up to the card. */
	private toChild(): void {
		if (this.passing) return;
		const first = this.hung(this.here)[0];
		if (!first) return;
		if (this.here === this.roomId) this.walkTo(first);
		else this.goThrough(this.here, () => this.walkTo(first));
	}

	/** Where you stand now is the last place of the way walked. */
	private mark(): void {
		if (this.retracing) this.retracing = false;
		else
			this.trail.add({ room: this.roomId, pose: this.pose(), near: this.near }, (a, b) => {
				const turned = Math.abs(near(a.pose.yaw, b.pose.yaw) - a.pose.yaw);
				return a.room === b.room && a.near === b.near && turned < 0.4 && Math.hypot(a.pose.me.x - b.pose.me.x, a.pose.me.z - b.pose.me.z) < 200;
			});
		this.pad?.sync();
	}

	/** Back the way you came, or on along it again: on foot where a door leads there. */
	private retrace(by: 1 | -1): void {
		const to = this.trail.go(by);
		if (!to) return;
		if (to.room !== HALL && !this.parent.has(to.room)) return this.retrace(by);
		const stand = () => {
			this.near = to.near;
			this.retracing = true;
			this.walkPath([to.pose]);
		};
		if (to.room === this.roomId) return stand();
		if (this.above(this.roomId) === to.room) return this.goThrough(BACK_ID, stand);
		if (this.above(to.room) === this.roomId) return this.goThrough(to.room, stand);
		this.fade(() => {
			this.enter(to.room, null, false);
			stand();
		});
	}

	private placeArrows(k: Look): void {
		const s = this.near && !this.passing && !this.anim ? this.scene.slot(this.near) : undefined;
		const pts = s && fromWall(s.wall, k.e, this.room.S) > 0 ? outline(rect(s, this.room, 0), k) : [];
		const [l, r] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))];
		const [t, b] = [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];
		if (pts.length < 3 || r < 0 || l > k.w || b < 0 || t > k.h) return this.arrows.hide();
		const top = this.stage.offsetTop;
		const child = this.hung(this.near!)[0];
		this.arrows.show({ l, r, b: b + top }, { w: k.w, h: k.h + top }, this.roomId === HALL ? null : this.titleOf(this.roomId), child ? this.titleOf(child) : null);
	}

	/** A tap on the floor: you go to stand there, still looking at the card before you. */
	private stepTo(x: number, y: number): void {
		const dir = this.rayAt(x, y);
		const { S, H } = this.room;
		if (dir.y <= 0) return;
		const t = (H / 2 - this.me.y) / dir.y;
		const p = { x: this.me.x + dir.x * t, z: this.me.z + dir.z * t };
		if (Math.max(Math.abs(p.x), Math.abs(p.z)) > S / 2) return;
		const me = this.inRoom({ x: p.x, y: this.me.y, z: p.z });
		// The card walked up to; else the one in the middle of the view, or that spot of the wall.
		const r = this.stage.getBoundingClientRect();
		const mid = hitWall(this.me, this.rayAt(r.left + r.width / 2, r.top + r.height / 2), S, H);
		const s = (this.near && this.scene.slot(this.near)) || this.room.slots.find((c) => mid && c.wall === mid.wall && mid.u >= c.u && mid.u <= c.u + c.w && mid.v >= c.v && mid.v <= c.v + c.h);
		const c = s ? wallPoint(s.wall, s.u + s.w / 2, s.v + s.h / 2, S, H) : mid ? wallPoint(mid.wall, mid.u, mid.v, S, H) : null;
		const far = c ? Math.hypot(me.x - c.x, me.z - c.z) : 0;
		if (!c || far < 1) return this.walkPath([{ me, yaw: this.yaw, pitch: 0 }]);
		this.walkPath([{ me, yaw: Math.atan2(me.x - c.x, me.z - c.z), pitch: clampPitch(Math.atan2(c.y - me.y, far)) }]);
	}

	// ---------- presenting ----------

	private togglePresent(): void {
		if (this.present) {
			this.present.bar.destroy();
			this.present = null;
		} else {
			const order = this.readingOrder();
			const at = this.near ?? (this.roomId === HALL ? order[0] : this.roomId);
			if (!at || !order.includes(at)) return;
			this.present = { at, order, side: 0, bar: null as never };
			const show = (id: string | undefined) => {
				if (!id || !this.present) return;
				this.present.at = id;
				this.present.bar.sync();
				this.travel();
			};
			this.present.bar = new PresentBar(this.el, {
				t: (k, v) => this.t(k, v),
				titleOf: (id) => this.titleOf(id),
				state: () => ({ at: this.present!.order.indexOf(this.present!.at), of: this.present!.order.length, sides: this.sides() }),
				step: (by) => show(this.present!.order[this.present!.order.indexOf(this.present!.at) + by]),
				show,
				turn: () => {
					this.present!.side = (this.present!.side + 1) % SIDEWAYS.length;
					this.travel();
				},
				stop: () => this.togglePresent(),
			});
			this.travel();
		}
		this.el.toggleClass("is-presenting", !!this.present);
		this.el.querySelector(".opc-3d-present")?.toggleClass("is-active", !!this.present);
	}

	/** A room's cards as they hang: wall after wall. */
	private hung(id: string): string[] {
		return this.wallsFor(id).flat();
	}

	private readingOrder(): string[] {
		return readingWalk(this.tops.length > 1 ? this.hung(HALL) : this.tops, (id) => this.hung(id));
	}

	/** The room a card hangs in (the first card of a map: its own, over the front wall). */
	private roomOf(id: string): string {
		return this.above(id) ?? id;
	}

	/** One door at a time toward the card presented, then up to it. */
	private travel(): void {
		const p = this.present;
		if (!p || this.passing || this.destroyed) return;
		const to = this.roomOf(p.at);
		if (to === this.roomId) return this.walkTo(p.at, true, SIDEWAYS[p.side]);
		const on = () => this.travel();
		// Down to it, up out of here, or neither: another branch, reached at once.
		for (let r: string | null = to; r; r = this.above(r)) if (this.above(r) === this.roomId) return this.goThrough(r, on);
		let near = 0;
		for (let r: string | null = this.roomId; r && near < 3; r = this.above(r), near++) if (this.kidsUnder(r, to)) return this.goThrough(BACK_ID, on);
		this.fade(() => {
			this.enter(to, null, false);
			on();
		});
	}

	/** Whether `to` is `room` itself or below it. */
	private kidsUnder(room: string, to: string): boolean {
		for (let r: string | null = to; r; r = this.above(r)) if (r === room) return true;
		return false;
	}

	/** Beside it on the wall (or the next wall), over and under it, into its room and out of this one. */
	private sides(): Partial<Record<Side, string>> {
		const at = this.present!.at;
		const room = this.roomOf(at);
		const out: Partial<Record<Side, string>> = {};
		const inner = this.hung(at)[0];
		if (room === at) {
			if (inner) out.down = inner;
			return out;
		}
		const all = this.hung(room);
		const i = all.indexOf(at);
		out.right = all[i + 1];
		out.left = all[i - 1];
		out.up = room === HALL ? undefined : room;
		out.down = inner;
		return out;
	}

	// ---------- rooms ----------

	/** Goes into a room at once; `from`: the room you came out of (you face its door). */
	enter(id: string, from: string | null, stop = true): void {
		this.dropOpening();
		this.scene?.destroy();
		this.scene = new RoomScene(this.host, this.front, id);
		this.near = null;
		this.lifted = null;
		this.anim = null;
		this.aim = null;
		this.go = null;
		this.passing = false;
		// Facing the front wall, or the door you came through.
		this.me = from ? { x: 0, y: 0, z: 0 } : this.middle(this.room);
		const door = from ? this.scene.door(from) : undefined;
		this.yaw = door ? wallYaw(door.wall) : 0;
		this.pitch = 0;
		this.fresh = !from;
		this.syncBar();
		this.draw();
		if (stop) this.mark();
	}

	private goBack(): void {
		if (this.above(this.roomId) !== null) this.goThrough(BACK_ID);
	}

	/** The room behind a door of this one, loaded; the door swings open once it is ready. */
	private openDoor(id: string): Opening | null {
		if (this.opening?.door === id) {
			this.opening.want = 1;
			return this.opening;
		}
		this.dropOpening();
		const to = id === BACK_ID ? this.above(this.roomId) : id;
		const here = this.scene.door(id);
		if (to === null || !here) return null;
		const scene = new RoomScene(this.host, this.behind, to);
		const other = id === BACK_ID ? this.roomId : BACK_ID;
		const there = scene.door(other);
		if (!there) {
			scene.destroy();
			return null;
		}
		this.opening = { scene, door: id, other, pass: passage(this.room, here, scene.room, there), t: 0, want: 1 };
		this.hinge.appendChild(this.scene.leaves.get(id)!.el);
		return this.opening;
	}

	private dropOpening(): void {
		const o = this.opening;
		if (!o) return;
		this.opening = null;
		o.scene.destroy();
		const leaf = this.scene.leaves.get(o.door);
		if (leaf) {
			leaf.last = "";
			this.scene.el.appendChild(leaf.el);
		}
	}

	/** Rooms hung again: where their shared doorway is now. */
	private link(): void {
		const o = this.opening;
		if (!o) return;
		const here = this.scene.door(o.door);
		const there = o.scene.door(o.other);
		if (here && there) o.pass = passage(this.room, here, o.scene.room, there);
		else this.dropOpening();
	}

	/** Past the doorway: the next room is the one you are in, the other stays behind its door. */
	private cross(): void {
		const o = this.opening!;
		const old = this.scene;
		const at = carry(o.pass, { me: this.me, yaw: this.yaw, pitch: this.pitch });
		this.me = at.me;
		this.yaw = at.yaw;
		if (this.anim) this.anim.keys = this.anim.keys.map((k) => carry(o.pass, k));
		const leaf = old.leaves.get(o.door)!;
		leaf.last = "";
		old.el.appendChild(leaf.el);
		this.scene = o.scene;
		this.front.appendChild(o.scene.el);
		o.scene.el.removeClass("is-out");
		o.scene.el.style.clipPath = "";
		this.behind.appendChild(old.el);
		this.opening = { scene: old, door: o.other, other: o.door, pass: o.pass, t: o.t, want: o.want };
		this.hinge.appendChild(this.scene.leaves.get(o.other)!.el);
		this.link();
		this.near = null;
		this.syncBar();
	}

	/**
	 * Through a door on foot: up to it, and once it is open on into its room. Back out of a room you
	 * step backward if you were facing it (you see it grow smaller and its door close), or walk out
	 * and turn round to the door.
	 */
	private goThrough(id: string, then?: () => void): void {
		if (this.passing) return;
		const d = this.scene.door(id);
		const o = d && this.openDoor(id);
		if (!d || !o)
			return this.fade(() => {
				this.enter(id === BACK_ID ? (this.above(this.roomId) ?? this.roomId) : id, id === BACK_ID ? this.roomId : null, !then);
				then?.();
			});
		this.passing = true;
		this.near = null;
		this.aim = null;
		const yaw = wallYaw(d.wall);
		const back = id === BACK_ID && Math.cos(this.yaw - yaw) < 0.3;
		const mid = d.v + d.h / 2;
		const front: Pose = { me: wallPoint(d.wall, d.u + d.w / 2, mid, this.room.S, this.room.H, back ? 300 : 380), yaw: back ? yaw + Math.PI : yaw, pitch: 0 };
		this.go = () => {
			this.scene.still = true;
			o.scene.still = true;
			const { room } = o.scene;
			const there = o.scene.door(o.other)!;
			const face = wallYaw(there.wall);
			const pose = (off: number, look: number, v = there.v + there.h / 2): Pose => ({ me: wallPoint(there.wall, there.u + there.w / 2, v, room.S, room.H, off), yaw: look, pitch: 0 });
			const far = Math.max(CLOSES + 10, Math.min(room.S / 2, 760));
			const keys = back
				? [pose(130, face), pose(far, face, Math.max(room.H / 2, there.v))]
				: id === BACK_ID
					? [pose(130, face + Math.PI), pose(480, face + Math.PI), pose(far, face, Math.max(room.H / 2, there.v))]
					: [pose(130, face + Math.PI), { me: this.middle(room), yaw: 0, pitch: 0 }];
			this.walkPath(keys.map((k) => carryBack(o.pass, k)), () => {
				this.passing = false;
				if (this.opening) this.opening.want = 0;
				this.scene.settle();
				this.opening?.scene.settle();
				then?.();
			});
		};
		this.walkPath([front]);
	}

	private fade(then: () => void): void {
		this.stage.addClass("is-fading");
		window.setTimeout(() => {
			if (this.destroyed) return;
			then();
			this.stage.removeClass("is-fading");
		}, 160);
	}

	/** Near a door and looking at it, it opens; farther off or turned away, it closes. */
	private tend(): void {
		if (this.passing || this.lifted) return;
		const look = { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
		const seen = (id: string) => {
			const d = this.scene.door(id)!;
			const p = wallPoint(d.wall, d.u + d.w / 2, d.v, this.room.S, this.room.H);
			const x = p.x - this.me.x;
			const z = p.z - this.me.z;
			const far = Math.hypot(x, z) || 1;
			return { far, facing: (x * look.x + z * look.z) / far };
		};
		const o = this.opening;
		if (o) {
			const s = seen(o.door);
			o.want = s.far < CLOSES && s.facing > 0.5 ? 1 : 0;
			if (o.want) return;
		}
		let best: string | null = null;
		let far = OPENS;
		for (const d of this.room.doors) {
			const s = seen(d.id);
			if (s.facing > 0.85 && s.far < far) {
				far = s.far;
				best = d.id;
			}
		}
		if (best && (!o || o.t === 0 || o.door === best)) this.openDoor(best);
	}

	// ---------- the eye ----------

	/** The camera for the eye at `me`, looking along yaw / pitch (the orbit target 1 unit ahead). */
	cam(): Camera {
		return this.camAt({ me: this.me, yaw: this.yaw, pitch: this.pitch });
	}

	private camAt(p: Pose): Camera {
		const cp = Math.cos(p.pitch);
		return { yaw: p.yaw, pitch: p.pitch, dist: 1, target: { x: p.me.x - Math.sin(p.yaw) * cp, y: p.me.y + Math.sin(p.pitch), z: p.me.z - Math.cos(p.yaw) * cp } };
	}

	private inRoom(p: Vec3): Vec3 {
		const h = this.room.S / 2 - KEEP_OFF;
		const v = this.room.H / 2 - 120;
		return { x: Math.max(-h, Math.min(h, p.x)), y: Math.max(-v, Math.min(v, p.y)), z: Math.max(-h, Math.min(h, p.z)) };
	}

	/** Where you stand to take a room in: its middle, or far enough back to see the one wall that has everything. */
	private middle(room: Room): Vec3 {
		if (!this.oneWall) return { x: 0, y: 0, z: 0 };
		const on = room.boards.filter((b) => b.wall === 0);
		const wide = Math.max(0, ...on.map((b) => Math.abs(b.u - room.S / 2)), ...on.map((b) => Math.abs(b.u + b.w - room.S / 2))) * 2 + 120;
		const far = Math.max((room.H * this.focal()) / (this.stage.clientHeight || 600), (wide * this.focal()) / (this.stage.clientWidth || 800));
		return { x: 0, y: 0, z: Math.max(0, Math.min(room.S / 2 - KEEP_OFF, far - room.S / 2)) };
	}

	private focal(): number {
		return Math.max(300, Math.min(this.stage.clientWidth || 800, this.stage.clientHeight || 600)) * 0.9;
	}

	private pose(): Pose {
		return { me: { ...this.me }, yaw: this.yaw, pitch: this.pitch };
	}

	/** Turns on the spot (radians, left is positive). */
	private turn(by: number): void {
		if (this.passing) return;
		// Pressed again while turning: on from where it was going.
		const from = this.anim?.keys.at(-1) ?? this.pose();
		this.walkPath([{ me: from.me, yaw: from.yaw + by, pitch: 0 }]);
	}

	/** Walks forward (negative: back), staying inside the room; on against an open door, through it. */
	private walk(by: number, glide = false): void {
		if (this.passing) return;
		const from = glide ? (this.aim ?? this.pose()) : (this.anim?.keys.at(-1) ?? this.pose());
		const to = { x: from.me.x - Math.sin(from.yaw) * by, y: from.me.y, z: from.me.z - Math.cos(from.yaw) * by };
		const me = this.inRoom(to);
		const stopped = Math.hypot(to.x - me.x, to.z - me.z);
		this.push = by > 0 && stopped > 0.5 ? this.push + Math.min(by, stopped) : 0;
		const o = this.opening;
		if (o?.want && this.push > PUSH) {
			const d = this.scene.door(o.door)!;
			if (Math.cos(this.yaw - wallYaw(d.wall)) > 0.6 && fromWall(d.wall, this.me, this.room.S) < KEEP_OFF + 60) {
				this.push = 0;
				return this.goThrough(o.door);
			}
		}
		const next: Pose = { me, yaw: from.yaw, pitch: from.pitch };
		if (!glide) return this.walkPath([next]);
		this.anim = null;
		this.aim = next;
		this.ease = 60;
		this.loop();
	}

	/** Walks up to a card, facing its wall, close enough to read it. */
	walkTo(id: string, animate = true, side = 0): void {
		const s = this.scene.slot(id);
		if (!s) return;
		this.near = id === BACK_ID ? null : id;
		const { S, H } = this.room;
		const w = this.stage.clientWidth || 800;
		const d = Math.max(KEEP_OFF + 40, Math.min(S / 2, (s.w * this.focal()) / (0.62 * w)));
		const mid = wallPoint(s.wall, s.u + s.w / 2, s.v + s.h / 2, S, H, d);
		const me = { x: mid.x, y: Math.max(-H / 2 + 120, Math.min(H / 2 - 120, mid.y)), z: mid.z };
		if (side) {
			// From one side: round the card, as far as the walls let you.
			const c = wallPoint(s.wall, s.u + s.w / 2, s.v + s.h / 2, S, H, 0);
			const yaw = wallYaw(s.wall) + side;
			const at = this.inRoom({ x: c.x + Math.sin(yaw) * d * 1.1, y: me.y, z: c.z + Math.cos(yaw) * d * 1.1 });
			return this.walkPath([{ me: at, yaw: Math.atan2(at.x - c.x, at.z - c.z), pitch: clampPitch(Math.atan2(c.y - at.y, d)) }]);
		}
		// Looking up or down a little when the card is higher or lower than the eye can go.
		const to: Pose = { me, yaw: wallYaw(s.wall), pitch: clampPitch(Math.atan2(mid.y - me.y, d)) };
		if (animate) return this.walkPath([to]);
		Object.assign(this, to);
		this.fresh = false;
		this.draw();
	}

	/** Glides along poses, at one speed however long the way (turning counts as walking). */
	private walkPath(keys: Pose[], done?: () => void): void {
		const all = [this.pose(), ...keys];
		for (let i = 1; i < all.length; i++) all[i] = { ...all[i]!, yaw: near(all[i - 1]!.yaw, all[i]!.yaw) };
		const at = [0];
		for (let i = 1; i < all.length; i++) {
			const a = all[i - 1]!;
			const b = all[i]!;
			at.push(at[i - 1]! + Math.max(1, Math.hypot(b.me.x - a.me.x, b.me.y - a.me.y, b.me.z - a.me.z) / this.options().walkSpeed, (Math.abs(b.yaw - a.yaw) * 380) / this.options().turnSpeed));
		}
		const way = at.at(-1)!;
		this.aim = null;
		// Speeds are percents: 100 walks 800 units, or turns by a quarter and a half, in about half a second.
		this.anim = { keys: all, at: at.map((x) => x / way), t0: performance.now(), ms: Math.max(140, Math.min(1500, 160 + way * 60)), done };
		this.loop();
	}

	private loop(): void {
		this.fresh = false;
		if (this.frame || this.destroyed) return;
		this.last = 0;
		// Moving: the browser keeps the cards as pictures; at rest they are drawn sharp again.
		this.stage.addClass("is-moving");
		this.frame = requestAnimationFrame(this.step);
	}

	private readonly step = (now: number): void => {
		this.frame = 0;
		if (this.destroyed) return;
		const dt = this.last ? Math.min(50, Math.max(1, now - this.last)) : 16;
		this.last = now;
		let done: (() => void) | undefined;
		if (this.anim) {
			const a = this.anim;
			const t = Math.max(0, Math.min(1, (now - a.t0) / a.ms));
			const e = smooth(t);
			let i = 1;
			while (i < a.at.length - 1 && a.at[i]! < e) i++;
			const k = Math.min(1, (e - a.at[i - 1]!) / (a.at[i]! - a.at[i - 1]! || 1));
			const p = a.keys[i - 1]!;
			const q = a.keys[i]!;
			const l = (x: number, y: number) => x + (y - x) * k;
			this.me = { x: l(p.me.x, q.me.x), y: l(p.me.y, q.me.y), z: l(p.me.z, q.me.z) };
			this.yaw = l(p.yaw, q.yaw);
			this.pitch = l(p.pitch, q.pitch);
			if (t >= 1) {
				this.anim = null;
				done = a.done;
			}
		} else if (this.aim) {
			const k = 1 - Math.exp(-dt / this.ease);
			const a = this.aim;
			const d = { x: a.me.x - this.me.x, y: a.me.y - this.me.y, z: a.me.z - this.me.z, yaw: a.yaw - this.yaw, pitch: a.pitch - this.pitch };
			const there = Math.abs(d.yaw) + Math.abs(d.pitch) < 0.0006 && Math.hypot(d.x, d.y, d.z) < 0.4;
			const by = there ? 1 : k;
			this.me = { x: this.me.x + d.x * by, y: this.me.y + d.y * by, z: this.me.z + d.z * by };
			this.yaw += d.yaw * by;
			this.pitch += d.pitch * by;
			if (there) this.aim = null;
		}
		let o = this.opening;
		if (o) {
			const speed = (dt / SWING_MS) * Math.sqrt(this.options().walkSpeed / 100);
			if (!o.want) o.t = Math.max(0, o.t - speed);
			else if (o.scene.ready) o.t = Math.min(1, o.t + speed);
			if (this.passing && this.anim) {
				const d = this.scene.door(o.door)!;
				const far = fromWall(d.wall, this.me, this.room.S);
				if (Math.cos(this.yaw - wallYaw(d.wall)) > 0 ? far < CROSS : far < -(CROSS + WALL_T)) this.cross();
			}
		}
		done?.();
		if (this.go && !this.anim && (o?.t ?? 1) > 0.8) {
			const go = this.go;
			this.go = null;
			go();
		}
		this.tend();
		o = this.opening;
		if (o && !o.want && o.t === 0) {
			this.dropOpening();
			o = null;
		}
		this.draw();
		if (this.anim || this.aim || this.go || (o && o.t !== o.want)) this.frame = requestAnimationFrame(this.step);
		else {
			this.stage.removeClass("is-moving");
			this.mark();
		}
	};

	// ---------- drawing ----------

	private look(p: Pose): Look {
		const cam = this.camAt(p);
		return { cam, ax: axes(cam), e: p.me, w: this.stage.clientWidth || 800, h: this.stage.clientHeight || 600, focal: this.focal() };
	}

	draw(): void {
		if (this.destroyed || !this.scene) return;
		this.draws++;
		const at = this.pose();
		const k = this.look(at);
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const { board } = this;
		if (board.width !== Math.round(k.w * dpr) || board.height !== Math.round(k.h * dpr)) {
			board.width = Math.round(k.w * dpr);
			board.height = Math.round(k.h * dpr);
		}
		const g = board.getContext("2d");
		if (!g) return;
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, k.w, k.h);
		const o = this.opening;
		// The elements first: a card's sides are drawn only where it shows.
		this.scene.place(k, o?.door);
		this.scene.paint(g, k);
		const d = o && this.scene.door(o.door);
		let hole: Pt[] = [];
		if (o && d) {
			hole = fromWall(d.wall, k.e, this.room.S) > 0 ? outline(rect(d, this.room, 0), k) : [];
			const far = outline(rect(d, this.room, -WALL_T), k);
			const seen = o.t > 0 && hole.length > 2 && far.length > 2 ? common(far, hole) : [];
			const show = seen.length > 2;
			o.scene.el.toggleClass("is-out", !show);
			if (show) {
				const there = this.look(carry(o.pass, at));
				o.scene.place(there);
				g.save();
				trace(g, hole);
				g.clip();
				// The thickness of the wall, and in it the next room.
				g.fillStyle = "#0006";
				g.fillRect(0, 0, k.w, k.h);
				trace(g, seen);
				g.clip();
				g.clearRect(0, 0, k.w, k.h);
				o.scene.paint(g, there);
				g.restore();
				o.scene.el.style.clipPath = shape(seen);
			}
			this.scene.swing(o.door, smooth(o.t) * 1.54, k);
			this.hinge.style.clipPath = hole.length > 2 ? shape(hole) : "polygon(0 0)";
		}
		this.placeArrows(k);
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
		if (this.destroyed || this.lifted || this.passing) return;
		this.readTree();
		const keep = { me: this.me, yaw: this.yaw, pitch: this.pitch };
		const id = this.roomId === HALL ? (this.tops.length > 1 ? HALL : (this.tops[0] ?? "")) : this.parent.has(this.roomId) ? this.roomId : this.tops.length > 1 ? HALL : (this.tops[0] ?? "");
		const same = id === this.roomId;
		this.enter(id, null, false);
		if (same) {
			this.me = keep.me;
			this.yaw = keep.yaw;
			this.pitch = keep.pitch;
			this.me = this.inRoom(this.me);
			this.fresh = false;
			this.draw();
		}
		if (this.present) {
			this.present.order = this.readingOrder();
			if (this.present.order.includes(this.present.at)) this.present.bar.sync();
			else this.togglePresent();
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
		this.scene.cards.get(id)?.el.addClass("is-lifted");
		const pointer = [...this.pointers.keys()][0];
		const before = this.room.walls.map((w) => [...w]);
		if (pointer !== undefined)
			cardCarryHost.begin?.(
				{ canvas: this.canvas, ids: [id] },
				{
					el: this.stage,
					pointerId: pointer,
					// Over another map: the card goes back where it hung.
					away: () => {
						this.scene.room = this.scene.layoutNow(before);
						this.link();
						this.draw();
					},
				},
			);
	}

	private dragLifted(x: number, y: number): void {
		const id = this.lifted;
		// (Over another map it hangs where it was: that map shows the rest.)
		if (!id || this.el.doc.body.hasClass("opc-card-carry")) return;
		const hit = hitWall(this.me, this.rayAt(x, y), this.room.S, this.room.H);
		if (!hit || (this.oneWall && hit.wall)) return;
		const idx = dropIndex(this.room, hit.wall, hit.u, hit.v, id);
		const walls = moveCard(this.room.walls, id, hit.wall, idx);
		if (JSON.stringify(walls) === JSON.stringify(this.room.walls)) return;
		this.scene.room = this.scene.layoutNow(walls);
		this.link();
		this.draw();
	}

	private drop(): void {
		const id = this.lifted;
		if (!id) return;
		this.lifted = null;
		this.scene.cards.get(id)?.el.removeClass("is-lifted");
		if (this.el.doc.body.hasClass("opc-card-carry")) return;
		const all = this.stored();
		all[this.roomId] = this.room.walls.map((w) => [...w]);
		mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ [this.oneWall ? "roomsOneWall" : "rooms"]: all } as never));
	}

	// ---------- fingers, mouse, keys ----------

	private readonly onDown = (e: PointerEvent): void => {
		if (e.button > 0) return;
		e.preventDefault();
		if (this.passing) return;
		try {
			this.stage.setPointerCapture?.(e.pointerId);
		} catch {
			// a pointer made by a tutorial: nothing to capture
		}
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
		this.moved = this.pointers.size > 1;
		// A touch stops the glide.
		this.anim = null;
		this.aim = null;
		this.speed = [];
		this.push = 0;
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
			else this.glide();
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
			// The view glides after the finger, at the chosen speed.
			const k = (1.7 * this.options().turnSpeed) / 100 / this.focal();
			const from = this.aim ?? this.pose();
			this.aim = { me: from.me, yaw: from.yaw + dx * k, pitch: clampPitch(from.pitch - dy * k) };
			this.ease = 45;
			this.speed.push({ t: performance.now(), yaw: dx * k, pitch: dy * k });
			this.loop();
			return;
		}
		// Two fingers: spreading them walks forward, pinching walks back.
		const [a, b] = [...this.pointers.values()] as [typeof p, typeof p];
		const before = Math.hypot(a.x - b.x, a.y - b.y);
		p.x = e.clientX;
		p.y = e.clientY;
		const after = Math.hypot(a.x - b.x, a.y - b.y);
		this.walk((after - before) * 2.5 * (this.options().walkSpeed / 100), true);
	}

	/** Let go while turning: it turns on a little and slows down. */
	private glide(): void {
		const now = performance.now();
		const late = this.speed.filter((s) => now - s.t < 80);
		this.speed = [];
		if (!this.aim || late.length < 2) return;
		const ms = Math.max(16, now - late[0]!.t);
		const sum = (k: "yaw" | "pitch") => late.reduce((a, s) => a + s[k], 0) / ms;
		this.aim = { ...this.aim, yaw: this.aim.yaw + sum("yaw") * 170, pitch: clampPitch(this.aim.pitch - sum("pitch") * 60) };
		this.ease = 130;
		this.loop();
	}

	private tap(x: number, y: number): void {
		const hit = this.el.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-room-card, .opc-room-leaf, .opc-room-plate");
		const id = hit?.dataset.id;
		if (!id) return this.stepTo(x, y);
		if (id === BACK_ID) return this.goBack();
		// On one wall a card with children is read like any other: its door is the one under the grid.
		if (this.scene.door(id) && !(this.oneWall && hit.hasClass("opc-room-card"))) return this.goThrough(id);
		const now = performance.now();
		const again = this.lastTap.id === id && now - this.lastTap.t < 400;
		this.lastTap = { id, t: now };
		if (again) return this.showOnBoard(id);
		this.walkTo(id, true);
	}

	private readonly onWheel = (e: WheelEvent): void => {
		e.preventDefault();
		this.walk(-e.deltaY * 1.2 * (this.options().walkSpeed / 100), true);
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		if (this.present?.bar.key(e)) return;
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
				if (!this.passing) this.walkPath([{ me: this.middle(this.room), yaw: this.yaw, pitch: 0 }]);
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

const shape = (pts: readonly Pt[]): string => `polygon(${pts.map((p) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(",")})`;
