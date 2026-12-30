// Geometry of the column view (pure, unit-tested).

/** Zoom and pan of the column view: screen = (x, y) + zoom × layout point. */
export interface View {
	zoom: number;
	x: number;
	y: number;
}

/**
 * Left edge of each column: the next column starts after the card it continues from (its width
 * is `reach`), so with cards of different sizes the children still sit right beside their parent.
 */
export function columnPositions(reaches: number[], gap: number): number[] {
	const out: number[] = [];
	let x = 0;
	for (const reach of reaches) {
		out.push(x);
		x += reach + gap;
	}
	return out;
}

/**
 * How far each column may draw, from its own start: up to where the next column starts (cards
 * wider than the card the next column continues from are cut there, so nothing of an earlier
 * column shows behind a later one). The last column is never cut (null).
 */
export function columnClips(starts: number[], space = 0): (number | null)[] {
	return starts.map((x, i) => (i + 1 < starts.length ? Math.max(0, starts[i + 1]! - x - space) : null));
}

/** The view at `zoom` with the middle of the layout in the middle of the screen. */
export function keepZoom(zoom: number, size: { width: number; height: number }): View {
	return { zoom, x: (size.width / 2) * (1 - zoom), y: (size.height / 2) * (1 - zoom) };
}

/** The view zoomed to `zoom`, keeping what is under the screen point `at` where it is. */
export function zoomAround(view: View, zoom: number, at: { x: number; y: number }): View {
	const lx = (at.x - view.x) / view.zoom;
	const ly = (at.y - view.y) / view.zoom;
	return { zoom, x: at.x - zoom * lx, y: at.y - zoom * ly };
}

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The view that shows the whole of `box` (layout points), its middle in the middle, at `most` zoom at most and `least` at least. */
export function fitBox(box: Box, size: { width: number; height: number }, most: number, least: number, margin: number): View {
	const room = (len: number, of: number) => Math.max(40, len - 2 * margin) / Math.max(1, of);
	const zoom = Math.max(least, Math.min(most, room(size.width, box.w), room(size.height, box.h)));
	return { zoom, x: size.width / 2 - (box.x + box.w / 2) * zoom, y: size.height / 2 - (box.y + box.h / 2) * zoom };
}
