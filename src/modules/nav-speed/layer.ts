/**
 * Navigation speed: the event layer. It sits in front of a board (the canvas wrapper, which holds
 * the core's board and our overlays) and speeds up what the views do with the wheel and the
 * fingers, by handing them the same events with bigger moves:
 * - wheel and trackpad (pan and Ctrl/Cmd zoom): the deltas times the speed; over something that
 *   scrolls on its own (a card's text, a list) the native scroll stays and the rest is added;
 * - two fingers (pinch and pan): fake finger positions (see `pinchFake`);
 * - one finger on the empty board: moves the speed times as far.
 * At speed 1 nothing is touched. The mouse and the pen are never changed.
 */

import { panFake, pinchFake, type Pt } from "./gain";

/** The speed now (1 while the module is off): `k` for panning and scrolling, `z` for zooming. */
export const navSpeed = { k: 1, z: 1 };

/** For other modules: the bar chip (mounted while the module is on) and the layer. */
export const navSpeedHost: {
	mountChip: ((parent: HTMLElement, cls?: string) => HTMLElement) | null;
	attach: ((el: HTMLElement, opts?: { pointers?: boolean }) => () => void) | null;
} = { mountChip: null, attach: null };

/** Events we made: they pass through the layer untouched. */
const ours = new WeakSet<Event>();

const SCROLLS = /(auto|scroll|overlay)/;

/** The element between `from` and `stop` that would scroll with this wheel, if any. */
function scroller(from: EventTarget | null, stop: HTMLElement, dx: number, dy: number): HTMLElement | null {
	for (let el = from instanceof Element ? from : null; el && el !== stop; el = el.parentElement) {
		if (!(el instanceof HTMLElement)) continue;
		const style = el.win.getComputedStyle(el);
		if (dy && SCROLLS.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
			if ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return el;
		}
		if (dx && SCROLLS.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) {
			if ((dx < 0 && el.scrollLeft !== 0) || (dx > 0 && Math.abs(el.scrollLeft) + el.clientWidth < el.scrollWidth - 1)) return el;
		}
	}
	return null;
}

const LINE = 16;

function onWheel(this: HTMLElement, e: WheelEvent): void {
	const zoom = e.ctrlKey || e.metaKey;
	const k = zoom ? navSpeed.z : navSpeed.k;
	if (ours.has(e) || k === 1) return;
	if (!zoom) {
		const own = scroller(e.target, this, e.deltaX, e.deltaY);
		if (own) {
			const unit = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? own.clientHeight : 1;
			own.scrollBy({ left: e.deltaX * unit * (k - 1), top: e.deltaY * unit * (k - 1) });
			return;
		}
	}
	const target = e.target;
	if (!target) return;
	e.stopImmediatePropagation();
	const faster = new WheelEvent("wheel", {
		deltaX: e.deltaX * k,
		deltaY: e.deltaY * k,
		deltaZ: e.deltaZ,
		deltaMode: e.deltaMode,
		clientX: e.clientX,
		clientY: e.clientY,
		screenX: e.screenX,
		screenY: e.screenY,
		ctrlKey: e.ctrlKey,
		metaKey: e.metaKey,
		shiftKey: e.shiftKey,
		altKey: e.altKey,
		buttons: e.buttons,
		bubbles: true,
		cancelable: true,
		composed: true,
		view: e.view,
	});
	ours.add(faster);
	target.dispatchEvent(faster);
	if (faster.defaultPrevented) e.preventDefault();
}

interface Finger {
	real: Pt;
	fake: Pt;
	/** Where the current part of the gesture started (real and as the views saw it). */
	real0: Pt;
	fake0: Pt;
	/** One finger on the empty board pans faster. */
	board: boolean;
	/** Where the views were last told this finger is, and what it pressed. */
	sent: Pt;
	target: EventTarget | null;
	primary: boolean;
}

/** The core board's own background, where one finger pans. */
const onBoard = (t: EventTarget | null) => t instanceof Element && (t.closest(".canvas-background") !== null || t.classList.contains("canvas-wrapper") || t.classList.contains("canvas"));

/** Fingers on one board. */
class Fingers {
	private fingers = new Map<number, Finger>();
	/** The speed of this gesture (read when it starts, so a change never jumps). */
	private k = 1;
	/** The zoom speed of this gesture (pinches). */
	private z = 1;

	constructor(private el: HTMLElement) {}

	private rebase(): void {
		for (const f of this.fingers.values()) {
			f.real0 = f.real;
			f.fake0 = f.fake;
		}
	}

	down = (e: PointerEvent): void => {
		if (e.pointerType !== "touch" || ours.has(e)) return;
		// A first finger starts a new gesture: fingers whose release was lost are dropped.
		if (e.isPrimary) {
			this.fingers.clear();
			this.k = navSpeed.k;
			this.z = navSpeed.z;
		}
		if (!this.el.contains(e.target as Node)) return;
		const at = { x: e.clientX, y: e.clientY };
		this.fingers.set(e.pointerId, { real: at, fake: at, real0: at, fake0: at, board: onBoard(e.target), sent: at, target: e.target, primary: e.isPrimary });
		this.rebase();
	};

