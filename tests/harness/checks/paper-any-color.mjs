export const id = "paper-any-color";
export const bug = "Any color… opened no color picker on iPad (15 Dec 20:11), then the chosen color was not applied: iPad sends only `input` before a tap outside (15 Dec 21:00)";
export async function run(page, h) {
	await h.board([{ id: "a", text: "Card", x: -100, y: -50, width: 200, height: 100 }]);
	await page.mouse.click(600, 400);
	await h.wait(200);
	await page.evaluate(() => window.paper.colorMenu([window.nodes.get("a")], document.querySelector(".opc-paper")));
	await page.evaluate(() => window.lastMenu.click("Any color…"));
	await h.wait(100);
	const box = await page.$(".opc-color-pop .opc-color-pop-input");
	if (!box) return "no visible color square to tap";
	const bb = await box.boundingBox();
	const vp = page.viewportSize();
	if (!bb || bb.width < 30 || bb.x < 0 || bb.y < 0 || bb.x + bb.width > vp.width || bb.y + bb.height > vp.height) return `the color square is not on screen (${JSON.stringify(bb)})`;
	// iPad: the color is chosen (`input` only), then a tap outside puts the picker away.
	await page.evaluate(() => {
		const i = document.querySelector(".opc-color-pop-input");
		i.value = "#aa33cc";
		i.dispatchEvent(new Event("input"));
	});
	await h.wait(40);
	await page.evaluate(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 })));
	await h.wait(100);
	const c = await page.evaluate(() => window.nodes.get("a").color);
	if (c !== "#aa33cc") return `the card did not take the color (${c})`;
	if (await page.$(".opc-color-pop")) return "the panel stayed open after a tap outside";
}
