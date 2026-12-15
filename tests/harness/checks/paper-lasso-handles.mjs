export const id = "paper-lasso-handles";
export const bug = "Board lasso over the paper took every press: a selected card's corners could not resize it (15 Dec 19:53)";
export async function run(page, h) {
	await h.board([{ id: "a", text: "Card", x: -100, y: -50, width: 200, height: 100 }]);
	// The board's lasso button / command while the paper is open.
	await page.evaluate(() => window.lassoHost.api.toggle(window.canvasRef));
	const overlay = await page.$(".opc-lasso-overlay");
	if (overlay) return "the board's lasso overlay is over the paper";
	// Select the card and drag its bottom-right corner.
	await page.mouse.click(600, 400);
	await h.wait(200);
	const corner = await page.$('.opc-paper-handle.is-se');
	if (!corner) return "no corner handle on the selected card (lasso on)";
	const b = await corner.boundingBox();
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	await page.mouse.move(b.x + 60, b.y + 40, { steps: 8 });
	await page.mouse.up();
	await h.wait(200);
	const w = await page.evaluate(() => window.nodes.get("a").width);
	if (!(w > 220)) return `the corner did not resize the card (width ${w})`;
}