	private place(id: number): Pt | null {
		const f = this.fingers.get(id);
		if (!f) return null;
		const ids = [...this.fingers.keys()];
		if (ids.length >= 2 && (id === ids[0] || id === ids[1])) {
			const a = this.fingers.get(ids[0]!)!;
			const b = this.fingers.get(ids[1]!)!;
			const [fa, fb] = pinchFake(a.real0, b.real0, a.fake0, b.fake0, a.real, b.real, this.z);
			a.fake = fa;
			b.fake = fb;
		} else f.fake = panFake(f.real0, f.fake0, f.real, ids.length === 1 && f.board ? this.k : 1);
		return f.fake;
	}

	private changed(f: Finger): boolean {
		return Math.abs(f.fake.x - f.real.x) > 0.01 || Math.abs(f.fake.y - f.real.y) > 0.01;
	}

	move = (e: PointerEvent): void => {
		if (e.pointerType !== "touch" || ours.has(e)) return;
		const f = this.fingers.get(e.pointerId);
		if (!f) return;
		const fromX = f.fake.x;
		const fromY = f.fake.y;
		f.real = { x: e.clientX, y: e.clientY };
		const at = this.place(e.pointerId);
		if (!at || (this.k === 1 && this.z === 1 && !this.changed(f))) return;
		this.resend(e, at, at.x - fromX, at.y - fromY);
		f.sent = at;
		// In a pinch the other finger's place changed too (the spread and middle are worked out
		// from both): the views hear it now. Told only when it moved itself, they saw its old place
		// against this one's new place, and the view jumped sideways instead of zooming (5 Dec).
		const ids = [...this.fingers.keys()];
		if (ids.length < 2 || (e.pointerId !== ids[0] && e.pointerId !== ids[1])) return;
		const otherId = e.pointerId === ids[0] ? ids[1]! : ids[0]!;
		const o = this.fingers.get(otherId)!;
		if (Math.abs(o.fake.x - o.sent.x) < 0.5 && Math.abs(o.fake.y - o.sent.y) < 0.5) return;
		const mx = o.fake.x - o.sent.x;
		const my = o.fake.y - o.sent.y;
		o.sent = o.fake;
		this.resend(e, o.fake, mx, my, { id: otherId, primary: o.primary, target: o.target });
	};

	up = (e: PointerEvent): void => {
		if (e.pointerType !== "touch" || ours.has(e)) return;
		const f = this.fingers.get(e.pointerId);
		if (!f) return;
		f.real = { x: e.clientX, y: e.clientY };
		// A cancel passes as it is: where it happened means nothing, and the palm guard's own
		// cancel must reach the views unchanged (a copy of it would be taken for the palm's).
		const at = e.type !== "pointercancel" && this.changed(f) ? f.fake : null;
		this.fingers.delete(e.pointerId);
		this.rebase();
		if (at) this.resend(e, at, 0, 0);
	};

	/** Hands the views the event with the finger at `at` instead. */
	private resend(e: PointerEvent, at: Pt, mx: number, my: number, as?: { id: number; primary: boolean; target: EventTarget | null }): void {
		const target = as ? as.target : e.target;
		if (!target) return;
		if (!as) e.stopImmediatePropagation();
		const copy = new PointerEvent(e.type, {
			pointerId: as ? as.id : e.pointerId,
			pointerType: e.pointerType,
			isPrimary: as ? as.primary : e.isPrimary,
			width: e.width,
			height: e.height,
			pressure: e.pressure,
			tangentialPressure: e.tangentialPressure,
			tiltX: e.tiltX,
			tiltY: e.tiltY,
			twist: e.twist,
			button: e.button,
			buttons: e.buttons,
			clientX: at.x,
			clientY: at.y,
			screenX: e.screenX + at.x - e.clientX,
			screenY: e.screenY + at.y - e.clientY,
			movementX: mx,
			movementY: my,
			ctrlKey: e.ctrlKey,
			shiftKey: e.shiftKey,
			altKey: e.altKey,
			metaKey: e.metaKey,
			relatedTarget: e.relatedTarget,
			bubbles: true,
			cancelable: true,
			composed: true,
			view: e.view,
		});
		// Views that read the coalesced moves (the pen, the lasso) get this one.
		Object.defineProperty(copy, "getCoalescedEvents", { value: () => [copy] });
		ours.add(copy);
		// A view that captured the finger gets it where the capture sends it.
		const to = as && target instanceof Element && target.isConnected ? target : as ? this.el : target;
		to.dispatchEvent(copy);
		if (copy.defaultPrevented) e.preventDefault();
	}
}

/** Puts the layer in front of `el` until the returned function runs. */
export function attachSpeed(el: HTMLElement, opts: { pointers?: boolean } = {}): () => void {
	el.addEventListener("wheel", onWheel, { capture: true, passive: false });
	if (opts.pointers === false) return () => el.removeEventListener("wheel", onWheel, { capture: true });
	const win = el.win;
	const fingers = new Fingers(el);
	win.addEventListener("pointerdown", fingers.down, true);
	win.addEventListener("pointermove", fingers.move, true);
	win.addEventListener("pointerup", fingers.up, true);
	win.addEventListener("pointercancel", fingers.up, true);
	return () => {
		el.removeEventListener("wheel", onWheel, { capture: true });
		win.removeEventListener("pointerdown", fingers.down, true);
		win.removeEventListener("pointermove", fingers.move, true);
		win.removeEventListener("pointerup", fingers.up, true);
		win.removeEventListener("pointercancel", fingers.up, true);
	};
}
