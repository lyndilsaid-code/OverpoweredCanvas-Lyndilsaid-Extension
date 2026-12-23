export const id = "paper-big-map-perf";
export const bug = "Infinite paper with a map of 5,000 cards: drawing stays fast and a quote with 150 sub-outlines dropped into the map does not freeze it (23 Dec: seconds of freeze from the 5th big quote on)";

export async function run(page, h) {
	// A map of 5,000 cards (4 children each), laid out in rows.
	const cards = [];
	const edges = [];
	for (let i = 0; i < 5000; i++) {
		cards.push({ id: `c${i}`, text: `card ${i}`, x: (i % 100) * 180, y: Math.floor(i / 100) * 90, width: 150, height: 60 });
		if (i) edges.push({ id: `e${i}`, fromNode: `c${Math.floor((i - 1) / 4)}`, fromSide: "right", toNode: `c${i}`, toSide: "left" });
	}
	await h.board(cards.slice(0, 1), { cx: 0, cy: 0, z: 1 });
	const opened = await page.evaluate(async ({ cards, edges }) => {
		const t = performance.now();
		window.canvasRef.importData({ nodes: cards.slice(1), edges });
		window.paper.boardChanged();
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return performance.now() - t;
	}, { cards, edges });
	// A quote with 150 sub-outlines (3 levels), dropped as a child of a card.
	const item = { text: "Quote", children: Array.from({ length: 10 }, (_, i) => ({ text: `part ${i}`, children: Array.from({ length: 14 }, (_, j) => ({ text: `line ${i}.${j}`, children: [] })) })) };
	const dropMs = await page.evaluate(async (item) => {
		const t = performance.now();
		const spot = window.paper.spotAt(600 + 30, 400 + 30);
		const ok = spot?.drop([item]) ?? false;
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return ok ? performance.now() - t : -1;
	}, item);
	if (dropMs < 0) return "the quote was not dropped";
	const made = await page.evaluate(() => [...window.nodes.keys()].filter((k) => k.startsWith("blk")).length);
	if (made !== 151) return `the quote made ${made} cards, not 151`;
	// Moving around afterwards: frames stay short.
	const worst = await page.evaluate(async () => {
		let worst = 0;
		for (let i = 0; i < 20; i++) {
			const t = performance.now();
			window.paper.boardChanged();
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			worst = Math.max(worst, performance.now() - t);
		}
		return worst;
	});
	console.log(`      5,000 cards read and drawn in ${Math.round(opened)} ms, quote of 151 cards dropped in ${Math.round(dropMs)} ms, worst redraw ${Math.round(worst)} ms`);
	if (opened > 3000) return `reading 5,000 cards took ${Math.round(opened)} ms`;
	if (dropMs > 1500) return `dropping the quote took ${Math.round(dropMs)} ms`;
	if (worst > 600) return `a redraw took ${Math.round(worst)} ms`;
}
