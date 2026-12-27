/**
 * One room, drawn: the walls, floor, ceiling and the boards that stand off the walls go on the
 * view's canvas; the cards, signs and door leaves are elements mapped onto the screen (matrix3d).
 * The view shows one room, and through an open doorway a second one (see rooms-view.ts).
 */
import { Component, setIcon } from "obsidian";
import type { I18nKey } from "../../i18n";
import type { CanvasNodeLike } from "../../internals/types";
import type { CardFaces } from "../presentation/card-face";
import type { Rgb } from "./boxes";
import { NEAR, axes, project, type Camera } from "./camera";
import { cssOf, type BlockPaint } from "./colors";
import type { FaceSize } from "./face-size";
import type { Vec3 } from "./layout";
import { HALL, WALLS, fromWall, layoutOneWall, layoutRoom, quadMatrix, wallCorners, wallPoint, type Room, type Slot } from "./rooms";

const GAP = 40;
const MARGIN = 110;
/** How far a board, and the cards on it, stand off the wall. */
const BOARD_OFF = 16;
const CARD_OFF = 30;
const MINI_MAX = 6;
/** Cards filled per frame, and the longest a door waits for its room. */
const FILL = 8;
const READY_MS = 900;
export const BACK_ID = "\u0000back";

export type Pt = { x: number; y: number };

export interface SceneHost {
	readonly faces: CardFaces;
	readonly paint: BlockPaint;
	cardWidth(): number;
	/** How wide a card is on the board, and here as a share of the card width. */
	sizeOf(id: string): FaceSize;
	kidsOf(id: string): string[];
	above(id: string): string | null;
	titleOf(id: string): string;
	/** Its first line, whole. */
	nameOf(id: string): string;
	/** A room's cards, wall by wall. */
	wallsFor(id: string): string[][];
	/** All cards on the front wall, the doors in a row under them. */
	oneWall(): boolean;
	node(id: string): CanvasNodeLike | undefined;
	t(key: I18nKey, vars?: Record<string, string>): string;
	/** The room's sizes changed: draw again. */
	changed(scene: RoomScene): void;
}

/** The eye and the screen it draws on. */
export interface Look {
	cam: Camera;
	ax: ReturnType<typeof axes>;
	e: Vec3;
	w: number;
	h: number;
	focal: number;
}

interface Face {
	el: HTMLElement;
	/** Its height on the wall. */
	h: number;
	/** How much smaller it hangs than it is laid out (as on the board). */
	k: number;
	last: string;
	shown: boolean;
	edge: string;
}

const blend = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A polygon of the room on the screen, cut where it goes behind the eye. */
export function outline(pts: readonly Vec3[], k: Look): Pt[] {
	const { ax, e } = k;
	const local = pts.map((p) => {
		const d = { x: p.x - e.x, y: p.y - e.y, z: p.z - e.z };
		return { x: d.x * ax.r.x + d.y * ax.r.y + d.z * ax.r.z, y: d.x * ax.d.x + d.y * ax.d.y + d.z * ax.d.z, z: d.x * ax.f.x + d.y * ax.f.y + d.z * ax.f.z };
	});
	return clipNear(local, NEAR).map((p) => ({ x: k.w / 2 + (p.x * k.focal) / p.z, y: k.h / 2 + (p.y * k.focal) / p.z }));
}

/** Corners of a rectangle on a wall, `off` in front of it. */
export function rect(s: Slot | { wall: number; u: number; v: number; w: number; h: number }, room: Room, off: number): Vec3[] {
	const at = (u: number, v: number) => wallPoint(s.wall, u, v, room.S, room.H, off);
	return [at(s.u, s.v), at(s.u + s.w, s.v), at(s.u + s.w, s.v + s.h), at(s.u, s.v + s.h)];
}

export function trace(g: CanvasRenderingContext2D, pts: readonly Pt[]): boolean {
	if (pts.length < 3) return false;
	g.beginPath();
	pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
	g.closePath();
	return true;
}

/** What measures a card again. */
const measures = new WeakMap<HTMLElement, () => void>();

