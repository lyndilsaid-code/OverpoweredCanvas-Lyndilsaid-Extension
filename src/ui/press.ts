/**
 * A tile that opens on a tap or click and shows its menu on a long press (finger or pen) or a
 * right click. Moving the finger cancels the long press, so a tile list still scrolls.
 */
export function pressable(el: HTMLElement, open: (e?: MouseEvent) => void, menu: (x: number, y: number) => void, holdMs = 550): void {
	let timer = 0;
	let held = false;
	let start = { x: 0, y: 0 };
	el.addEventListener("pointerdown", (e) => {
		held = false;
		start = { x: e.clientX, y: e.clientY };
		if (e.pointerType === "mouse") return;
		window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			held = true;
			menu(start.x, start.y);
		}, holdMs);
	});
	el.addEventListener("pointermove", (e) => {
		if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) window.clearTimeout(timer);
	});
	el.addEventListener("pointerup", () => window.clearTimeout(timer));
	el.addEventListener("pointercancel", () => window.clearTimeout(timer));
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
