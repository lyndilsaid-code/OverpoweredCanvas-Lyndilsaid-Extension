/**
 * Cards dragged from one map to another (31 Dec 19:46): the other map shows where they would land,
 * with the signs it has for any block dropped on it. Let go there, the cards move, with whatever hangs
 * under them; or a copy goes, or only a link, or a menu asks: as chosen on the panel (core/carry-modes).
 */
import { Menu, Notice } from "obsidian";
import { carryModeHost, type CarryMode } from "../../core/carry-modes";
import { cardCarryHost, type Carried, type CarryStart } from "../../core/card-carry";
import { logError, logTrace } from "../../core/log";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, SelectionDragLike } from "../../internals/types";
import { noteBlocksHost, type BlockAim, type ViewSpot } from "../note-blocks/api";
import { nodeType } from "../shared";
import { nameOf, type Actions } from "./actions";
import { endAt, type CardEnd } from "./ends";

export class CardCarry {
	private aim: BlockAim | null = null;
	private ghost: HTMLElement | null = null;
	private what: Carried | null = null;
	private stop: (() => void) | null = null;

	constructor(
		private readonly ctx: ModuleContext<object>,
		private readonly actions: Actions,
	) {}

	/** Another map (or another view of the same one) or an Enhanced Markdown page under a point of the screen. */
	private mapAt(what: Carried, x: number, y: number): CanvasLike | "page" | null {
		const hit = activeDocument.elementFromPoint(x, y);
		if (!hit || ("root" in what && what.root.contains(hit))) return null;
		if (hit.closest(".opc-smd")) return "page";
		const map = this.ctx.canvases().find((c) => c.wrapperEl.contains(hit));
		return map && !("canvas" in what && map === what.canvas) ? map : null;
	}

	over(what: Carried, x: number, y: number): boolean {
		if (!this.mapAt(what, x, y) || !noteBlocksHost.aim) {
			this.clear();
			return false;
		}
		this.what = what;
		this.aim ??= noteBlocksHost.aim();
		const spot = this.aim.move(x, y);
		if (!this.ghost) this.ghost = this.drawGhost(what);
		this.ghost.toggleClass("is-over-canvas", !!spot);
		this.ghost.setCssProps({ "--opc-carry-x": `${Math.round(x)}px`, "--opc-carry-y": `${Math.round(y)}px` });
		activeDocument.body.addClass("opc-card-carry");
		return true;
	}

	private drawGhost(what: Carried): HTMLElement {
		let name = "";
		let n = 1;
		if ("canvas" in what) {
			const roots = this.actions.tops(what.canvas, what.ids);
			const first = what.canvas.nodes.get(roots[0] ?? "");
			name = first ? nameOf(first) : "";
			n = this.actions.count(what.canvas, roots);
		} else name = what.name;
		const ghost = activeDocument.body.createDiv({ cls: "opc-card-carry-ghost", text: name || "…", attr: { dir: "auto" } });
		if (n > 1) ghost.createSpan({ cls: "opc-card-carry-count", text: String(n) });
		return ghost;
	}

	clear(): void {
		this.aim?.clear();
		this.aim = null;
		this.ghost?.remove();
		this.ghost = null;
		this.what = null;
		activeDocument.body.removeClass("opc-card-carry");
	}

	drop(x: number, y: number): boolean {
		const { what, aim } = this;
		const map = what && this.mapAt(what, x, y);
		if (!what || !aim || !map) {
			this.clear();
			return false;
		}
		const spot = aim.take(x, y);
		this.clear();
		if (spot) this.land(what, map, spot, x, y);
		return true;
	}

	private guarded(run: () => void): void {
		try {
			run();
		} catch (e) {
			logError("[overpowered-canvas] cards carried to another map", e);
		}
	}

	private land(what: Carried, to: CanvasLike | "page", spot: ViewSpot, x: number, y: number): void {
		const { ctx, actions } = this;
		if (to !== "page" && to.readonly) return void new Notice(ctx.t("linkArrows.readonly"));
		if (!("canvas" in what)) return this.guarded(() => void spot.drop(what.items()));
		const from = what.canvas;
		const roots = actions.tops(from, what.ids);
		if (!roots.length) return void new Notice(ctx.t("cardCarry.nothing"));
		const n = actions.count(from, roots);
		// On a page they are lines of its outline: the cards stay where they are.
		if (to === "page") return this.guarded(() => void (spot.drop(actions.itemsOf(from, roots)) && new Notice(ctx.t("cardCarry.lines", { n }))));
		// Let go on the sign of a card, or on a card.
		const under = spot.at ? null : endAt(ctx, x, y);
		const card = spot.at ? { kind: "card" as const, canvas: to, spot: { id: spot.at.id, box: { x, y, w: 0, h: 0 } } } : under;
		logTrace("cards carried", `${n} cards`, spot.at?.kind ?? "free");
		const mode = carryModeHost.get?.() ?? "ask";
		if (mode !== "ask") return this.guarded(() => this.act(mode, from, roots, to, spot, card?.kind === "card" ? card : null));
		const menu = new Menu();
		menu.addItem((i) => i.setTitle(ctx.t("cardCarry.copy", { n })).setIcon("copy-plus").onClick(() => this.guarded(() => actions.bring(from, roots, to, spot))));
		if (actions.canMove(from, roots, to, spot)) menu.addItem((i) => i.setTitle(ctx.t("cardCarry.move", { n })).setIcon("move").onClick(() => this.guarded(() => actions.move(from, roots, to, spot))));
		if (card?.kind === "card" && !from.readonly) menu.addItem((i) => i.setTitle(ctx.t("linkArrows.link")).setIcon("arrow-left-right").onClick(() => this.guarded(() => actions.linkAll(from, roots, card))));
		// After the release (and the click it makes) is over, or that click closes the menu.
		window.setTimeout(() => menu.showAtPosition({ x, y }), 30);
	}