export class RoomScene {
	readonly el: HTMLElement;
	readonly cards = new Map<string, Face>();
	/** The door leaves, by the card they lead to. */
	readonly leaves = new Map<string, Face>();
	/** The name plates over the doors (all cards on one wall). */
	private plates = new Map<string, Face>();
	room: Room;
	/** Every card filled and measured: its door may open. */
	ready = false;
	/** While someone walks through the doorway the sizes stay as they are. */
	still = false;
	private stale = false;
	private owner = new Component();
	private gone = false;
	private queue: (() => void)[] = [];
	private waiting = 0;
	private frame = 0;
	private timer = 0;
	private readonly limit: number;
	private readonly one: boolean;
	private readonly grown = new ResizeObserver((all) => {
		for (const e of all) if (e.contentRect.width) measures.get((e.target as HTMLElement).closest<HTMLElement>(".opc-room-card")!)?.();
	});
	private colors: { wall: string[]; floor: string; ceiling: string; line: string; tile: string; board: string; side: string; frame: string };

	constructor(
		private readonly host: SceneHost,
		parent: HTMLElement,
		readonly id: string,
	) {
		this.owner.load();
		this.el = parent.createDiv({ cls: "opc-room-cards" });
		this.one = host.oneWall();
		const { paint } = host;
		const base = paint.read("var(--background-primary)", [1, 1, 1]);
		const second = paint.read("var(--background-secondary)", [0.95, 0.95, 0.95]);
		const faint = paint.read("var(--text-faint)", [0.6, 0.6, 0.6]);
		const accent = paint.read("var(--interactive-accent)", [0.5, 0.4, 0.9]);
		const own = id === HALL ? undefined : host.node(id);
		const look = own && paint.of(own);
		const color = look?.own ? look.edge : accent;
		const wall = blend(base, color, 0.09);
		// The side walls a little darker: the corners show.
		this.colors = {
			wall: [cssOf(wall), cssOf(blend(wall, faint, 0.1)), cssOf(wall), cssOf(blend(wall, faint, 0.1))],
			floor: cssOf(blend(second, color, 0.16)),
			ceiling: cssOf(blend(base, color, 0.04)),
			line: cssOf(blend(faint, color, 0.45)),
			tile: cssOf(blend(blend(second, color, 0.16), faint, 0.22)),
			board: cssOf(blend(base, second, 0.6)),
			side: cssOf(blend(blend(faint, color, 0.3), [0, 0, 0], 0.2)),
			frame: cssOf(blend(faint, color, 0.75)),
		};
		const walls = host.wallsFor(id);
		if (id !== HALL) this.make(id, "is-title");
		// The front wall first: the one you see coming in.
		for (const k of [0, 1, 3, 2]) for (const c of walls[k]!) this.make(c, "");
		const up = host.above(id);
		if (up !== null) {
			const el = this.el.createDiv({ cls: "opc-room-card opc-room-back", attr: { "data-id": BACK_ID } });
			el.createDiv({ cls: "opc-room-back-text", text: host.t("space.backTo", { name: up === HALL ? host.t("space.hall") : host.nameOf(up) }) });
			el.style.width = `${host.cardWidth()}px`;
			this.cards.set(BACK_ID, { el, h: Math.max(64, el.scrollHeight + 6), k: 1, last: "", shown: true, edge: this.colors.frame });
			this.leaf(BACK_ID, "", "log-out");
		}
		this.limit = window.setTimeout(() => (this.ready = true), READY_MS);
		this.room = this.layoutNow(walls);
		this.fillSome();
	}

	destroy(): void {
		this.gone = true;
		cancelAnimationFrame(this.frame);
		window.clearTimeout(this.timer);
		window.clearTimeout(this.limit);
		this.grown.disconnect();
		this.owner.unload();
		this.el.remove();
		for (const l of this.leaves.values()) l.el.remove();
	}

	door(id: string): Slot | undefined {
		return this.room.doors.find((d) => d.id === id);
	}

