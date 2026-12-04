/**
 * A tile that opens on a tap or click and shows its menu on a long press (finger or pen) or a
 * right click. Moving the finger cancels the long press, so a tile list still scrolls.
 *
 * With `drag`, a tile can also be dragged: the mouse drags at once, a finger or the pen after a
 * long press (then the menu waits for the release: hold and let go for the menu, hold and move to
 * drag).
 */
export interface PressDrag {
	start(x: number, y: number): void;
	move(x: number, y: number): void;
	end(x: number, y: number, cancelled: boolean): void;
}

const SLOP = 8;

export function pressable(el: HTMLElement, open: (e?: MouseEvent) => void, menu: (x: number, y: number) => void, holdMs = 550, drag?: PressDrag): void {
	let timer = 0;
	let held = false;
	let down = false;
	let dragging = false;
	let pointer = -1;
	let kind = "";
	let start = { x: 0, y: 0 };
	const reset = () => {
		window.clearTimeout(timer);
		down = false;
		el.removeClass("is-held");
	};
	el.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		held = false;
		dragging = false;
		down = true;
		pointer = e.pointerId;
		kind = e.pointerType;
		start = { x: e.clientX, y: e.clientY };
		if (e.pointerType === "mouse") return;
		window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			held = true;
			if (!drag) return menu(start.x, start.y);
			el.addClass("is-held");
		}, holdMs);
	});
	el.addEventListener("pointermove", (e) => {
		if (!down || e.pointerId !== pointer) return;
		const far = Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP;
		if (dragging) return drag?.move(e.clientX, e.clientY);
		if (!far) return;
		if (drag && (kind === "mouse" || held)) {
			dragging = true;
			held = true;
			el.removeClass("is-held");
			try {
				el.setPointerCapture(e.pointerId);
			} catch {
				// The pointer is gone already.
			}
			drag.start(start.x, start.y);
			drag.move(e.clientX, e.clientY);
			return;
		}
		window.clearTimeout(timer);
	});
	// While a finger holds the tile, the list must not scroll under it.
	el.addEventListener(
		"touchmove",
		(e) => {
			if (drag && down && held) e.preventDefault();
		},
		{ passive: false },
	);
	const finish = (e: PointerEvent, cancelled: boolean) => {
		if (!down || e.pointerId !== pointer) return;
		const wasDragging = dragging;
		const menuNow = !!drag && held && !dragging && !cancelled;
		reset();
		dragging = false;
		if (wasDragging) drag?.end(e.clientX, e.clientY, cancelled);
		else if (menuNow) menu(start.x, start.y);
	};
	el.addEventListener("pointerup", (e) => finish(e, false));
	el.addEventListener("pointercancel", (e) => finish(e, true));
	el.addEventListener("click", (e) => {
		if (held) return;
		open(e);
	});
	el.addEventListener("contextmenu", (e) => {
		e.preventDefault();
		window.clearTimeout(timer);
		if (!held) menu(e.clientX, e.clientY);
		held = true;
	});
}
