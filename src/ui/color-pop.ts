/**
 * A color choice that always opens on a tablet.
 *
 * Opening the system's color picker from a hidden `<input type=color>` with `input.click()` only
 * works while the browser still counts the press as the user's own. On iPad a menu item runs after
 * the menu has closed, so the picker sometimes never opened (15 Dec). This shows a small panel
 * with a visible color square: tapping it is the user's own press and always opens the picker.
 * On a computer the picker opens at once as before.
 */
export function openColorPop(
	anchor: HTMLElement,
	at: { x: number; y: number },
	current: string | undefined,
	label: string,
	done: (hex: string) => void,
): void {
	const doc = anchor.doc;
	const win = anchor.win;
	doc.querySelectorAll(".opc-color-pop").forEach((el) => el.remove());
	const pop = doc.body.createDiv({ cls: "opc-color-pop" });
	const input = pop.createEl("input", { type: "color", cls: "opc-color-pop-input" });
	input.value = current && /^#[0-9a-f]{6}$/i.test(current) ? current : "#4dabf7";
	pop.createDiv({ cls: "opc-color-pop-label", text: label });
	const w = 240;
	const h = 64;
	pop.setCssStyles({
		left: `${Math.max(8, Math.min(at.x, win.innerWidth - w - 8))}px`,
		top: `${Math.max(8, Math.min(at.y, win.innerHeight - h - 8))}px`,
	});
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		pop.remove();
		doc.removeEventListener("pointerdown", outside, true);
	};
	const outside = (e: PointerEvent) => {
		if (!pop.contains(e.target as Node)) close();
	};
	input.addEventListener("change", () => {
		const hex = input.value.toLowerCase();
		close();
		if (/^#[0-9a-f]{6}$/.test(hex)) done(hex);
	});
	// Not at once: the press that chose the menu item is still going on.
	win.setTimeout(() => {
		if (!closed) doc.addEventListener("pointerdown", outside, true);
	}, 50);
	try {
		input.click();
	} catch {
		/* the panel stays: a tap on the square opens the picker */
	}
}