	slot(id: string): Slot | undefined {
		return id === BACK_ID ? this.room.back : id === this.id ? this.room.title : this.room.slots.find((s) => s.id === id);
	}

	// ---------- the elements ----------

	private leaf(id: string, count: string, icon: string): void {
		const el = this.el.createDiv({ cls: `opc-room-leaf${this.one ? " is-arched" : ""}`, attr: { "data-id": id, "aria-label": this.host.t(id === BACK_ID ? "space.back" : "space.door") } });
		const n = this.host.node(id);
		const look = n && this.host.paint.of(n);
		if (look?.own) el.style.setProperty("--opc-room-door", cssOf(look.edge));
		const sign = el.createDiv({ cls: "opc-room-leaf-sign" });
		setIcon(sign.createSpan(), icon);
		if (count) sign.createSpan({ text: count });
		el.createDiv({ cls: "opc-room-leaf-knob" });
		this.leaves.set(id, { el, h: 0, k: 1, last: "", shown: true, edge: "" });
	}

	private make(id: string, cls: string): void {
		const { host } = this;
		const n = host.node(id);
		if (!n) return;
		const kids = cls ? [] : host.kidsOf(id);
		const el = this.el.createDiv({ cls: `opc-columns-card opc-room-card ${cls}`, attr: { dir: "auto", "data-id": id } });
		// Laid out as wide as on the board, then hung smaller as a whole: the text breaks as it does there.
		const natural = host.sizeOf(id).natural;
		const k = (cls ? this.titleWidth() : this.wide(id)) / natural;
		el.style.width = `${natural}px`;
		el.style.fontSize = `${host.faces.canvasFontSize()}px`;
		const face: Face = { el, h: 80, k, last: "", shown: true, edge: cssOf(blend(host.paint.of(n).edge, [0, 0, 0], 0.25)) };
		this.cards.set(id, face);
		let mini: HTMLElement | null = null;
		if (kids.length) {
			// A box: what its room holds, small, as the grid shows a card's own grid.
			if (this.one) {
				// Its door is under the grid, with its name over it.
				const plate = this.el.createDiv({ cls: "opc-room-plate", text: host.nameOf(id), attr: { dir: "auto", "data-id": id } });
				this.plates.set(id, { el: plate, h: 0, k: 1, last: "", shown: true, edge: "" });
			} else {
				el.addClass("is-door");
				mini = createDiv({ cls: "opc-room-mini" });
				for (const k of kids.slice(0, MINI_MAX)) {
					const c = host.node(k);
					const cell = mini.createDiv({ cls: "opc-room-mini-cell", text: host.nameOf(k), attr: { dir: "auto" } });
					cell.toggleClass("is-long", (cell.textContent ?? "").length > 48);
					const look = c && host.paint.of(c);
					if (look?.own) cell.style.borderColor = cssOf(look.edge);
				}
				if (kids.length > MINI_MAX) mini.createDiv({ cls: "opc-room-mini-more", text: `+${kids.length - MINI_MAX}` });
			}
			this.leaf(id, String(kids.length), "door-open");
		}
		this.waiting++;
		this.queue.push(() => {
			const font = host.faces.canvasFontSize();
			const pending = host.faces.fill(el, n, { actual: false, font, canvasFont: font }, this.owner);
			host.faces.tintBackground(el);
			// Under the text, so a longer name moves it down.
			if (mini) el.append(mini);
			const measure = () => {
				if (this.gone) return;
				// A wall behind you is not drawn: its cards are shown for the time it takes to measure them.
				const { height: was, display } = el.style;
				el.style.height = el.style.display = "";
				const h = Math.max(24, (el.scrollHeight || 80) * face.k);
				el.style.height = was;
				el.style.display = display;
				if (Math.abs(h - face.h) < 1) return;
				face.h = h;
				this.soon();
			};
			const first = () => {
				if (this.gone) return;
				measure();
				this.waiting--;
				this.soon();
				// A picture or a font that comes later makes the text longer: hung again, never over what is under it.
				this.grown.observe(el.querySelector(".opc-columns-body") ?? el);
				measures.set(el, measure);
			};
			if (pending) void pending.then(() => requestAnimationFrame(first), () => requestAnimationFrame(first));
			else requestAnimationFrame(first);
		});
	}

