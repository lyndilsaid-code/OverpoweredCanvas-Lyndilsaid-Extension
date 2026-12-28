/**
 * Palm rejection for the pen tools (drawing, highlighter, text color) on tablets, with or
 * without the system's handwriting input (iPadOS Scribble):
 *
 * - Pen contacts are claimed from the system: `touchstart` / `touchmove` of a stylus over the
 *   tool's overlay are `preventDefault`ed, so the system neither turns pen writing into text in a
 *   nearby text field nor scrolls, selects or opens a loupe. Pointer events still arrive.
 * - While a pen is down (and just after), every touch over the overlay is a palm: refused, and
 *   its touch events are `preventDefault`ed too.
 * - Touches let through to the view before the pen came (fingers move the view with palm
 *   navigation) are palms once the pen lands while they are still down: their gesture is
 *   cancelled (a `pointercancel` the view's own handlers see, so a resting palm can't pan, drag a
 *   selection box or open a long-press menu under the pen), their later events are swallowed, and
 *   the view goes back to where it was when the first of them touched.
 * - A touch that lands just after the pen lifted (the hand resting between two words), or as large as
 *   a palm, waits: nothing hears of it until it acts like a finger (two of them moving apart or
 *   together, one that goes some way once the pen has rested, or a short tap). Then it goes to the view from where
 *   it is. A palm never does, and nothing moves or is drawn under the hand (28 Dec).
 * - A very large contact is a palm once a pen has been seen (where fingers draw).
 * - Text fields that have the focus lose it when the pen lands (nothing to write into).
 */

import { logTrace } from "../core/log";

/** A pen keeps fingers out for this long after its last event (moving or hovering). */
export const PEN_GRACE_MS = 800;
/** A touch that lands this soon after the pen was last used waits until it acts like a finger. */
export const HOLD_MS = 1000;
/** A palm-sized one waits this long after it. */
export const HOLD_LARGE_MS = 3000;
/** One waiting finger is let through once it went this far (px)... */
const HOLD_TRAVEL = 24;
/** ...and the pen has rested this long: near where it wrote (the hand slides along), or far from it. */
const HOLD_NEAR_MS = 800;
const HOLD_FAR_MS = 250;
/** Where the writing hand rests, seen from the pen's last place (px). */
const HAND = 420;
/** A small touch this short (ms) that stayed in place is a finger's tap (on a link, on a mark). */
const HOLD_TAP_MS = 250;
/** Two waiting fingers are a pinch once the distance between them changed this much (px). */
const HOLD_PINCH = 14;
/** A pen pressed but silent this long lost its release (it happens on tablets): it no longer counts. */
export const PEN_STALE_MS = 3000;
/** A contact this large (CSS px, either side) is a palm, not a finger (once a pen was seen). */
export const PALM_SIZE = 64;
/** A long-press menu opened this soon after a palm's gesture was cancelled is its own: dropped. */
const MENU_GUARD_MS = 400;

export interface ViewState {
	/** The view's position and zoom now. */
	get(): unknown;
	/** Puts the view back. */
	set(state: unknown): void;
}

/**
 * The cancels this guard sends itself. They must reach the views; every other event of a palm
 * goes nowhere, trusted or not: the navigation speed layer hands the views copies of real touch
 * events (untrusted), and a palm's copies must be swallowed like the palm itself (0.50.1: a palm
 * resting while the pen drew scrolled the board when the speed was not ×1).
 */
const ownCancels = new WeakSet<Event>();

interface Passed {
	x: number;
	y: number;
	view: unknown;
}

/** Presses sent on by the guard itself (a waiting touch that turned out to be a finger). */
const released = new WeakSet<Event>();

/** A touch that waits: nothing knows of it yet. */
interface Held {
	id: number;
	primary: boolean;
	large: boolean;
	width: number;
	height: number;
	target: EventTarget;
	at: number;
	/** The pen had rested this long (ms) when it landed. */
	rested: number;
	/** Where it landed, and where it is. */
	x0: number;
	y0: number;
	x: number;
	y: number;
}

export class PalmGuard {
	/** A pen was used on this surface. */
	penSeen = false;
	private penUntil = 0;
	/** When the pen last sent anything. */
	private penLast = 0;
	private penDown = new Set<number>();
	/** Touches let through to the view (fingers moving it), with the view when they touched. */
	private readonly passed = new Map<number, Passed>();
	/** Touches found to be palms: their events are swallowed until they end. */
	private readonly palms = new Set<number>();
	/** Touches that wait (see HOLD_MS), by id. */
	private readonly held = new Map<number, Held>();
	/** Where the pen was last. */
	private penAt = { x: 0, y: 0 };
	private menuGuardUntil = 0;
	/** Fingers move and zoom the view now (palm navigation, or a view where they always do). */
	fingersMove: () => boolean = () => !this.hoverKeepsOut;
	private readonly win: Window;

