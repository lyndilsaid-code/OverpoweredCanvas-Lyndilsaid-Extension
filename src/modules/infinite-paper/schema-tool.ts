/**
 * Schema mode on the infinite paper (15 Dec): the box pen, the sign pen and the connector pen,
 * the symbols they leave (saved in the canvas, root `schema`), drawn over the paper, and the
 * outline they give its cards.
 *
 * The view hosts it: it sends the presses made while a schema pen is on and calls `draw` after
 * the paper is drawn. Symbols are kept in the frame the camera was in when they were drawn and
 * on the page shown then; they are drawn and read in the camera's frame.
 */
import { Menu } from "obsidian";
import { convert } from "../../geometry/frames";
import type { SchemaShape } from "../../data/schema-shapes";
import { boundsOf, center, inside, rectPoly, toOutline, toPolyline, type Rect } from "../schema/geometry";
import { interpret } from "../schema/interpret";
import type { ConseqPreset, Pt, SchemaBar, SchemaBox, SchemaCard, SchemaConseq, SchemaDots, SchemaHead, SchemaItem, SchemaLink } from "../schema/model";
import { ellipsePts, headOf, recognizeBoxStroke, recognizeSign, simplify, snapBarEnds } from "../schema/recognize";
import { pruneEmpty, withInside, adaptBars, applyAuto, applyDrop, fitBoxes, tabMoves, titleFrame, boxAt, dropOptions, sectionAt, groupCards, levelAt, lookOf, presetFor, AUTO_LOOK, applyPreset, boxRect, handlesOf, mapShape, moveSegment, moveVertex, outlinesOf, placeSymbol, shapeAt, shapePoints, translateShape, type AutoState, type DropOption, type DropResult, type SchemaPreset, type SymbolKind } from "../schema/auto";

export type SchemaPen = "box" | "sign" | "link" | "erase";
export type SchemaAuto = "box" | "head" | "dots" | "conseqDown" | "conseqRight" | "barDown" | "barRight" | "level" | "link";

export interface SchemaToolHost {
	readonly el: HTMLElement;
	/** The camera: its frame, the point at the middle of the view and its zoom (px per unit). */
	cam(): { f?: string; cx: number; cy: number; z: number };
	toLocal(clientX: number, clientY: number): Pt;
	/** The cards shown (camera's frame): id, place, text. */
	cards(): { id: string; x: number; y: number; w: number; h: number; text: string }[];
	/** The sheets of the page shown (camera's frame); none on the infinite canvas. */
	sheets(): Rect[];
	page(): string;
	shapes(): readonly SchemaShape[];
	/** Saves the symbols (one undo step). */
	save(shapes: SchemaShape[]): void;
	redraw(): void;
	notice(key: string): void;
	/** The connector pen went past the sheet's edge: the link sign on the edge and the new page question, as for connectors. */
	portal?(fromCard: string, clientX: number, clientY: number): boolean;
	/** What "ne consegue" writes (settings). */
	preset(): ConseqPreset;
	theme(): { text: string; accent: string; page: string; font: string };
	t(key: string): string;
	/** Automatic mode: moves cards (camera's frame) and saves the symbols, in one undo step. */
	commit?(moves: ReadonlyMap<string, Pt>, shapes: SchemaShape[]): void;
	/** Automatic mode: the presets of bars and brackets (settings). */
	presets?(): readonly SchemaPreset[];
	/** Automatic mode: dots drawn by themselves between cards side by side (settings). */
	autoDots?(): boolean;
	/** The selected symbol changed (the view shows its menu button). */
	selected?(id: string | null): void;
	/** Opens the selected symbol's menu (a tap on it). */
	menu?(clientX: number, clientY: number): void;
	/** Connectors between cards (a connector reads as an arrow: the card it points to is a child). */
	links?(): { from: string; to: string }[];
}

type Local = SchemaShape & { src: SchemaShape };
type LocalBox = SchemaBox & { src: SchemaShape };

const newId = () => Math.random().toString(36).slice(2, 10);

export class SchemaTool {
	pen: SchemaPen | null = null;
	/** A stroke being drawn (camera's frame). */
	private live: Pt[] | null = null;
	/** Sign pen: strokes drawn together, read as one sign a moment after the last. */
	private pending: Pt[][] = [];
	private pendingTimer = 0;
	/** A pen (Apple Pencil) was used: from then on fingers move the view and only the pen draws. */
	private penSeen = false;
	/** Where the last stroke ended on screen. */
	private lastClient: Pt | null = null;
	private cacheKey = "";
	private cacheAll: readonly SchemaShape[] | null = null;
	/** Symbols carried along with cards being scaled (shown at once, saved on the drop). */
	carrying: { ids: Set<string>; map: (p: Pt) => Pt } | null = null;
	private cache: Local[] = [];

	constructor(private readonly host: SchemaToolHost) {}

	setPen(pen: SchemaPen | null): void {
		if (this.pen === pen) return;
		this.flushSign();
		this.pen = pen;
		this.live = null;
		this.host.redraw();
	}

	destroy(): void {
		window.clearTimeout(this.pendingTimer);
	}

	// ---------------------------------------------------------------- symbols in the camera's frame

	/** The symbols of the page shown, in the camera's frame. */
	local(): Local[] {
		const cam = this.host.cam();
		const all = this.host.shapes();
		const page = this.host.page();
		// The saved list is replaced on every change: its identity is the key (no JSON on every frame, 16 Dec).
		const key = `${cam.f ?? ""}|${page}|${all.length}`;
		if (key === this.cacheKey && all === this.cacheAll) return this.cache;
		this.cacheAll = all;
		const to = cam.f ?? "";
		const mv = (f: string, p: Pt): Pt => (f === to ? p : convert(f, p.x, p.y, to));
		this.cache = all
			.filter((s) => (s.page ?? "") === page)
			.map((s) => {
				const f = s.f ?? "";
				const pts = (l: readonly Pt[]) => l.map((p) => mv(f, p));
				switch (s.kind) {
					case "box":
					case "dots":
						return { ...s, pts: pts(s.pts), src: s };
					case "bar":
						return { ...s, pts: pts(s.pts), ...(s.arrows ? { arrows: pts(s.arrows) } : {}), ...(s.tags ? { tags: s.tags.map((t) => ({ level: t.level, at: mv(f, t.at) })) } : {}), src: s };
					case "conseq":
						return { ...s, pts: pts(s.pts), toward: mv(f, s.toward), src: s };
					case "head":
						return { ...s, at: mv(f, s.at), src: s };
					case "link":
						return { ...s, pts: pts(s.pts), src: s };
				}
			});
		this.cacheKey = key;
		return this.cache;
	}

	/** A symbol made now: in the camera's frame, on the page shown. */
	private place<T extends SchemaShape>(s: T): T {
		const f = this.host.cam().f ?? "";
		const page = this.host.page();
		return { ...s, ...(f ? { f } : {}), ...(page ? { page } : {}) };
	}

	/** Points in the camera's frame written back in a symbol's own frame. */
	private back(s: SchemaShape, p: Pt): Pt {
		const from = this.host.cam().f ?? "";
		const f = s.f ?? "";
		return f === from ? p : convert(from, p.x, p.y, f);
	}

	private save(next: SchemaShape[]): void {
		this.cacheKey = "";
		this.host.save(next);
		this.host.redraw();
	}

	// ---------------------------------------------------------------- the outline