	private fillSome(): void {
		this.frame = 0;
		for (const f of this.queue.splice(0, FILL)) f();
		if (this.queue.length) this.frame = requestAnimationFrame(() => this.fillSome());
		else if (!this.waiting) this.soon();
	}

	// ---------- where they hang ----------

	private wide(id: string): number {
		return Math.round(this.host.cardWidth() * this.host.sizeOf(id).wide);
	}

	private titleWidth(): number {
		return Math.round(this.host.cardWidth() * 1.8);
	}

	layoutNow(walls: string[][]): Room {
		const cardWidth = this.host.cardWidth();
		const title = this.cards.get(this.id);
		const back = this.cards.get(BACK_ID);
		const heightOf = (c: string) => this.cards.get(c)?.h ?? 80;
		const sizes = { cardWidth, gap: GAP, margin: MARGIN };
		const extras = {
			title: title && { id: this.id, w: this.titleWidth(), h: title.h },
			back: back && { id: BACK_ID, w: cardWidth, h: back.h },
			isDoor: (c: string) => this.leaves.has(c),
			wide: (c: string) => this.wide(c),
		};
		const room = this.one ? layoutOneWall(walls.flat(), heightOf, sizes, extras) : layoutRoom(walls, heightOf, sizes, extras);
		const size = (f: Face | undefined, s: Slot) => {
			if (!f) return;
			f.el.style.width = `${s.w / f.k}px`;
			f.el.style.height = `${s.h / f.k}px`;
			f.last = "";
		};
		for (const s of [...room.slots, room.title, room.back]) if (s) size(this.cards.get(s.id), s);
		for (const d of room.doors) size(this.leaves.get(d.id), d);
		for (const p of room.plates ?? []) size(this.plates.get(p.id), p);
		return room;
	}

	/** Heights known: hung again (a moment later, once). */
	private soon(): void {
		if (this.timer || this.gone) return;
		this.timer = window.setTimeout(() => {
			this.timer = 0;
			if (this.still) this.stale = true;
			else this.hang();
			if (!this.queue.length && !this.waiting) this.ready = true;
		}, 30);
	}

	private hang(): void {
		this.stale = false;
		this.room = this.layoutNow(this.room.walls);
		this.host.changed(this);
	}

	settle(): void {
		this.still = false;
		if (this.stale) this.hang();
	}

	// ---------- drawing ----------

	/** Walls you stand inside of (coming through a doorway, the wall it is in is behind or beside you). */
	private inside(k: number, e: Vec3): boolean {
		return fromWall(k, e, this.room.S) > 0;
	}

