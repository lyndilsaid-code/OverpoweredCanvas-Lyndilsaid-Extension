/**
 * Drag a row by its handle, up or down (mouse, finger or pen): the row moves along while dragging,
 * and `done` gets the new order of the rows' keys when it is let go.
 */
export function dragToOrder(list: HTMLElement, done: (keys: string[]) => void): void {
	let drag: { row: HTMLElement; pointer: number; startKeys: string[] } | null = null;
	const keys = () => (Array.from(list.children) as HTMLElement[]).map((el) => el.dataset.key ?? "").filter(Boolean);
	list.addEventListener("pointerdown", (evt) => {
		const grip = (evt.target as HTMLElement | null)?.closest?.(".opc-bars-grip");
		const row = grip?.closest<HTMLElement>(".opc-bars-row");
		if (!grip || !row || (evt.pointerType === "mouse" && evt.button !== 0)) return;
		evt.preventDefault();
		drag = { row, pointer: evt.pointerId, startKeys: keys() };
		row.addClass("is-dragging");
		try {
			list.setPointerCapture(evt.pointerId);
		} catch {
			// The drag still works while the pointer stays over the list.
		}
	});
	list.addEventListener("pointermove", (evt) => {
		const d = drag;
		if (!d || evt.pointerId !== d.pointer) return;
		evt.preventDefault();
		// The row goes before the first row whose middle is below the pointer.
		const others = (Array.from(list.children) as HTMLElement[]).filter((el) => el !== d.row);
		const before = others.find((el) => {
			const r = el.getBoundingClientRect();
			return evt.clientY < r.top + r.height / 2;
		});
		if (before) {
			if (d.row.nextElementSibling !== before) list.insertBefore(d.row, before);
		} else if (list.lastElementChild !== d.row) list.appendChild(d.row);
	});
	const end = (evt: PointerEvent) => {
		const d = drag;
		if (!d || evt.pointerId !== d.pointer) return;
		drag = null;
		d.row.removeClass("is-dragging");
		const next = keys();
		if (next.join("\n") !== d.startKeys.join("\n")) done(next);
	};
	list.addEventListener("pointerup", end);
	list.addEventListener("pointercancel", end);
}