	/** The outline the cards and symbols of the page shown give. */
	outline(): SchemaItem[] {
		const shapes = this.local().map(({ src: _src, ...s }) => s as SchemaShape);
		const cards: SchemaCard[] = this.host.cards().map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: c.h, text: c.text }));
		const pages = this.host.sheets();
		// Connectors between cards (mind map mode's children) read as arrows from one card to the other.
		for (const l of this.host.links?.() ?? []) {
			const a = cards.find((c) => c.id === l.from);
			const b = cards.find((c) => c.id === l.to);
			if (!a || !b || a === b) continue;
			const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
			const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
			const clip = (r: SchemaCard, from: Pt, to: Pt): Pt => {
				const dx = to.x - from.x;
				const dy = to.y - from.y;
				const k = Math.min(Math.abs(dx) > 1e-9 ? r.w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? r.h / 2 / Math.abs(dy) : Infinity, 1);
				return { x: from.x + dx * k, y: from.y + dy * k };
			};
			const tail = clip(a, ca, cb);
			const tip = clip(b, cb, ca);
			if (Math.hypot(tip.x - tail.x, tip.y - tail.y) < 1) continue;
			shapes.push({ id: `link-${l.from}-${l.to}`, kind: "conseq", form: "arrow", pts: [tail, tip], toward: { x: tip.x + (cb.x - ca.x) * 0.01, y: tip.y + (cb.y - ca.y) * 0.01 } } as SchemaShape);
		}
		return interpret({ cards, shapes, ...(pages.length ? { pages } : {}), defaultPreset: this.host.preset(), section: this.host.t("schema.sectionText") });
	}

	// ---------------------------------------------------------------- input

	/** A press while a schema pen is on. False when it is not for the pen (a finger once a pen was used: it moves the view). */
	press(e: PointerEvent): boolean {
		if (!this.pen) return false;
		if (e.pointerType === "pen") this.penSeen = true;
		if (e.pointerType === "touch" && this.penSeen) return false;
		if (e.button > 0) return false;
		e.preventDefault();
		e.stopImmediatePropagation();
		const id = e.pointerId;
		const win = this.host.el.win;
		const z = this.host.cam().z;
		const start = this.host.toLocal(e.clientX, e.clientY);
		if (this.pen === "erase") {
			this.eraseAt(start, 14 / z);
			return true;
		}
		// A sign drawn away from the strokes waiting is another sign: read those first.
		if (this.pen === "sign" && this.pending.length) {
			const b = boundsOf(this.pending.flat());
			const pad = 50 / z;
			if (start.x < b.x - pad || start.y < b.y - pad || start.x > b.x + b.w + pad || start.y > b.y + b.h + pad) this.flushSign();
		}
		window.clearTimeout(this.pendingTimer);
		this.live = [start];
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== id || !this.live) return;
			const list = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [];
			for (const c of list.length ? list : [ev]) this.live.push(this.host.toLocal(c.clientX, c.clientY));
			this.host.redraw();
		};
		const end = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", end, true);
			win.removeEventListener("pointercancel", end, true);
			const pts = this.live ?? [];
			this.live = null;
			this.lastClient = { x: ev.clientX, y: ev.clientY };
			if (ev.type === "pointerup") this.finish(pts);
			this.host.redraw();
		};
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", end, true);
		win.addEventListener("pointercancel", end, true);
		this.host.redraw();
		return true;
	}

	private finish(pts: Pt[]): void {
		const px = 1 / this.host.cam().z;
		if (this.pen === "box") this.finishBox(pts, px);
		else if (this.pen === "link") this.finishLink(pts, px);
		else if (this.pen === "sign") {
			// A tap on a consequence sign or on a connector between boxes: what it writes, or its level.
			const b = boundsOf(pts);
			if (Math.max(b.w, b.h) < 6 * px && !this.pending.length && this.lastClient && this.signMenu(pts[0]!, 12 * px, this.lastClient)) return;
			this.pending.push(pts);
			this.pendingTimer = window.setTimeout(() => this.flushSign(), 650);
		}
	}

	/** The outlines a bar's ends may reach: boxes, sheets, other bars. */
	private outlines(): Pt[][] {
		const out: Pt[][] = [];
		for (const s of this.local()) {
			if (s.kind === "box") out.push([...s.pts, s.pts[0]!]);
			if (s.kind === "bar") out.push(s.pts);
		}
		for (const sh of this.host.sheets()) {
			const p = rectPoly(sh);
			out.push([...p, p[0]!]);
		}
		return out;
	}

	private finishBox(pts: Pt[], px: number): void {
		const r = recognizeBoxStroke(pts, px);
		if (!r) return;
		const all = [...this.host.shapes()];
		if (r.kind === "box") {
			const box = this.place<SchemaBox>({ id: newId(), kind: "box", form: r.form, pts: r.pts });
			all.push(box);
			// Connectors waiting for a box at their end: this is theirs.
			for (let i = 0; i < all.length; i++) {
				const s = all[i]!;
				if (s.kind !== "link" || s.to.length) continue;
				const l = this.local().find((x) => x.src === s);
				const endPt = l && l.kind === "link" ? l.pts[l.pts.length - 1]! : null;
				if (endPt && inside(r.pts, endPt)) all[i] = { ...s, to: [box.id] };
			}
		} else {
			const bar = snapBarEnds(r.pts, this.outlines(), 36 * px);
			// From one box's outline to another's, outside both: a connector between them (same level).
			const onBox = (q: Pt) => {
				let best: LocalBox | null = null;
				let bd = 12 * px;
				for (const sh of this.local()) {
					if (sh.kind !== "box") continue;
					const d = toOutline(sh.pts, q).d;
					if (d <= bd) {
						bd = d;
						best = sh as LocalBox;
					}
				}
				return best;
			};
			const ba = onBox(bar[0]!);
			const bb = onBox(bar[bar.length - 1]!);
			const mid = bar.length > 2 ? bar[Math.floor(bar.length / 2)]! : { x: (bar[0]!.x + bar[1]!.x) / 2, y: (bar[0]!.y + bar[1]!.y) / 2 };
			if (ba && bb && ba !== bb && !inside(ba.pts, mid) && !inside(bb.pts, mid)) all.push(this.place<SchemaLink>({ id: newId(), kind: "link", from: ba.id, to: [bb.id], same: true, pts: bar }));
			else all.push(this.place<SchemaBar>({ id: newId(), kind: "bar", pts: bar }));
		}
		this.save(all);
	}

	/** The strokes waiting, read as one sign. */
	private flushSign(): void {
		window.clearTimeout(this.pendingTimer);
		const strokes = this.pending;
		this.pending = [];
		if (!strokes.length) return;
		const z = this.host.cam().z;
		const sign = recognizeSign(strokes, 1 / z);
		const all = [...this.host.shapes()];
		const near = (p: Pt, max: number) => {
			let best: { s: Local; d: number } | null = null;
			for (const s of this.local()) {
				if (s.kind !== "bar") continue;
				const d = toPolyline(s.pts, p);
				if (d <= max && (!best || d < best.d)) best = { s, d };
			}
			return best?.s ?? null;
		};
		const swap = (src: SchemaShape, next: SchemaShape) => {
			const i = all.indexOf(src);
			if (i >= 0) all[i] = next;
		};
		if (!sign) {
			this.host.notice("schema.sign.unknown");
			this.host.redraw();
			return;
		}
		switch (sign.kind) {
			case "dots":
				all.push(this.place({ id: newId(), kind: "dots", pts: sign.pts }));
				break;
			case "bracket":
				all.push(this.place({ id: newId(), kind: "dots", bracket: true, pts: sign.pts }));
				break;
			case "head": {
				const card = this.nearestCard(sign.at, 80 / z);
				all.push(this.place({ id: newId(), kind: "head", at: sign.at, ...(card ? { card } : {}) }));
				break;
			}
			case "plus": {
				const bar = near(sign.at, 90 / z);
				// A bracket bar nearer than any bar: its cards become a heading of that level.
				let bracket: { s: Local; d: number } | null = null;
				for (const s of this.local()) {
					if (s.kind !== "dots" || !s.bracket || s.pts.length < 2) continue;
					const d = toPolyline(s.pts, sign.at);
					if (d <= 90 / z && (!bracket || d < bracket.d)) bracket = { s, d };
				}
				if (bracket && (!bar || bar.kind !== "bar" || bracket.d < toPolyline(bar.pts, sign.at))) {
					const src = bracket.s.src as SchemaDots;
					swap(src, { ...src, level: sign.level });
					break;
				}
				if (!bar || bar.kind !== "bar") {
					this.host.notice("schema.sign.plusNoBar");
					break;
				}
				const src = bar.src as SchemaBar;
				swap(src, { ...src, tags: [...(src.tags ?? []), { level: sign.level, at: this.back(src, sign.at) }] });
				break;
			}
			case "chevron": {
				const link = this.boxLinkNear(sign.tip, 40 / z);
				if (link) {
					swap(link.src, this.pointed(link, sign.toward));
					break;
				}
				const bar = near(sign.tip, 40 / z);
				if (!bar || bar.kind !== "bar") {
					this.host.notice("schema.sign.unknown");
					break;
				}
				const src = bar.src as SchemaBar;
				swap(src, { ...src, arrows: [...(src.arrows ?? []), this.back(src, sign.toward)] });
				break;
			}
			case "arrow": {
				// Drawn along a connector between boxes: that connector gets its arrow.
				const link = this.boxLinkNear(sign.pts[sign.pts.length - 1]!, 30 / z);
				if (link && toPolyline(link.pts, sign.pts[0]!) <= 30 / z) {
					swap(link.src, this.pointed(link, sign.toward));
					break;
				}
				// Drawn along a bar: an arrow on that bar (it orders its sections); elsewhere a consequence.
				const bar = near(sign.pts[0]!, 20 / z);
				if (bar && bar.kind === "bar" && toPolyline(bar.pts, sign.pts[sign.pts.length - 1]!) <= 20 / z) {
					const src = bar.src as SchemaBar;
					swap(src, { ...src, arrows: [...(src.arrows ?? []), this.back(src, sign.toward)] });
				} else all.push(this.place({ id: newId(), kind: "conseq", form: "arrow", pts: sign.pts, toward: sign.toward }));
				break;
			}
			case "brace":
				all.push(this.place({ id: newId(), kind: "conseq", form: "brace", pts: sign.pts, toward: sign.toward }));
				break;
			case "crossbar":
				all.push(this.place({ id: newId(), kind: "conseq", form: "bar", pts: sign.pts, toward: sign.toward }));
				break;
		}
		this.save(all);
	}

	/** The menu of the consequence sign or box connector at a point; false when there is none. */
	private signMenu(p: Pt, tol: number, at: Pt): boolean {
		let sign: (Local & SchemaConseq) | null = null;
		let bd = tol;
		for (const sh of this.local()) {
			if (sh.kind !== "conseq") continue;
			const d = toPolyline(sh.pts, p);
			if (d <= bd) {
				bd = d;
				sign = sh as Local & SchemaConseq;
			}
		}
		const link = sign ? null : this.boxLinkNear(p, tol);
		if (!sign && !link) return false;
		const t = (k: string) => this.host.t(k);
		const menu = new Menu();
		const all = [...this.host.shapes()];
		const put = (src: SchemaShape, next: SchemaShape) => {
			const i = all.indexOf(src);
			if (i < 0) return;
			all[i] = next;
			this.save(all);
		};
		if (sign) {
			const src = sign.src as SchemaConseq;
			const now = src.preset?.kind;
			const set = (preset: ConseqPreset | undefined) => {
				const { preset: _p, ...rest } = src;
				put(src, preset ? { ...rest, preset } : rest);
			};
			menu.addItem((i) => i.setTitle(t("schema.menu.default")).setChecked(!now).onClick(() => set(undefined)));
			const phrase = this.host.preset();
			menu.addItem((i) => i.setTitle(`${t("schema.conseq.text")}: ${phrase.kind === "text" ? phrase.text : t("schema.conseq.default")}`).setChecked(now === "text").onClick(() => set({ kind: "text", text: phrase.kind === "text" ? phrase.text : t("schema.conseq.default") })));
			for (const k of ["dot", "square", "none"] as const) menu.addItem((i) => i.setTitle(t(`schema.conseq.${k}`)).setChecked(now === k).onClick(() => set({ kind: k })));
		} else if (link) {
			const src = link.src as SchemaLink;
			menu.addItem((i) =>
				i.setTitle(t("schema.link.same")).setChecked(!!src.same).onClick(() => put(src, { ...src, same: true })),
			);
			menu.addItem((i) =>
				i.setTitle(t("schema.link.down")).setChecked(!src.same).onClick(() => {
					const { same: _s, ...rest } = src;
					put(src, rest);
				}),
			);
		}
		menu.showAtPosition({ x: at.x, y: at.y });
		return true;
	}

	/** The connector between two boxes nearest a point. */
	private boxLinkNear(p: Pt, max: number): (Local & SchemaLink) | null {
		const boxIds = new Set(this.local().filter((x) => x.kind === "box").map((x) => x.id));
		let best: { s: Local & SchemaLink; d: number } | null = null;
		for (const sh of this.local()) {
			if (sh.kind !== "link" || !boxIds.has(sh.from)) continue;
			const d = toPolyline(sh.pts, p);
			if (d <= max && (!best || d < best.d)) best = { s: sh as Local & SchemaLink, d };
		}
		return best?.s ?? null;
	}

	/** A connector between boxes given its arrow: it points to the box nearest `toward`, one level down. */
	private pointed(link: Local & SchemaLink, toward: Pt): SchemaLink {
		const src = link.src as SchemaLink;
		const ends = [src.from, ...src.to];
		const boxes = this.local().filter((x): x is LocalBox => x.kind === "box" && ends.includes(x.id));
		const dist = (b: LocalBox) => toOutline(b.pts, toward).d * (inside(b.pts, toward) ? 0 : 1);
		const target = boxes.sort((a, b) => dist(a) - dist(b))[0];
		const from = boxes.find((b) => b !== target);
		if (!target || !from) return { ...src, same: false };
		const { same: _same, ...rest } = src;
		return { ...rest, from: from.id, to: [target.id], pts: target.id === src.to[0] ? src.pts : [...src.pts].reverse() };
	}

	private nearestCard(p: Pt, max: number): string | null {
		let best: { id: string; d: number } | null = null;
		for (const c of this.host.cards()) {
			const d = toOutline(rectPoly(c), p).d * (inside(rectPoly(c), p) ? 0 : 1);
			if (d <= max && (!best || d < best.d)) best = { id: c.id, d };
		}
		return best?.id ?? null;
	}

	/** The innermost box a point is in. */
	private boxAt(p: Pt, not?: string): LocalBox | null {
		let best: LocalBox | null = null;
		let bestA = Infinity;
		for (const s of this.local()) {
			if (s.kind !== "box" || s.id === not || !inside(s.pts, p)) continue;
			const b = boundsOf(s.pts);
			if (b.w * b.h < bestA) {
				bestA = b.w * b.h;
				best = s;
			}
		}
		return best;
	}

	private finishLink(pts: Pt[], px: number): void {
		if (pts.length < 2) return;
		const a = pts[0]!;
		const z = pts[pts.length - 1]!;
		const card = this.host.cards().find((c) => a.x >= c.x && a.y >= c.y && a.x <= c.x + c.w && a.y <= c.y + c.h);
		const fromBox = card ? null : this.boxAt(a);
		if (!card && !fromBox) {
			this.host.notice("schema.link.noStart");
			return;
		}
		// Past the sheet's edge: a portal to a new page, as for connectors.
		const sheets = this.host.sheets();
		if (card && sheets.length && !sheets.some((s) => z.x >= s.x && z.y >= s.y && z.x <= s.x + s.w && z.y <= s.y + s.h) && this.lastClient && this.host.portal?.(card.id, this.lastClient.x, this.lastClient.y)) return;
		const startBox = card ? this.boxAt(center(card)) : fromBox;
		const target = this.boxAt(z, startBox?.id);
		// Ending with an arrow head: one level down; between boxes without one: the same level.
		const shaft = headOf(pts, px);
		const line = simplify(shaft ?? pts, 3 * px);
		const same = !card && !shaft;
		const link: SchemaLink = this.place({ id: newId(), kind: "link", from: card?.id ?? fromBox!.id, to: target && target !== startBox ? [target.id] : [], pts: line, ...(same ? { same: true } : {}) });
		this.save([...this.host.shapes(), link]);
	}

	/** The eraser: the symbol (or the arrow or tag on a bar) nearest the tap goes. */
	private eraseAt(p: Pt, tol: number): void {
		let best: { s: Local; d: number; part?: { arrows?: number; tags?: number } } | null = null;
		const consider = (s: Local, d: number, part?: { arrows?: number; tags?: number }) => {
			if (d <= tol && (!best || d < best.d)) best = { s, d, ...(part ? { part } : {}) };
		};
		const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
		for (const s of this.local()) {
			if (s.kind === "box") consider(s, toOutline(s.pts, p).d);
			else if (s.kind === "bar") {
				consider(s, toPolyline(s.pts, p));
				s.tags?.forEach((t, i) => consider(s, dist(t.at, p) * 0.5, { tags: i }));
				s.arrows?.forEach((a, i) => consider(s, dist(this.arrowSpot(s.pts, a), p) * 0.5, { arrows: i }));
			} else if (s.kind === "conseq" || s.kind === "link") consider(s, toPolyline(s.pts, p));
			else if (s.kind === "dots") consider(s, Math.min(...s.pts.map((q) => dist(q, p))));
			else if (s.kind === "head") consider(s, dist(s.at, p));
		}
		const hit = best as { s: Local; d: number; part?: { arrows?: number; tags?: number } } | null;
		if (!hit) return;
		const all = [...this.host.shapes()];
		const i = all.indexOf(hit.s.src);
		if (i < 0) return;
		const src = all[i]!;
		if (hit.part && src.kind === "bar") {
			if (hit.part.tags !== undefined) all[i] = { ...src, tags: src.tags?.filter((_, k) => k !== hit.part!.tags) };
			else all[i] = { ...src, arrows: src.arrows?.filter((_, k) => k !== hit.part!.arrows) };
		} else {
			all.splice(i, 1);
			// Connectors to a box gone wait for a new one.
			if (src.kind === "box") for (let k = 0; k < all.length; k++) {
				const l = all[k]!;
				if (l.kind === "link" && (l.to.includes(src.id) || l.from === src.id)) all[k] = { ...l, to: l.to.filter((t) => t !== src.id) };
			}
		}
		this.save(all.filter((s) => !(s.kind === "link" && hit.s.kind === "box" && s.from === hit.s.id)));
	}

	/** Where a bar's arrow is drawn: on the bar, at the point nearest where it points. */
	private arrowSpot(bar: readonly Pt[], toward: Pt): Pt {
		let best = bar[0]!;
		let bd = Infinity;
		for (let i = 1; i < bar.length; i++) {
			const a = bar[i - 1]!;
			const b = bar[i]!;
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const t = Math.max(0, Math.min(1, ((toward.x - a.x) * dx + (toward.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
			const q = { x: a.x + t * dx, y: a.y + t * dy };
			const d = Math.hypot(q.x - toward.x, q.y - toward.y);
			if (d < bd) {
				bd = d;
				best = q;
			}
		}
		return best;
	}

	// ---------------------------------------------------------------- automatic placing (buttons)

	/**
	 * The same symbols without drawing them: placed for the selected cards where they belong
	 * (no card moves). Box around them, H, dots between them, a consequence or a bar below or
	 * beside them, a section level on the bar above, a connector to a new box.
	 */
	auto(kind: SchemaAuto, ids: readonly string[]): void {
		const cards = this.host.cards().filter((c) => ids.includes(c.id));
		if (!cards.length) return;
		const z = this.host.cam().z;
		const b = boundsOf(cards.flatMap((c) => rectPoly(c)));
		const unit = Math.min(...cards.map((c) => c.h));
		const pad = Math.max(unit * 0.3, 10 / z);
		const others = this.host.cards().filter((c) => !ids.includes(c.id));
		const all = [...this.host.shapes()];
		const container = this.boxAt(center(b));
		const add = (shape: SchemaShape) => {
			all.push(this.place(shape));
			this.save(all);
		};
		const spanOf = (pts: Pt[]) => {
			const snapped = snapBarEnds(pts, this.outlines(), Infinity);
			return snapped;
		};
		switch (kind) {
			case "box":
				return add({ id: newId(), kind: "box", form: "rect", pts: rectPoly({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad }) });
			case "head":
				for (const c of cards) all.push(this.place({ id: newId(), kind: "head", at: { x: c.x - Math.max(12 / z, unit * 0.25), y: c.y + c.h / 2 }, card: c.id }));
				return this.save(all);
			case "dots": {
				if (cards.length < 2) return this.host.notice("schema.auto.needTwo");
				const sorted = [...cards].sort((p, q) => p.y + p.h / 2 - (q.y + q.h / 2) > q.h / 2 ? 1 : q.y + q.h / 2 - (p.y + p.h / 2) > p.h / 2 ? -1 : p.x - q.x);
				for (let i = 1; i < sorted.length; i++) {
					const p = sorted[i - 1]!;
					const q = sorted[i]!;
					// From just off one card to just off the next, along the line between their middles.
					const a = center(p);
					const c = center(q);
					const from = edgeToward(p, c);
					const to = edgeToward(q, a);
					const pts = [0.2, 0.5, 0.8].map((t) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }));
					all.push(this.place({ id: newId(), kind: "dots", pts }));
				}
				return this.save(all);
			}
			case "conseqDown":
			case "conseqRight": {
				const down = kind === "conseqDown";
				const lane = others.filter((c) => (down ? c.y >= b.y + b.h && c.x < b.x + b.w && c.x + c.w > b.x : c.x >= b.x + b.w && c.y < b.y + b.h && c.y + c.h > b.y));
				const next = lane.length ? Math.min(...lane.map((c) => (down ? c.y : c.x))) : (down ? b.y + b.h : b.x + b.w) + 3 * unit;
				const from = down ? b.y + b.h : b.x + b.w;
				const gap = Math.max(next - from, 2 * pad);
				const s0 = from + gap * 0.2;
				const s1 = from + gap * 0.8;
				const mid = down ? b.x + b.w / 2 : b.y + b.h / 2;
				const pts = down ? [{ x: mid, y: s0 }, { x: mid, y: s1 }] : [{ x: s0, y: mid }, { x: s1, y: mid }];
				const tip = pts[1]!;
				return add({ id: newId(), kind: "conseq", form: "arrow", pts, toward: down ? { x: tip.x, y: tip.y + gap * 0.2 } : { x: tip.x + gap * 0.2, y: tip.y } });
			}
			case "barDown":
			case "barRight": {
				const down = kind === "barDown";
				const lane = others.filter((c) => (down ? c.y >= b.y + b.h : c.x >= b.x + b.w) && (!container || inside(container.pts, center(c))));
				const from = down ? b.y + b.h : b.x + b.w;
				const next = lane.length ? Math.min(...lane.map((c) => (down ? c.y : c.x))) : from + 2 * pad;
				const at = (from + next) / 2;
				const pts = down ? [{ x: b.x, y: at }, { x: b.x + b.w, y: at }] : [{ x: at, y: b.y }, { x: at, y: b.y + b.h }];
				const snapped = spanOf(pts);
				const same = snapped.every((p, i) => p.x === pts[i]!.x && p.y === pts[i]!.y);
				const out = same ? (down ? [{ x: b.x - 4 * pad, y: at }, { x: b.x + b.w + 4 * pad, y: at }] : [{ x: at, y: b.y - 4 * pad }, { x: at, y: b.y + b.h + 4 * pad }]) : snapped;
				return add({ id: newId(), kind: "bar", pts: out });
			}
			case "level": {
				// The bar just above the cards (across them): its tag above them goes one level down (+, ++, +++, then none).
				let best: { s: Local & SchemaBar; y: number } | null = null;
				for (const sh of this.local()) {
					if (sh.kind !== "bar") continue;
					const bb = boundsOf(sh.pts);
					if (bb.x > b.x + b.w || bb.x + bb.w < b.x) continue;
					const y = bb.y + bb.h / 2;
					if (y <= b.y + pad && (!best || y > best.y)) best = { s: sh as Local & SchemaBar, y };
				}
				if (!best) return this.host.notice("schema.auto.noBarAbove");
				const src = best.s.src as SchemaBar;
				const spot = { x: b.x + b.w / 2, y: best.y + Math.max(12 / z, (b.y - best.y) / 2) };
				const tags = [...(best.s.tags ?? [])];
				const i = tags.findIndex((t) => t.at.x >= b.x - pad && t.at.x <= b.x + b.w + pad && t.at.y >= best!.y - pad && t.at.y <= b.y + pad);
				const keep = (src.tags ?? []).filter((_, k) => k !== i);
				const level = i >= 0 ? tags[i]!.level + 1 : 1;
				const next: SchemaBar = { ...src, tags: level > 3 ? keep : [...keep, { level, at: this.back(src, i >= 0 ? tags[i]!.at : spot) }] };
				if (!next.tags?.length) delete next.tags;
				all[all.indexOf(src)] = next;
				return this.save(all);
			}
			case "link": {
				if (cards.length !== 1) return this.host.notice("schema.auto.needOne");
				const c = cards[0]!;
				const around = container ? boundsOf(container.pts) : { x: c.x - pad, y: c.y - pad, w: c.w + 2 * pad, h: c.h + 2 * pad };
				// A new box to the right of the box the card is in, as tall as three cards, and the connector to it.
				const w = Math.max(c.w * 2, around.w * 0.6);
				const h = Math.max(c.h * 3, unit * 4);
				const bx = { x: around.x + around.w + 4 * pad, y: c.y + c.h / 2 - h / 2, w, h };
				const box: SchemaBox = this.place({ id: newId(), kind: "box", form: "rect", pts: rectPoly(bx) });
				all.push(box);
				all.push(this.place({ id: newId(), kind: "link", from: c.id, to: [box.id], pts: [center(c), { x: bx.x, y: bx.y + bx.h / 2 }] }));
				return this.save(all);
			}
		}
	}

	// ---------------------------------------------------------------- drawing

	/**
	 * Under the cards: each sub-section (what a bar with a level tag opens inside a box, down to the next
	 * line or the box's bottom) lightly tinted in its level's color, so sections can be told apart (16 Dec).
	 */
	drawUnder(g: CanvasRenderingContext2D, w: number, h: number, dpr: number): void {
		const shapes = this.local() as readonly SchemaShape[];
		if (!shapes.some((s) => s.kind === "bar" && s.tags?.length)) return;
		const cam = this.host.cam();
		const S = (p: Pt): [number, number] => [(p.x - cam.cx) * cam.z + w / 2, (p.y - cam.cy) * cam.z + h / 2];
		const presets = this.presetList();
		g.save();
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		for (const bar of shapes) {
			if (bar.kind !== "bar" || !bar.tags?.length) continue;
			const tag = bar.tags[0]!;
			const run = bar.pts.findIndex((q, i) => i > 0 && Math.abs(q.y - bar.pts[i - 1]!.y) < 0.01 && Math.abs(q.x - bar.pts[i - 1]!.x) > 0.01);
			if (run < 0 || tag.level < 2) continue;
			const a = bar.pts[run - 1]!;
			const c = bar.pts[run]!;
			const home = boxAt(shapes, { x: (a.x + c.x) / 2, y: a.y + 1 });
			if (!home) continue;
			// Only the bar that opens the section (its tag hangs down into it).
			if (tag.at.y <= a.y) continue;
			const at = { x: (a.x + c.x) / 2, y: a.y + 2 };
			const sec = sectionAt(shapes, home, at).r;
			const look = lookOf(bar, shapes, presets) ?? bar;
			if (!look.color) continue;
			const [x0, y0] = S({ x: sec.x, y: sec.y });
			g.globalAlpha = 0.08;
			g.fillStyle = look.color;
			g.fillRect(x0, y0, sec.w * cam.z, sec.h * cam.z);
		}
		g.restore();
	}

	/** Draws the symbols (and the stroke being drawn) over the paper. */
	draw(g: CanvasRenderingContext2D, w: number, h: number, dpr: number): void {
		const carry = this.carrying;
		const shapes = carry ? this.local().map((s) => (carry.ids.has(s.id) ? mapShape(s, carry.map) : s)) : this.local();
		if (!shapes.length && !this.live && !this.pending.length) return;
		const cam = this.host.cam();
		const th = this.host.theme();
		const S = (p: Pt): [number, number] => [(p.x - cam.cx) * cam.z + w / 2, (p.y - cam.cy) * cam.z + h / 2];
		g.save();
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.lineCap = "round";
		g.lineJoin = "round";
		g.strokeStyle = th.text;
		g.fillStyle = th.text;
		g.lineWidth = 2;
		const path = (pts: readonly Pt[], closed = false) => {
			g.beginPath();
			pts.forEach((p, i) => (i ? g.lineTo(...S(p)) : g.moveTo(...S(p))));
			if (closed) g.closePath();
			g.stroke();
		};
		const tiny = (pts: readonly Pt[]) => {
			const b = boundsOf(pts);
			return Math.max(b.w, b.h) * cam.z < 3;
		};
		const head = (from: Pt, tip: Pt, size = 9) => {
			const [x1, y1] = S(from);
			const [x2, y2] = S(tip);
			const a = Math.atan2(y2 - y1, x2 - x1);
			g.beginPath();
			g.moveTo(x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45));
			g.lineTo(x2, y2);
			g.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45));
			g.stroke();
		};
		const cards = new Map(this.host.cards().map((c) => [c.id, c]));
		const presets = this.presetList();
		const boxes = new Map(shapes.filter((s): s is LocalBox => s.kind === "box").map((s) => [s.id, s]));
		for (const s of shapes) {
			if (s.kind !== "dots" && s.kind !== "head" && tiny(s.pts)) continue;
			// A preset's color and width (automatic mode: "auto" = the preset of its level); else the text's.
			const look = lookOf(s as SchemaShape, shapes as readonly SchemaShape[], presets) ?? (s as { color?: string; width?: number });
			g.strokeStyle = look.color ?? th.text;
			g.fillStyle = look.color ?? th.text;
			g.lineWidth = look.width ?? (s.kind === "box" ? 3 : 2);
			switch (s.kind) {
				case "box": {
					if (s.form === "round") {
						const b = boundsOf(s.pts);
						const [x, y] = S(b);
						g.beginPath();
						g.roundRect(x, y, b.w * cam.z, b.h * cam.z, Math.min(18, (Math.min(b.w, b.h) * cam.z) / 4));
						g.stroke();
					} else path(s.form === "ellipse" ? ellipsePts(boundsOf(s.pts)) : s.pts, true);
					break;
				}
				case "bar": {
					path(s.pts);
					for (const a of s.arrows ?? []) {
						const at = this.arrowSpot(s.pts, a);
						// Drawn across the bar, pointing to the side it points to.
						const dx = a.x - at.x;
						const dy = a.y - at.y;
						const len = Math.hypot(dx, dy) || 1;
						const back = { x: at.x - (dx / len) * (14 / cam.z), y: at.y - (dy / len) * (14 / cam.z) };
						const tip = { x: at.x + (dx / len) * (14 / cam.z), y: at.y + (dy / len) * (14 / cam.z) };
						path([back, tip]);
						head(back, tip);
					}
					// The level sits IN the line (16 Dec 15:49: the + hung outside it), in the line's
					// color: one tag per line, where it was put along it.
					const t0 = s.tags?.[0];
					if (t0) {
						const on = nearestOnLine(s.pts, t0.at);
						this.tag(g, S(on), "+".repeat(Math.min(6, t0.level)), { ...th, text: th.page, page: (g.strokeStyle as string) || th.text });
					}
					break;
				}
				case "conseq": {
					if (s.form === "brace") this.brace(g, s.pts.map(S), S(s.toward));
					else if (s.form === "arrow") {
						if (s.thin) g.lineWidth = Math.min(g.lineWidth, 1.5);
						path(s.pts);
						const a = s.pts[0]!;
						const z = s.pts[s.pts.length - 1]!;
						head(a, z, s.thin ? Math.max(4, Math.min(6, Math.hypot(z.x - a.x, z.y - a.y) * cam.z * 0.45)) : 9);
					} else {
						// A short bar, its arrow across its middle pointing to what follows.
						path(s.pts);
						const a = s.pts[0]!;
						const z = s.pts[s.pts.length - 1]!;
						const m = { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2 };
						const len = Math.hypot(z.x - a.x, z.y - a.y) || 1;
						let nx = -(z.y - a.y) / len;
						let ny = (z.x - a.x) / len;
						if ((s.toward.x - m.x) * nx + (s.toward.y - m.y) * ny < 0) {
							nx = -nx;
							ny = -ny;
						}
						const tip = { x: m.x + (nx * 16) / cam.z, y: m.y + (ny * 16) / cam.z };
						path([m, tip]);
						head(m, tip);
					}
					break;
				}
				case "dots":
					if (s.bracket && s.pts.length >= 2) {
						// ⊢—⊣
						const a = s.pts[0]!;
						const z2 = s.pts[s.pts.length - 1]!;
						const len = Math.hypot(z2.x - a.x, z2.y - a.y) || 1;
						const nx = (-(z2.y - a.y) / len) * (8 / cam.z);
						const ny = ((z2.x - a.x) / len) * (8 / cam.z);
						path([a, z2]);
						path([{ x: a.x - nx, y: a.y - ny }, { x: a.x + nx, y: a.y + ny }]);
						path([{ x: z2.x - nx, y: z2.y - ny }, { x: z2.x + nx, y: z2.y + ny }]);
						if (s.level) {
							// Its + tag, beside the middle of the bar.
							const [mx, my] = S({ x: (a.x + z2.x) / 2, y: (a.y + z2.y) / 2 });
							const len2 = Math.hypot(nx, ny) || 1;
							g.save();
							g.font = "bold 15px sans-serif";
							g.textAlign = "center";
							g.textBaseline = "middle";
							g.fillStyle = g.strokeStyle;
							g.fillText("+".repeat(Math.min(6, s.level)), mx + (Math.abs(nx) / len2) * 14, my + (Math.abs(ny) / len2) * 14);
							g.restore();
						}
						break;
					}
					for (const p of s.pts) {
						const [x, y] = S(p);
						g.beginPath();
						g.arc(x, y, 2.6, 0, Math.PI * 2);
						g.fill();
					}
					break;
				case "head": {
					// A title's frame round its card (a tab on the box, or an L in its section's corner).
					const c = s.frame && s.card ? cards.get(s.card) : undefined;
					const fr = c ? titleFrame(s as SchemaHead, c, shapes as readonly SchemaShape[], this.gap()) : null;
					if (fr) {
						if (s.frame === "tab") {
							const box = shapes.find((x) => x.kind === "box" && x.id === (s as SchemaHead).box);
							const bl = box ? lookOf(box as SchemaShape, shapes as readonly SchemaShape[], presets) ?? (box as { color?: string; width?: number }) : null;
							if (bl) {
								g.strokeStyle = bl.color ?? th.text;
								g.lineWidth = bl.width ?? 3;
							}
						}
						path(fr);
					} else if (!s.frame) this.tag(g, S(s.at), "H", th, true);
					break;
				}
				case "link": {
					// The part inside the box it starts from is not shown.
					const from = cards.get(s.from);
					const startBox = from ? this.boxAt(center(from)) : boxes.get(s.from) ?? null;
					const shown = startBox ? s.pts.filter((p, i) => i === s.pts.length - 1 || !inside(startBox.pts, p)) : s.pts;
					const first = startBox ? exitPoint(s.pts, startBox.pts) : null;
					const line = first ? [first, ...shown] : shown;
					if (line.length >= 2) {
						path(line);
						if (!s.same) head(line[line.length - 2]!, line[line.length - 1]!);
					}
					// Its target's title: the text of the card it starts from (shown only; it is not in the outline).
					if (from) for (const to of s.to) {
						const box = boxes.get(to);
						if (box) this.titleFrame(g, box.pts.map((p) => S(p)), from.text, th);
					}
					break;
				}
			}
		}
		// The stroke being drawn, and the strokes of a sign waiting to be read.
		g.strokeStyle = th.accent;
		g.lineWidth = 2.5;
		for (const st of [...this.pending, ...(this.live ? [this.live] : [])]) if (st.length > 1) path(st);
		else if (st.length === 1) {
			const [x, y] = S(st[0]!);
			g.fillStyle = th.accent;
			g.beginPath();
			g.arc(x, y, 2.5, 0, Math.PI * 2);
			g.fill();
		}
		g.restore();
	}

	/** A small framed label (a tag's + signs, an H). */
	private tag(g: CanvasRenderingContext2D, [x, y]: [number, number], text: string, th: { text: string; page: string; font: string }, round = false): void {
		g.save();
		g.font = `600 13px ${th.font}`;
		const w = Math.max(18, g.measureText(text).width + 10);
		const h = 18;
		g.fillStyle = th.page;
		g.strokeStyle = th.text;
		g.lineWidth = 1.5;
		g.beginPath();
		g.roundRect(x - w / 2, y - h / 2, w, h, round ? h / 2 : 4);
		g.fill();
		g.stroke();
		g.fillStyle = th.text;
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.fillText(text, x, y + 0.5);
		g.restore();
	}

	/** The title frame on a box's top border, with a card's text. */
	private titleFrame(g: CanvasRenderingContext2D, pts: [number, number][], text: string, th: { text: string; page: string; font: string; accent: string }): void {
		const xs = pts.map((p) => p[0]);
		const ys = pts.map((p) => p[1]);
		const left = Math.min(...xs);
		const right = Math.max(...xs);
		const top = Math.min(...ys);
		const width = right - left;
		if (width < 40) return;
		g.save();
		g.font = `600 13px ${th.font}`;
		let label = text.replace(/\s+/g, " ").trim();
		const maxW = Math.min(width * 0.8, 320);
		while (label.length > 1 && g.measureText(label).width > maxW - 16) label = `${label.slice(0, -2)}…`;
		const w = Math.min(maxW, g.measureText(label).width + 16);
		const h = 22;
		const x = left + (width - w) / 2;
		g.fillStyle = th.page;
		g.strokeStyle = th.accent;
		g.lineWidth = 1.5;
		g.beginPath();
		g.roundRect(x, top - h / 2, w, h, 6);
		g.fill();
		g.stroke();
		g.fillStyle = th.text;
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.fillText(label, x + w / 2, top + 0.5);
		g.restore();
	}

	/** A curly brace along its spine (screen px), its middle pointing to `toward`. */
	private brace(g: CanvasRenderingContext2D, spine: [number, number][], toward: [number, number]): void {
		const [a, b] = [spine[0]!, spine[spine.length - 1]!];
		const dx = b[0] - a[0];
		const dy = b[1] - a[1];
		const len = Math.hypot(dx, dy) || 1;
		const ux = dx / len;
		const uy = dy / len;
		// The side it points to.
		let nx = -uy;
		let ny = ux;
		const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		if ((toward[0] - mid[0]) * nx + (toward[1] - mid[1]) * ny < 0) {
			nx = -nx;
			ny = -ny;
		}
		const d = Math.min(14, len / 6);
		const P = (t: number, o: number): [number, number] => [a[0] + ux * len * t + nx * o, a[1] + uy * len * t + ny * o];
		g.beginPath();
		g.moveTo(...P(0, 0));
		g.quadraticCurveTo(...P(0, d), ...P(0.08, d));
		g.lineTo(...P(0.42, d));
		g.quadraticCurveTo(...P(0.5, d), ...P(0.5, 2 * d));
		g.quadraticCurveTo(...P(0.5, d), ...P(0.58, d));
		g.lineTo(...P(0.92, d));
		g.quadraticCurveTo(...P(1, d), ...P(1, 0));
		g.stroke();
	}

	/** The stroke being drawn or a sign waiting (for the view: keep drawing while there is one). */
	busy(): boolean {
		return !!this.live || this.pending.length > 0 || !!this.edit;
	}

	// ---------------------------------------------------------------- automatic mode (15 Dec 21:00)

	/** The symbol selected (a tap on it): handles to drag, a menu beside it. */
	sel: string | null = null;
	/** A palette symbol being dragged in: drawn where it would go. */
	ghost: SchemaShape | null = null;
	/** Where cards dragged with an indicator chosen would go (camera's frame). */
	dropPreview: Rect | null = null;
	private edit: { id: number; mode: "move" | "vertex" | "segment"; i: number; start: Pt; orig: SchemaShape; cur: SchemaShape; moved: boolean; inside: string[]; innerShapes: string[] } | null = null;

	/** The room between cards: from the cards' usual size. */
	gap(): number {
		const sizes = this.host.cards().map((c) => Math.min(c.w, c.h)).sort((a, b) => a - b);
		const typical = sizes.length ? sizes[Math.floor(sizes.length / 2)]! : 60 / this.host.cam().z;
		return Math.max(typical * 0.35, 6 / this.host.cam().z);
	}

	/** The symbols of the page shown, in the camera's frame, without their stored copy. */
	plain(): SchemaShape[] {
		return this.local().map(({ src: _src, ...rest }) => rest as SchemaShape);
	}

	autoState(): AutoState {
		const sub = this.presetList().find((p) => p.level === 2);
		return { cards: this.host.cards().map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: c.h })), shapes: this.plain(), gap: this.gap(), newId, ...(sub ? { sub } : {}) };
	}

	/** Symbols in the camera's frame written back for saving: each in its own frame, the other pages' kept. */
	toStored(next: readonly SchemaShape[]): SchemaShape[] {
		const page = this.host.page();
		const all = this.host.shapes();
		const byId = new Map(all.map((x) => [x.id, x]));
		const others = all.filter((x) => (x.page ?? "") !== page);
		const conv = next.map((x) => {
			const orig = byId.get(x.id);
			if (!orig) return this.place(x);
			return { ...mapShape(x, (p) => this.back(orig, p)), ...(orig.f ? { f: orig.f } : {}), ...(orig.page ? { page: orig.page } : {}) } as SchemaShape;
		});
		return [...others, ...conv];
	}

	private commitLocal(moves: ReadonlyMap<string, Pt>, next: readonly SchemaShape[]): void {
		this.cacheKey = "";
		const stored = this.toStored(next);
		if (this.host.commit) this.host.commit(moves, stored);
		else this.host.save(stored);
		this.host.redraw();
	}

	/**
	 * The symbols that belong to these cards (user, 16 Dec: a lasso round a box and its cards scales or
	 * moves them all): a box whose cards are all among them, and any other symbol lying within their
	 * bounds (a box's padding and a bar between them included). `before`: where the cards were.
	 */
	belonging(ids: readonly string[], before: readonly Rect[]): Set<string> {
		const out = new Set<string>();
		if (!before.length) return out;
		const sel = new Set(ids);
		const g = this.gap();
		const U = boundsOf(before.flatMap((r) => rectPoly(r)));
		const E = { x: U.x - 2.5 * g, y: U.y - 2.5 * g, w: U.w + 5 * g, h: U.h + 5 * g };
		const within = (p: Pt) => p.x >= E.x && p.x <= E.x + E.w && p.y >= E.y && p.y <= E.y + E.h;
		const others = this.host.cards().filter((c) => !sel.has(c.id));
		for (const s of this.plain()) {
			const pts = shapePoints(s);
			if (!pts.every(within)) continue;
			if (s.kind === "box") {
				const holds = before.some((r) => inside(s.pts, center(r)));
				const foreign = others.some((c) => inside(s.pts, center(c)));
				if (!holds || foreign) continue;
			}
			out.add(s.id);
		}
		return out;
	}

	/** Moves or scales the symbols that belong to the cards, then boxes fit and bars follow. */
	carry(ids: ReadonlySet<string>, map: (p: Pt) => Pt): void {
		this.carrying = null;
		const st = this.autoState();
		const moved = st.shapes.map((s) => (ids.has(s.id) ? mapShape(s, map) : s));
		const fitted = fitBoxes(st.cards, moved, st.gap) ?? moved;
		const next = adaptBars(st.cards, fitted, st.gap) ?? fitted;
		this.commitLocal(tabMoves(st.cards, next, st.gap), next);
	}

	/** Bars that cards now sit on step round them (after cards were moved freely). */
	adaptBars(moved: readonly string[] = []): boolean {
		const st = this.autoState();
		// A title dragged away from its box is a title no more (its frame goes); one let go near it goes back in.
		const g = st.gap;
		const byId = new Map(st.cards.map((c) => [c.id, c]));
		let shapes: readonly SchemaShape[] = st.shapes;
		const dropped = shapes.filter((s) => {
			if (s.kind !== "head" || !s.frame || !s.card) return false;
			const c = byId.get(s.card);
			if (!c) return true;
			if (!moved.includes(s.card)) return false;
			if (s.frame === "corner") return !boxAt(shapes, center(c));
			const box = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === s.box);
			if (!box) return true;
			const B = boxRect(box);
			return Math.abs(c.x - B.x) > 3 * g || Math.abs(c.y + c.h - B.y) > 3 * g;
		});
		if (dropped.length) shapes = shapes.filter((s) => !dropped.includes(s));
		// Boxes fit the cards they now hold first, then bars step round cards put on them.
		const fitted = fitBoxes(st.cards, shapes, g);
		const next = adaptBars(st.cards, fitted ?? shapes, g) ?? fitted ?? (dropped.length ? shapes : null);
		const tabs = tabMoves(st.cards, next ?? shapes, g);
		if (!next && !tabs.size) return false;
		this.commitLocal(tabs, next ?? shapes);
		return true;
	}

	/** Cards were deleted (at `rects`): the automatic boxes they leave empty go, with their lines and signs. */
	pruneAfterDelete(rects: readonly { x: number; y: number; w: number; h: number }[]): boolean {
		if (!rects.length || !this.plain().length) return false;
		const st = this.autoState();
		const next = pruneEmpty(st.cards, st.shapes, rects);
		if (!next) return false;
		this.commitLocal(new Map(), next);
		return true;
	}

	/** Selected cards grouped side by side at one level (selection bar's Group). */
	group(ids: readonly string[]): DropResult | null {
		const r = groupCards(this.autoState(), ids);
		if (r) this.commitLocal(r.moves, r.shapes);
		return r;
	}

	/** What a drop choice would do (nothing is changed). */
	planDrop(ids: readonly string[], opt: DropOption): DropResult | null {
		return applyDrop(this.autoState(), ids, opt);
	}

	/** Applies a drop choice: cards moved, symbols made. Returns the plan, for the placement check. */
	/**
	 * Where these cards sit in the schema (for the selection bar's named buttons): their common box,
	 * and for one card the title choice of the place it is in (its section's, or the box's tab).
	 */
	placeOf(ids: readonly string[]): { box: string | null; title: DropOption | null } {
		const st = this.autoState();
		const cs = st.cards.filter((c) => ids.includes(c.id));
		if (!cs.length) return { box: null, title: null };
		const homes = cs.map((c) => boxAt(st.shapes, center(c))?.id ?? null);
		const box = homes.every((h) => h === homes[0]) ? homes[0]! : null;
		if (!box || cs.length !== 1) return { box, title: null };
		const at = center(cs[0]!);
		const opts = dropOptions(st, { box, sections: [sectionAt(st.shapes, st.shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === box)!, at).r] }, new Set(ids));
		return { box, title: opts.find((o) => o.kind === "title" || o.kind === "secTitle") ?? null };
	}

	drop(ids: readonly string[], opt: DropOption): DropResult | null {
		const r = this.planDrop(ids, opt);
		if (!r) return null;
		this.commitLocal(r.moves, r.shapes);
		return r;
	}

	private presetList(): readonly SchemaPreset[] {
		return this.host.presets?.() ?? [];
	}

	/** A palette symbol dragged to (clientX, clientY): shown where it would go. */
	ghostAt(kind: SymbolKind, preset: string | null, clientX: number, clientY: number): void {
		const p = this.host.toLocal(clientX, clientY);
		const st = this.autoState();
		if (preset === AUTO_LOOK || preset === null) {
			// The look of the level where it goes (user, 16 Dec): a bar there gets that level's tag too.
			const pr = presetFor(levelAt(st.shapes, p), this.presetList());
			const made = placeSymbol(st, kind, p, this.host.sheets(), pr);
			if (made) {
				const { color: _c, width: _w, ...rest } = made as SchemaShape & { color?: string; width?: number };
				const auto = { ...rest, look: AUTO_LOOK } as SchemaShape & { level?: number };
				if (auto.kind === "dots" && auto.bracket) delete auto.level;
				if (auto.kind === "box") (auto as SchemaBox).fit = true;
				this.ghost = auto;
			} else this.ghost = null;
		} else {
			const pr = this.presetList().find((x) => x.id === preset);
			this.ghost = placeSymbol(st, kind, p, this.host.sheets(), pr);
		}
		this.host.redraw();
	}

	/** The palette symbol let go: it is made (and selected). False when it fits nowhere. */
	ghostDrop(): boolean {
		const g = this.ghost;
		this.ghost = null;
		if (!g) {
			this.host.redraw();
			return false;
		}
		this.commitLocal(new Map(), [...this.plain(), g]);
		this.select(g.id);
		return true;
	}

	select(id: string | null): void {
		if (this.sel === id) return;
		this.sel = id;
		this.host.selected?.(id);
		this.host.redraw();
	}

	selectedShape(): SchemaShape | null {
		return this.sel ? (this.plain().find((x) => x.id === this.sel) ?? null) : null;
	}

	/**
	 * A press in automatic mode, not on a card (`onCard`: the view found one under it): a handle of
	 * the selected symbol, or a symbol (selected, and dragged if the press moves). False: not ours.
	 */
	editPress(e: PointerEvent, onCard: boolean): boolean {
		if (this.pen || e.button > 0) return false;
		const z = this.host.cam().z;
		const p = this.host.toLocal(e.clientX, e.clientY);
		const tol = (e.pointerType === "mouse" ? 8 : 16) / z;
		const shapes = this.plain();
		const cur = this.selectedShape();
		let mode: "move" | "vertex" | "segment" | null = null;
		let i = -1;
		let target: SchemaShape | null = null;
		if (cur) {
			const h = handlesOf(cur)
				.map((x) => ({ ...x, d: Math.hypot(x.at.x - p.x, x.at.y - p.y) }))
				.filter((x) => x.d <= tol * 1.2)
				.sort((a, b) => a.d - b.d)[0];
			if (h) {
				mode = h.kind;
				i = h.i;
				target = cur;
			}
		}
		if (!target && !onCard) {
			const hit = shapeAt(shapes, p, tol);
			if (hit) {
				target = hit;
				mode = "move";
				this.select(hit.id);
			}
		}
		if (!target || !mode) {
			if (this.sel && !onCard) this.select(null);
			return false;
		}
		e.preventDefault();
		e.stopImmediatePropagation();
		// A box moves with what it holds.
		const insideCards = target.kind === "box" && mode === "move" ? this.host.cards().filter((c) => inside(target!.pts, center(c))).map((c) => c.id) : [];
		const innerShapes = target.kind === "box" && mode === "move" ? shapes.filter((x) => x.id !== target!.id && shapePoints(x).every((q) => inside(target!.pts, q))).map((x) => x.id) : [];
		this.edit = { id: e.pointerId, mode, i, start: p, orig: target, cur: target, moved: false, inside: insideCards, innerShapes };
		const win = this.host.el.win;
		const move = (ev: PointerEvent) => {
			if (!this.edit || ev.pointerId !== this.edit.id) return;
			const q = this.host.toLocal(ev.clientX, ev.clientY);
			const ed = this.edit;
			if (!ed.moved && Math.hypot(q.x - ed.start.x, q.y - ed.start.y) * z < 4) return;
			ed.moved = true;
			ed.cur = ed.mode === "move" ? translateShape(ed.orig, q.x - ed.start.x, q.y - ed.start.y) : ed.mode === "vertex" ? moveVertex(ed.orig, ed.i, q) : moveSegment(ed.orig, ed.i, q);
			this.host.redraw();
		};
		const end = (ev: PointerEvent) => {
			if (!this.edit || ev.pointerId !== this.edit.id) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", end, true);
			win.removeEventListener("pointercancel", end, true);
			const ed = this.edit;
			this.edit = null;
			if (ev.type !== "pointerup") return this.host.redraw();
			// A tap on a symbol opens its menu (user, 16 Dec: tap a box's border for its presets).
			if (!ed.moved) {
				this.host.redraw();
				this.host.menu?.(ev.clientX, ev.clientY);
				return;
			}
			this.finishEdit(ed);
		};
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", end, true);
		win.addEventListener("pointercancel", end, true);
		this.host.redraw();
		return true;
	}

	private finishEdit(ed: NonNullable<SchemaTool["edit"]>): void {
		let next = ed.cur;
		// A box shaped by hand keeps that shape (no longer fitted to its cards).
		if (next.kind === "box" && next.fit && ed.mode !== "move") next = { ...next, fit: false };
		const z = this.host.cam().z;
		// A bar moved or stretched near a border reaches it (the end within reach snaps on).
		if (next.kind === "bar" && (ed.mode === "move" || (ed.mode === "vertex" && (ed.i === 0 || ed.i === next.pts.length - 1)))) {
			const outlines = outlinesOf(this.plain().filter((x) => x.id !== next.id), this.host.sheets());
			const snapped = snapBarEnds(next.pts, outlines, 24 / z);
			next = { ...next, pts: snapped };
		}
		const dx = ed.mode === "move" ? next.kind === "head" ? next.at.x - (ed.orig as { at: Pt }).at.x : (next.pts[0]!.x - (ed.orig as { pts: Pt[] }).pts[0]!.x) : 0;
		const dy = ed.mode === "move" ? next.kind === "head" ? next.at.y - (ed.orig as { at: Pt }).at.y : (next.pts[0]!.y - (ed.orig as { pts: Pt[] }).pts[0]!.y) : 0;
		const moves = new Map<string, Pt>();
		if (ed.inside.length) {
			const cards = new Map(this.host.cards().map((c) => [c.id, c]));
			for (const id of ed.inside) {
				const c = cards.get(id);
				if (c) moves.set(id, { x: c.x + dx, y: c.y + dy });
			}
		}
		const shapes = this.plain().map((x) => (x.id === next.id ? next : ed.innerShapes.includes(x.id) ? translateShape(x, dx, dy) : x));
		this.commitLocal(moves, shapes);
	}

	/** Changes the selected symbol (its menu): a preset, the arrow's way, straight again, or gone. */
	changeSelected(what: { preset: string } | "flip" | "straight" | "delete"): void {
		const cur = this.selectedShape();
		if (!cur) return;
		let next: SchemaShape | null = cur;
		if (what === "delete") next = null;
		else if (what === "flip" && cur.kind === "conseq") {
			const m = cur.form === "arrow" ? cur.pts[0]! : center(boundsOf(cur.pts));
			if (cur.form === "arrow") {
				const pts = [...cur.pts].reverse();
				const a = pts[pts.length - 2]!;
				const b = pts[pts.length - 1]!;
				const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
				const d = Math.hypot(cur.toward.x - cur.pts[cur.pts.length - 1]!.x, cur.toward.y - cur.pts[cur.pts.length - 1]!.y);
				next = { ...cur, pts, toward: { x: b.x + ((b.x - a.x) / l) * d, y: b.y + ((b.y - a.y) / l) * d } };
			} else next = { ...cur, toward: { x: 2 * m.x - cur.toward.x, y: 2 * m.y - cur.toward.y } };
		} else if (what === "straight" && "pts" in cur && cur.pts.length > 2 && cur.kind !== "box") {
			const a = cur.pts[0]!;
			const b = cur.pts[cur.pts.length - 1]!;
			const horiz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
			const mid = horiz ? cur.pts.reduce((s2, q) => s2 + q.y, 0) / cur.pts.length : cur.pts.reduce((s2, q) => s2 + q.x, 0) / cur.pts.length;
			const pts = horiz ? [{ x: a.x, y: mid }, { x: b.x, y: mid }] : [{ x: mid, y: a.y }, { x: mid, y: b.y }];
			next = { ...cur, pts } as SchemaShape;
		} else if (typeof what === "object" && what.preset === AUTO_LOOK) next = applyAuto(cur);
		else if (typeof what === "object") {
			const pr = this.presetList().find((x) => x.id === what.preset);
			if (pr) next = applyPreset(cur, pr, this.gap());
		}
		// A box taken away takes what is inside it (its lines and signs), not the cards.
		const away = next ? new Set<string>() : withInside(this.plain(), cur.id);
		const shapes = this.plain().flatMap((x) => (x.id === cur.id ? (next ? [next] : []) : away.has(x.id) ? [] : [x]));
		if (!next) this.select(null);
		this.commitLocal(new Map(), shapes);
	}

	/** The selected symbol's bounds (camera's frame), for its menu button. */
	selBounds(): Rect | null {
		const s = this.selectedShape();
		return s ? boundsOf(shapePoints(s)) : null;
	}

	/** Draws what automatic mode adds: dots between cards side by side, the palette symbol dragged, the selection and its handles, where dropped cards would go. */
	drawAuto(g: CanvasRenderingContext2D, w: number, h: number, dpr: number): void {
		const cam = this.host.cam();
		const th = this.host.theme();
		const S = (p: Pt): [number, number] => [(p.x - cam.cx) * cam.z + w / 2, (p.y - cam.cy) * cam.z + h / 2];
		g.save();
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.lineCap = "round";
		g.lineJoin = "round";
		if (this.host.autoDots?.() !== false) {
			g.fillStyle = th.text;
			g.globalAlpha = 0.55;
			for (const d of autoDotSpots(this.host.cards(), this.plain())) {
				const [x, y] = S(d);
				g.beginPath();
				g.arc(x, y, 2.2, 0, Math.PI * 2);
				g.fill();
			}
			g.globalAlpha = 1;
		}
		const outline = (sh: SchemaShape, color: string, width: number, dash: number[] = []) => {
			g.strokeStyle = color;
			g.lineWidth = width;
			g.setLineDash(dash);
			if (sh.kind === "head") {
				const [x, y] = S(sh.at);
				g.strokeRect(x - 9, y - 9, 18, 18);
			} else {
				g.beginPath();
				const pts = sh.kind === "box" ? [...sh.pts, sh.pts[0]!] : sh.pts;
				pts.forEach((q, i) => (i ? g.lineTo(...S(q)) : g.moveTo(...S(q))));
				g.stroke();
			}
			g.setLineDash([]);
		};
		if (this.ghost) outline(this.ghost, th.accent, 3, [8, 5]);
		const editing = this.edit?.moved ? this.edit.cur : null;
		const sel = editing ?? this.selectedShape();
		if (sel) {
			outline(sel, th.accent, editing ? 3 : 2, editing ? [6, 4] : []);
			for (const hd of handlesOf(sel)) {
				const [x, y] = S(hd.at);
				g.fillStyle = hd.kind === "vertex" ? th.accent : th.page;
				g.strokeStyle = th.accent;
				g.lineWidth = 2;
				g.beginPath();
				if (hd.kind === "vertex") g.arc(x, y, 7, 0, Math.PI * 2);
				else g.rect(x - 6, y - 6, 12, 12);
				g.fill();
				g.stroke();
			}
		}
		if (this.dropPreview) {
			const r = this.dropPreview;
			const [x, y] = S(r);
			g.strokeStyle = th.accent;
			g.lineWidth = 2;
			g.setLineDash([6, 4]);
			g.strokeRect(x, y, r.w * cam.z, r.h * cam.z);
			g.setLineDash([]);
		}
		g.restore();
	}
}