	constructor(
		private readonly overlay: HTMLElement,
		private readonly view?: ViewState,
		/**
		 * A hovering pen (one held near the screen, not touching it) keeps fingers out too. Views
		 * where fingers always move and zoom turn it off: the hand holding the pen near the screen
		 * would block every pinch (the Infinite paper, 0.55.0).
		 */
		private readonly hoverKeepsOut = true,
		/** The guard works here now (a view that has it all the time, but only sometimes a pen that draws, and bars of its own). */
		private readonly on: (target: EventTarget | null) => boolean = () => true,
	) {
		this.win = overlay.win;
		overlay.addEventListener("touchstart", this.onTouch, { passive: false });
		overlay.addEventListener("touchmove", this.onTouch, { passive: false });
		this.win.addEventListener("pointermove", this.onWinPointer, true);
		this.win.addEventListener("pointerup", this.onWinPointer, true);
		this.win.addEventListener("pointercancel", this.onWinPointer, true);
		this.win.addEventListener("contextmenu", this.onMenu, true);
	}

	destroy(): void {
		this.overlay.removeEventListener("touchstart", this.onTouch);
		this.overlay.removeEventListener("touchmove", this.onTouch);
		this.win.removeEventListener("pointermove", this.onWinPointer, true);
		this.win.removeEventListener("pointerup", this.onWinPointer, true);
		this.win.removeEventListener("pointercancel", this.onWinPointer, true);
		this.win.removeEventListener("contextmenu", this.onMenu, true);
	}

	/** A pen is in use now (pressed or moving, even hovering). */
	private penActive(): boolean {
		return (this.penDown.size > 0 && Date.now() - this.penLast < PEN_STALE_MS) || Date.now() < this.penUntil;
	}

	/**
	 * Call first in the overlay's pointerdown. Returns true when the press is a palm: it was
	 * refused (default prevented, propagation stopped) and must be ignored.
	 */
	down(evt: PointerEvent): boolean {
		if (released.has(evt) || !this.on(evt.target)) return false;
		if (evt.pointerType === "pen") {
			this.penAt = { x: evt.clientX, y: evt.clientY };
			this.penSeen = true;
			this.penLast = Date.now();
			this.penUntil = this.penLast + PEN_GRACE_MS;
			this.penDown.add(evt.pointerId);
			this.penLanded();
			blurTextFields(this.overlay.doc);
			return false;
		}
		if (evt.pointerType !== "touch") return false;
		// Where fingers move and zoom the view, a thumb is as large as a palm (104 to 125 px on the
		// tester's iPad): size alone refused it, and the pinch's other finger panned alone (5 Dec).
		const large = !this.fingersMove() && this.penSeen && (evt.width > PALM_SIZE || evt.height > PALM_SIZE);
		if (this.penActive() || large) {
			logTrace("pen tools: finger", `#${evt.pointerId}`, "IGNORED as palm", large ? `(size ${Math.round(evt.width)}x${Math.round(evt.height)})` : `(pen ${Date.now() - this.penLast} ms ago${this.penDown.size ? ", pen down" : ""})`);
			this.palms.add(evt.pointerId);
			evt.preventDefault();
			evt.stopPropagation();
			return true;
		}
		return this.hold(evt);
	}

	/** A touch that may be the writing hand waits (see HOLD_MS). Returns true when it does. */
	private hold(evt: PointerEvent): boolean {
		if (!this.penSeen) return false;
		const rested = Date.now() - this.penLast;
		const large = evt.width > PALM_SIZE || evt.height > PALM_SIZE;
		// The pen has rested: a second finger is a pinch's (a thumb is as large as a palm).
		if ((this.passed.size && rested >= HOLD_FAR_MS) || (rested >= HOLD_MS && (!large || this.held.size))) {
			for (const h of [...this.held.values()]) this.release(h);
			return false;
		}
		if (rested >= HOLD_LARGE_MS && !this.fingersMove()) return false;
		this.held.set(evt.pointerId, { id: evt.pointerId, primary: evt.isPrimary, large, at: Date.now(), rested, width: evt.width, height: evt.height, target: evt.target ?? this.overlay, x0: evt.clientX, y0: evt.clientY, x: evt.clientX, y: evt.clientY });
		logTrace("pen tools: finger", `#${evt.pointerId}`, "waits", `(size ${Math.round(evt.width)}x${Math.round(evt.height)}, pen ${rested} ms ago)`);
		evt.preventDefault();
		evt.stopPropagation();
		return true;
	}

	/** A waiting touch moved: a finger, or still maybe the hand? */
	private judge(h: Held): void {
		const rested = Date.now() - this.penLast;
		// Two that move apart or together: a pinch, however soon after writing (5 Dec).
		for (const o of this.held.values()) {
			if (o === h || Math.abs(Math.hypot(h.x - o.x, h.y - o.y) - Math.hypot(h.x0 - o.x0, h.y0 - o.y0)) < HOLD_PINCH) continue;
			// The one that landed first goes first.
			for (const f of [...this.held.values()].filter((v) => v === h || v === o)) this.release(f);
			return;
		}
		if (Math.hypot(h.x - h.x0, h.y - h.y0) < HOLD_TRAVEL) return;
		const near = Math.hypot(h.x0 - this.penAt.x, h.y0 - this.penAt.y) < HAND;
		if (rested >= (h.large ? HOLD_LARGE_MS : near ? HOLD_NEAR_MS : HOLD_FAR_MS)) this.release(h);
	}

