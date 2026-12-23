export const id = "paper-pinch-frames";
export const bug = "Infinite paper, zooming a map of ~220 cards (23 Dec, 2nd report of small slowdowns): no frame measures text word by word (the real cards' lines are read only once the pinch stops) or lays the page out a second time after moving the cards";
export async function run(page, h) {
	const cards = [];
	const edges = [];
	const words = "calcoli renali ==ipertrofia prostatica== con ristagno di urine sono delle pietre che si formano in ==diversi distretti== nella cistifellea".split(" ");
	for (let i = 0; i < 217; i++) {
		const n = 4 + (i % 9) * 3;
		const text = Array.from({ length: n }, (_, k) => words[(i + k) % words.length]).join(" ");
		cards.push({ id: `c${i}`, text, x: (i % 15) * 420, y: Math.floor(i / 15) * 260, width: 360, height: 120 + (i % 5) * 40 });
		if (i && i < 151) edges.push({ id: `e${i}`, fromNode: `c${Math.floor((i - 1) / 3)}`, fromSide: "right", toNode: `c${i}`, toSide: "left" });
	}
	await h.board(cards.slice(0, 1), { cx: 3000, cy: 1800, z: 0.06 });
	const r = await page.evaluate(async ({ cards, edges }) => {
		window.canvasRef.importData({ nodes: cards.slice(1), edges });
		window.paper.boardChanged();
		await new Promise((r) => setTimeout(r, 500));
		// Count layout reads made while a frame is drawn.
		let inDraw = false;
		const counts = { rects: 0, words: 0, frames: 0 };
		const gbcr = Element.prototype.getBoundingClientRect;
		Element.prototype.getBoundingClientRect = function () {
			if (inDraw) counts.rects++;
			return gbcr.call(this);
		};
		const gcr = Range.prototype.getClientRects;
		Range.prototype.getClientRects = function () {
			if (inDraw) counts.words++;
			return gcr.call(this);
		};
		const draw = window.paper.draw.bind(window.paper);
		window.paper.draw = () => {
			inDraw = true;
			counts.frames++;
			try {
				draw();
			} finally {
				inDraw = false;
			}
		};
		const frame = () => new Promise((r) => requestAnimationFrame(r));
		for (const [from, to] of [[0.06, 0.6], [0.6, 3], [3, 0.06]]) {
			for (let i = 1; i <= 30; i++) {
				const z = from * (to / from) ** (i / 30);
				window.paper.zoomAt(z / window.paper.cam.z, 600, 400);
				await frame();
			}
		}
		const during = { ...counts };
		// Stopped: the lines are read a moment later.
		window.paper.setCamera({ cx: 3000, cy: 1800, z: 0.3 });
		await frame();
		await new Promise((r) => setTimeout(r, 2500));
		const layer = window.paper.cardLayer;
		const shown = [...layer.places.keys()];
		const read = shown.filter((id) => layer.linesOf(id)).length;
		Element.prototype.getBoundingClientRect = gbcr;
		Range.prototype.getClientRects = gcr;
		return { during, shown: shown.length, read };
	}, { cards, edges });
	if (r.during.words > 0) return `frames measured text word by word ${r.during.words} times while zooming (${r.during.frames} frames)`;
	if (r.during.rects > r.during.frames) return `frames laid the page out again after moving the cards: ${r.during.rects} reads in ${r.during.frames} frames`;
	if (!r.shown || r.read < r.shown) return `once the zoom stopped, the real cards' lines should be read: ${r.read} of ${r.shown}`;
}