/**
 * Where dots go by themselves (setting): between two cards side by side or one above the other in the
 * same box and section, with nothing drawn between them. Only shown: the cards are at the same level
 * anyway (no symbol between them means that).
 */
export function autoDotSpots(cards: readonly { id: string; x: number; y: number; w: number; h: number }[], shapes: readonly SchemaShape[]): Pt[] {
	const out: Pt[] = [];
	if (cards.length < 2) return out;
	const sizes = cards.map((c) => Math.min(c.w, c.h)).sort((a, b) => a - b);
	const typical = sizes[Math.floor(sizes.length / 2)]!;
	const boxes = shapes.filter((x): x is SchemaBox => x.kind === "box");
	const home = (c: Rect) => {
		let best: SchemaBox | null = null;
		for (const b of boxes) if (inside(b.pts, center(c)) && (!best || boxRect(b).w * boxRect(b).h < boxRect(best).w * boxRect(best).h)) best = b;
		return best?.id ?? "";
	};
	const marks = shapes.filter((x) => x.kind !== "box").flatMap((x) => {
		const pts = shapePoints(x);
		// Lines count along their whole length: sample each run.
		const lines: Pt[] = [];
		for (let i = 1; i < pts.length; i++) for (let t = 0; t <= 1; t += 0.1) lines.push({ x: pts[i - 1]!.x + (pts[i]!.x - pts[i - 1]!.x) * t, y: pts[i - 1]!.y + (pts[i]!.y - pts[i - 1]!.y) * t });
		return [...pts, ...lines];
	});
	const homes = new Map(cards.map((c) => [c.id, home(c)]));
	// Cards in buckets of a grid: "is a card in this gap" looks only at the buckets the gap covers.
	const cell = Math.max(1, typical * 2);
	const buckets = new Map<string, (typeof cards)[number][]>();
	for (const c of cards)
		for (let i = Math.floor(c.x / cell); i <= Math.floor((c.x + c.w) / cell); i++)
			for (let j = Math.floor(c.y / cell); j <= Math.floor((c.y + c.h) / cell); j++) {
				const k = `${i},${j}`;
				const list = buckets.get(k);
				if (list) list.push(c);
				else buckets.set(k, [c]);
			}
	const cardIn = (g: Rect, a: object, b: object) => {
		for (let i = Math.floor(g.x / cell); i <= Math.floor((g.x + g.w) / cell); i++)
			for (let j = Math.floor(g.y / cell); j <= Math.floor((g.y + g.h) / cell); j++)
				for (const c of buckets.get(`${i},${j}`) ?? []) if (c !== a && c !== b && c.x < g.x + g.w && c.x + c.w > g.x && c.y < g.y + g.h && c.y + c.h > g.y) return true;
		return false;
	};
	// Symbol points sorted by x: a gap only looks at those within its width.
	marks.sort((p, q) => p.x - q.x);
	const marked = (g: Rect) => {
		let lo = 0;
		let hi = marks.length;
		while (lo < hi) {
			const m = (lo + hi) >> 1;
			if (marks[m]!.x <= g.x) lo = m + 1;
			else hi = m;
		}
		for (let i = lo; i < marks.length && marks[i]!.x < g.x + g.w; i++) if (marks[i]!.y > g.y && marks[i]!.y < g.y + g.h) return true;
		return false;
	};
	// A box's title (a card across its outline) is not one of a row.
	const framed = shapes.filter((x): x is SchemaHead => x.kind === "head" && !!x.frame && !!x.card).map((x) => x.card!);
	const titles = new Set([...framed, ...cards.filter((c) => boxes.some((b) => { const r = boxRect(b); const inX = c.x < r.x + r.w && c.x + c.w > r.x; const inY = c.y < r.y + r.h && c.y + c.h > r.y; return inX && inY && !(c.x >= r.x && c.y >= r.y && c.x + c.w <= r.x + r.w && c.y + c.h <= r.y + r.h); })).map((c) => c.id)]);
	// Only neighbours near enough are paired (sorted sweeps: a page holds hundreds of cards, and
	// this runs on every frame; pairing all of them froze the iPad while dragging, 16 Dec).
	const byX = [...cards].sort((p, q) => p.x - q.x);
	const byY = [...cards].sort((p, q) => p.y - q.y);
	const from = (list: typeof cards, key: "x" | "y", v: number) => {
		let lo = 0;
		let hi = list.length;
		while (lo < hi) {
			const m = (lo + hi) >> 1;
			if (list[m]![key] < v) lo = m + 1;
			else hi = m;
		}
		return lo;
	};
	const pairs: [(typeof cards)[number], (typeof cards)[number], boolean][] = [];
	for (const a of cards) {
		for (let i = from(byX, "x", a.x + a.w); i < byX.length && byX[i]!.x - (a.x + a.w) < typical * 3; i++) {
			const b = byX[i]!;
			if (b.y < a.y + a.h && b.y + b.h > a.y) pairs.push([a, b, true]);
		}
		for (let i = from(byY, "y", a.y + a.h); i < byY.length && byY[i]!.y - (a.y + a.h) < typical * 2; i++) {
			const b = byY[i]!;
			if (b.x < a.x + a.w && b.x + b.w > a.x) pairs.push([a, b, false]);
		}
	}
	for (const [a, b, side] of pairs) {
		{
			if (a === b || homes.get(a.id) !== homes.get(b.id) || titles.has(a.id) || titles.has(b.id)) continue;
			const rowOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
			const colOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
			let gapRect: Rect | null = null;
			if (side && b.x >= a.x + a.w && rowOverlap > Math.min(a.h, b.h) * 0.5 && b.x - (a.x + a.w) < typical * 3) gapRect = { x: a.x + a.w, y: Math.max(a.y, b.y), w: b.x - a.x - a.w, h: rowOverlap };
			else if (!side && b.y >= a.y + a.h && colOverlap > Math.min(a.w, b.w) * 0.5 && b.y - (a.y + a.h) < typical * 2) gapRect = { x: Math.max(a.x, b.x), y: a.y + a.h, w: colOverlap, h: b.y - a.y - a.h };
			if (!gapRect || gapRect.w <= 0 || gapRect.h <= 0) continue;
			const g = gapRect;
			if (cardIn(g, a, b)) continue;
			if (marked(g)) continue;
			const across = b.x >= a.x + a.w;
			const m = center(g);
			// Across the gap, like a dotted divider (user, 16 Dec): ⋮ between cards side by side, ⋯ between cards one under the other.
			const step = Math.min(across ? g.h : g.w, typical) * 0.22;
			for (const k of [-1, 0, 1]) out.push(across ? { x: m.x, y: m.y + k * step } : { x: m.x + k * step, y: m.y });
		}
	}
	return out;
}