	paint(g: CanvasRenderingContext2D, k: Look): void {
		const { S, H } = this.room;
		const c = this.colors;
		const flat = (y: number): Vec3[] => [
			{ x: -S / 2, y, z: -S / 2 },
			{ x: S / 2, y, z: -S / 2 },
			{ x: S / 2, y, z: S / 2 },
			{ x: -S / 2, y, z: S / 2 },
		];
		const fill = (pts: readonly Vec3[], color: string, line?: string) => {
			if (!trace(g, outline(pts, k))) return;
			g.fillStyle = color;
			g.fill();
			if (!line) return;
			g.strokeStyle = line;
			g.stroke();
		};
		g.lineWidth = 1.5;
		g.lineJoin = "round";
		fill(flat(H / 2), c.floor, c.line);
		fill(flat(-H / 2), c.ceiling, c.line);
		// Tiles on the floor: how you move shows on them.
		const tiles = Math.round(S / 200);
		g.strokeStyle = c.tile;
		g.lineWidth = 1;
		g.beginPath();
		for (let i = 1; i < tiles; i++) {
			const at = -S / 2 + (i * S) / tiles;
			for (const pair of [
				[{ x: at, y: H / 2, z: -S / 2 }, { x: at, y: H / 2, z: S / 2 }],
				[{ x: -S / 2, y: H / 2, z: at }, { x: S / 2, y: H / 2, z: at }],
			]) {
				const [a, b] = outline(pair, k);
				if (!a || !b) continue;
				g.moveTo(a.x, a.y);
				g.lineTo(b.x, b.y);
			}
		}
		g.stroke();
		g.lineWidth = 1.5;
		for (let i = 0; i < WALLS; i++) if (this.inside(i, k.e)) fill(wallCorners(i, S, H), c.wall[i]!, c.line);
		/** A slab off the wall: its four sides, then its front. */
		const slab = (s: Slot | { wall: number; u: number; v: number; w: number; h: number }, from: number, to: number, side: string, front?: string, line?: string) => {
			const a = rect(s, this.room, from);
			const b = rect(s, this.room, to);
			for (let i = 0; i < 4; i++) fill([a[i]!, a[(i + 1) % 4]!, b[(i + 1) % 4]!, b[i]!], side);
			if (front) fill(b, front, line);
		};
		for (const b of this.room.boards) {
			if (!this.inside(b.wall, k.e)) continue;
			const own = b.id ? this.cards.get(b.id)?.edge : undefined;
			g.lineWidth = 3;
			slab(b, 0, BOARD_OFF, own ?? c.side, c.board, own ?? c.frame);
		}
		for (const s of [...this.room.slots, this.room.title, this.room.back]) if (s && this.inside(s.wall, k.e) && this.cards.get(s.id)?.shown) slab(s, BOARD_OFF, CARD_OFF, this.cards.get(s.id)!.edge);
	}

	/** The cards, signs and closed doors onto the screen. `skip`: the door that stands open. */
	place(k: Look, skip?: string): void {
		const put = (f: Face | undefined, s: Slot | undefined, off: number) => {
			if (!f || !s) return;
			map(f, s.w, s.h, this.inside(s.wall, k.e) ? rect(s, this.room, off) : null, k);
		};
		for (const s of this.room.slots) put(this.cards.get(s.id), s, CARD_OFF);
		put(this.cards.get(this.id), this.room.title, CARD_OFF);
		put(this.cards.get(BACK_ID), this.room.back, CARD_OFF);
		for (const p of this.room.plates ?? []) put(this.plates.get(p.id), p, BOARD_OFF + 3);
		for (const d of this.room.doors) if (d.id !== skip) put(this.leaves.get(d.id), d, BOARD_OFF + 3);
	}

	/** An open door's leaf, turned on its hinge into the next room. */
	swing(id: string, angle: number, k: Look): void {
		const f = this.leaves.get(id);
		const d = this.door(id);
		if (!f || !d) return;
		const { S, H } = this.room;
		const u = d.u + d.w * Math.cos(angle);
		const out = -d.w * Math.sin(angle);
		map(f, d.w, d.h, [wallPoint(d.wall, d.u, d.v, S, H), wallPoint(d.wall, u, d.v, S, H, out), wallPoint(d.wall, u, d.v + d.h, S, H, out), wallPoint(d.wall, d.u, d.v + d.h, S, H)], k);
	}
}

/** Puts an element on four points of space (null: not to be seen). */
function map(f: Face, w: number, h: number, corners: Vec3[] | null, k: Look): void {
	const pr = corners?.map((p) => project(p, k.cam, k.w / 2, k.h / 2, k.focal, k.ax, k.e));
	const off = !pr || pr.some((p) => !p) || pr.every((p) => p!.x < 0) || pr.every((p) => p!.x > k.w) || pr.every((p) => p!.y < 0) || pr.every((p) => p!.y > k.h);
	if (off === f.shown) {
		f.shown = !off;
		f.el.style.display = off ? "none" : "";
	}
	if (off) return;
	const tf = quadMatrix(w / f.k, h / f.k, pr as Pt[]);
	if (tf === f.last) return;
	f.last = tf;
	f.el.style.transform = tf;
	f.el.style.zIndex = String(100000 - Math.round(pr!.reduce((m, p) => m + p!.depth, 0) / 4));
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