	private act(mode: Exclude<CarryMode, "ask">, from: CanvasLike, roots: string[], to: CanvasLike, spot: ViewSpot, card: CardEnd | null): void {
		const { ctx, actions } = this;
		if (mode === "link") {
			if (!card || from.readonly) return void new Notice(ctx.t("cardCarry.linkOnCard"));
			return actions.linkAll(from, roots, card);
		}
		if (mode === "move" && actions.canMove(from, roots, to, spot)) return actions.move(from, roots, to, spot);
		// (A map that cannot be changed gives a copy.)
		if (mode === "copy" || from.readonly) return actions.bring(from, roots, to, spot);
		new Notice(ctx.t("presentation.toc.lasso.cannotMove"));
	}

	/** Follows the pointer of a view's own drag ahead of the view, for as long as it lasts. */
	begin(what: Carried, start: CarryStart): void {
		this.stop?.();
		const win = start.el.win;
		let away = false;
		let kind = "";
		const mine = (e: PointerEvent) => e.pointerId === start.pointerId;
		const take = (e: Event) => {
			if (e.cancelable) e.preventDefault();
			e.stopImmediatePropagation();
		};
		const move = (e: PointerEvent) => {
			if (!mine(e)) return;
			kind = e.pointerType;
			const over = this.over(what, e.clientX, e.clientY);
			if (over && !away) start.away?.();
			away = over;
			if (over) take(e);
		};
		const up = (e: PointerEvent) => {
			if (!mine(e)) return;
			stop();
			if (!this.drop(e.clientX, e.clientY)) return;
			take(e);
			start.el.dispatchEvent(new PointerEvent("pointercancel", { pointerId: start.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, bubbles: true, clientX: e.clientX, clientY: e.clientY }));
		};
		const cancel = (e: PointerEvent) => {
			if (!mine(e)) return;
			stop();
			this.clear();
		};
		// A second finger makes it a pinch: the view ends its drag.
		const down = (e: PointerEvent) => {
			if (mine(e) || e.pointerType !== "touch" || kind !== "touch") return;
			stop();
			this.clear();
		};
		const stop = () => {
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", cancel, true);
			win.removeEventListener("pointerdown", down, true);
			if (this.stop === stop) this.stop = null;
		};
		this.stop = stop;
		win.addEventListener("pointermove", move, { capture: true, passive: false });
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", cancel, true);
		win.addEventListener("pointerdown", down, true);
	}

	/** The board's own drag of its selection. */
	board(canvas: CanvasLike, drag: SelectionDragLike | undefined): SelectionDragLike | undefined {
		if (!drag) return drag;
		const ids = [...canvas.selection].flatMap((it) => {
			const n = canvas.nodes.get((it as { id: string }).id);
			if (!n) return [];
			if (nodeType(n) !== "group") return [n.id];
			// A group takes along the cards on it.
			return [...canvas.nodes.values()].filter((c) => c !== n && c.x >= n.x && c.y >= n.y && c.x + c.width <= n.x + n.width && c.y + c.height <= n.y + n.height).map((c) => c.id);
		});
		const what: Carried = { canvas, ids };
		return {
			...drag,
			move: (e: PointerEvent) => {
				if (!this.over(what, e.clientX, e.clientY)) drag.move?.(e);
			},
			end: (e: PointerEvent) => (this.drop(e.clientX, e.clientY) ? drag.cancel?.() : drag.end?.(e)),
			cancel: () => {
				this.clear();
				drag.cancel?.();
			},
			cleanup: () => {
				drag.cleanup?.();
				// (The core cleans up before it ends the gesture.)
				window.setTimeout(() => this.what === what && this.clear(), 0);
			},
		};
	}

	/** Hooks for every view, until the module is off. */
	install(): void {
		const { ctx } = this;
		Object.assign(cardCarryHost, {
			begin: (what: Carried, start: CarryStart) => this.begin(what, start),
			over: (what: Carried, x: number, y: number) => this.over(what, x, y),
			drop: (x: number, y: number) => this.drop(x, y),
			clear: () => this.clear(),
		});
		ctx.register(() => {
			this.stop?.();
			this.clear();
			Object.assign(cardCarryHost, { begin: null, over: null, drop: null, clear: () => {} });
		});
		const patched = new WeakSet<object>();
		const carry = this;
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike;
			if (patched.has(proto) || typeof proto.handleSelectionDrag !== "function") return;
			patched.add(proto);
			ctx.patch("canvas.handleSelectionDrag", proto as CanvasLike & Required<Pick<CanvasLike, "handleSelectionDrag">>, {
				handleSelectionDrag: (next) =>
					function (this: CanvasLike, evt: PointerEvent, clickEl: HTMLElement, node?) {
						const drag = next.call(this, evt, clickEl, node);
						return carry.board(this, drag);
					},
			});
		});
	}
}