	/** It is a finger: it presses now, where it is. */
	private release(h: Held): void {
		if (!this.held.delete(h.id)) return;
		logTrace("pen tools: finger", `#${h.id}`, "goes on");
		const press = new PointerEvent("pointerdown", { pointerId: h.id, pointerType: "touch", isPrimary: h.primary, width: h.width, height: h.height, clientX: h.x, clientY: h.y, button: 0, buttons: 1, pressure: 0.5, bubbles: true, cancelable: true, composed: true });
		released.add(press);
		const at = h.target instanceof Node && h.target.isConnected ? h.target : this.overlay;
		at.dispatchEvent(press);
	}

	/** Call on the overlay's pointermove (pen hover keeps fingers out too). */
	move(evt: PointerEvent): void {
		if (evt.pointerType !== "pen") return;
		if (!this.hoverKeepsOut && !this.penDown.has(evt.pointerId)) return;
		this.penLast = Date.now();
		this.penAt = { x: evt.clientX, y: evt.clientY };
		this.penUntil = this.penLast + PEN_GRACE_MS;
	}

	/** Call on the overlay's pointerup / pointercancel. */
	up(evt: PointerEvent): void {
		if (evt.pointerType === "pen") {
			this.penDown.delete(evt.pointerId);
			// Touches are not refused from now on: a pinch made right after writing (the tester's came
			// 130 to 250 ms after) lost its first finger and the other one panned (5 Dec). They wait.
			if (this.penSeen) this.penLast = Date.now();
			this.penUntil = 0;
		}
	}

	/** A touch was let through to the view (it moves the view): remembered until it ends. */
	pass(evt: PointerEvent): void {
		if (evt.pointerType !== "touch") return;
		this.passed.set(evt.pointerId, { x: evt.clientX, y: evt.clientY, view: this.view?.get() });
	}

	/** The pen landed: touches still down are palms. */
	private penLanded(): void {
		// Those that wait were the hand: nothing ever knew of them.
		for (const id of this.held.keys()) this.palms.add(id);
		this.held.clear();
		if (!this.passed.size) return;
		const resting = [...this.passed];
		this.passed.clear();
		for (const [id] of resting) this.palms.add(id);
		this.menuGuardUntil = Date.now() + MENU_GUARD_MS;
		// The view's own gesture ends (the board's pan, long press, drag selection; another view's
		// drag): a cancel it handles like the system's own.
		for (const [id, p] of resting) {
			const cancel = new PointerEvent("pointercancel", { pointerId: id, pointerType: "touch", isPrimary: true, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true });
			ownCancels.add(cancel);
			this.overlay.dispatchEvent(cancel);
		}
		// Back to where the view was when the palm came down.
		const first = resting[0]?.[1];
		if (first?.view !== undefined && this.view) this.view.set(first.view);
	}

	private onTouch = (evt: TouchEvent) => {
		if (!this.on(evt.target)) return;
		const touches = Array.from(evt.changedTouches);
		const stylus = touches.some((t) => (t as Touch & { touchType?: string }).touchType === "stylus");
		if (stylus || ((this.penActive() || this.held.size > 0) && evt.cancelable)) evt.preventDefault();
	};

	/** Events of palms go nowhere, real ones and copies alike (our own cancel passes). */
	private onWinPointer = (evt: PointerEvent) => {
		if (evt.pointerType === "pen" && evt.type !== "pointermove") {
			this.penDown.delete(evt.pointerId);
			return;
		}
		if (ownCancels.has(evt)) return;
		const h = this.held.get(evt.pointerId);
		if (h) {
			const tap = evt.type === "pointerup" && this.held.size === 1 && !h.large && h.rested >= HOLD_FAR_MS && this.fingersMove() && Date.now() - h.at < HOLD_TAP_MS && Math.hypot(evt.clientX - h.x0, evt.clientY - h.y0) < 8;
			// The press goes first, then this release on its own way.
			if (tap) {
				this.release(h);
				this.passed.delete(h.id);
				return;
			}
			evt.preventDefault();
			evt.stopImmediatePropagation();
			if (evt.type !== "pointermove") return void this.held.delete(evt.pointerId);
			[h.x, h.y] = [evt.clientX, evt.clientY];
			return this.judge(h);
		}
		if (evt.type !== "pointermove") this.passed.delete(evt.pointerId);
		if (!this.palms.has(evt.pointerId)) return;
		if (evt.type !== "pointermove") this.palms.delete(evt.pointerId);
		evt.preventDefault();
		evt.stopImmediatePropagation();
	};

	private onMenu = (evt: MouseEvent) => {
		if (Date.now() > this.menuGuardUntil) return;
		evt.preventDefault();
		evt.stopImmediatePropagation();
	};
}

/** Takes the focus from a text field or editable text (the pen has nothing to write into). */
export function blurTextFields(doc: Document): void {
	const el = doc.activeElement as HTMLElement | null;
	if (!el || el === doc.body) return;
	if (el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(button|checkbox|radio|range|color|submit)$/i.test((el as HTMLInputElement).type))) el.blur();
}