/** The point on a card's border on the way to `to` (from its middle). */
function edgeToward(c: Rect, to: Pt): Pt {
	const m = center(c);
	const dx = to.x - m.x;
	const dy = to.y - m.y;
	const k = Math.min(Math.abs(dx) > 1e-9 ? c.w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? c.h / 2 / Math.abs(dy) : Infinity);
	return Number.isFinite(k) ? { x: m.x + dx * k, y: m.y + dy * k } : m;
}

/** Where a line leaves a polygon it starts in. */
function exitPoint(line: readonly Pt[], poly: readonly Pt[]): Pt | null {
	for (let i = 1; i < line.length; i++) {
		const a = line[i - 1]!;
		const b = line[i]!;
		if (inside(poly, a) && !inside(poly, b)) {
			// Halve the step until the border.
			let lo = a;
			let hi = b;
			for (let k = 0; k < 20; k++) {
				const m = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2 };
				if (inside(poly, m)) lo = m;
				else hi = m;
			}
			return hi;
		}
	}
	return null;
}

/** The point of a polyline nearest to `p`. */
function nearestOnLine(pts: readonly Pt[], p: Pt): Pt {
	let best = pts[0]!;
	let d = Infinity;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]!;
		const b = pts[i]!;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const l = dx * dx + dy * dy;
		const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
		const q = { x: a.x + t * dx, y: a.y + t * dy };
		const e = Math.hypot(q.x - p.x, q.y - p.y);
		if (e < d) {
			d = e;
			best = q;
		}
	}
	return best;
}
