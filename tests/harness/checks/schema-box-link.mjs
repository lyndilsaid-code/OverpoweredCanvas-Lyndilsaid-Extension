export const id = "schema-box-link";
export const bug = "Schema box pen: a line between two boxes = same level; arrow head = one level down; tap menu switches (15 Dec 18:54)";
export async function run(page, h) {
	await h.board([
		{ id: "a", text: "Alpha", x: -330, y: -150, width: 100, height: 50 },
		{ id: "c", text: "Gamma", x: 120, y: -150, width: 100, height: 50 },
	]);
	await h.button("Schema mode");
	await h.button("Box pen");
	await h.stroke([[250, 230], [400, 230], [400, 330], [250, 330], [250, 234]]);
	await h.stroke([[700, 230], [850, 230], [850, 330], [700, 330], [700, 234]]);
	await h.stroke([[402, 280], [550, 282], [698, 280]]);
	const link = (await h.shapes()).find((s) => s.kind === "link");
	if (!link?.same) return `line between boxes is not a same-level link: ${JSON.stringify(link)}`;
	await h.button("Sign pen");
	await h.stroke([[675, 268], [698, 280], [675, 292]]);
	await h.wait(900);
	const down = (await h.shapes()).find((s) => s.kind === "link");
	if (down?.same) return "arrow head did not make the link one level down";
	await page.mouse.move(550, 281);
	await page.mouse.down();
	await page.mouse.up();
	await h.wait(300);
	const menu = await page.evaluate(() => window.menuLog);
	h.expect(JSON.stringify(menu), JSON.stringify(["Same level", "One level down (arrow) ✓"]), "tap menu");
	await page.evaluate(() => window.lastMenu.click("Same level"));
	const back = (await h.shapes()).find((s) => s.kind === "link");
	if (!back?.same) return "Same level in the tap menu did not switch the link";
}
