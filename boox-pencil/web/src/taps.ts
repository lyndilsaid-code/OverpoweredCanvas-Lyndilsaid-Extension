/**
 * Buttons answer at the first tap. Android drops a tap when the pen slides a little on the glass, or
 * when the button was drawn again under it (a panel that closes): the tap is then given back here.
 * A pressed button turns black at once, before what it does is drawn: an e-ink screen is slow.
 */
const TAPPABLE = "button, .clickable-icon, .menu-item, .canvas-control-item, .canvas-card-menu-button, .app-item-main, .modal-close-button, .opc-ink-pen, .opc-ink-swatch, [role=button]";
/** A tap may slide this far (CSS pixels) and last this long (ms). */
const SLIDE = 22;
const LONG = 450;
/** Android's own click comes well within this. */
const WAIT = 70;

const scrolled = (el: Element | null): number => {
	let sum = 0;
	for (let e = el; e; e = e.parentElement) sum += e.scrollTop + e.scrollLeft;
	return sum;
};
const nameOf = (el: HTMLElement): string => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40);

export function startTaps(note: (text: string) => void): void {
	let tap: { el: HTMLElement; x: number; y: number; at: number; id: number; scroll: number; far: boolean } | null = null;
	const find = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.<HTMLElement>(TAPPABLE) ?? null;
	const lift = (el: HTMLElement) => window.setTimeout(() => el.removeClass("is-pressed"), 120);
	window.addEventListener("pointerdown", (e) => {
		if (tap) lift(tap.el);
		const el = e.isPrimary && e.button === 0 ? find(e.target) : null;
		tap = el && { el, x: e.clientX, y: e.clientY, at: performance.now(), id: e.pointerId, scroll: scrolled(el), far: false };
		el?.addClass("is-pressed");
	}, true);
	window.addEventListener("pointermove", (e) => {
		if (tap?.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > SLIDE) tap.far = true;
	}, true);
	const over = (e: PointerEvent) => {
		const t = tap;
		if (!t || t.id !== e.pointerId) return;
		lift(t.el);
		if (t.far || performance.now() - t.at > LONG) {
			tap = null;
			return;
		}
		window.setTimeout(() => {
			// Answered by Android, or a new tap has begun.
			if (tap !== t) return;
			tap = null;
			if (t.el.isConnected && scrolled(t.el) !== t.scroll) return;
			const el = t.el.isConnected ? t.el : find(document.elementFromPoint(t.x, t.y));
			if (!el || (el as HTMLButtonElement).disabled) return;
			note(`tocco perso da Android, ripreso: ${nameOf(el)}`);
			el.click();
		}, WAIT);
	};
	window.addEventListener("pointerup", over, true);
	window.addEventListener("pointercancel", over, true);
	window.addEventListener("click", (e) => {
		if (!tap || !e.isTrusted || !find(e.target)) return;
		const ms = Math.round(performance.now() - tap.at);
		if (ms > 400) note(`pulsante lento: ${nameOf(tap.el)}, ${ms} ms`);
		tap = null;
	}, true);
}
