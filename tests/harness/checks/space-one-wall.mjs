export const id = "space-one-wall";
export const bug = "3D rooms (27 Dec): all of a room's cards as one grid on the front wall, and under it the doors, each with its name on a plate; the door leads into the room, a tap on the card only walks up to it; each arrangement keeps its own order";

export async function run(page) {
	const card = (cid, text) => ({ id: cid, type: "text", text, x: 0, y: 0, width: 260, height: 80 });
	const spec = [card("m", "Mother")];
	const edges = [];
	const add = (cid, up) => (spec.push(card(cid, `Card ${cid}`)), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid, fromSide: "right", toSide: "left" }));
	for (let i = 0; i < 9; i++) add(`k${i}`, "m");
	for (const k of ["k1", "k4"]) for (let i = 0; i < 3; i++) add(`${k}-${i}`, k);
	await page.evaluate(([s, e]) => window.openRooms(s, e, {}, null), [spec, edges]);
	const rest = () => page.waitForFunction(() => { const v = window.rooms; return v.scene.ready && !v.anim && !v.passing && !v.frame; }, null, { timeout: 8000 });
	await rest();
	const at = () => page.evaluate(() => ({ room: window.rooms.roomId, near: window.rooms.near, walls: [...new Set(window.rooms.room.slots.map((s) => s.wall))], doors: window.rooms.room.doors.map((d) => `${d.id}@${d.wall}`) }));
	if ((await at()).walls.length < 2) return "the four walls are not the usual arrangement any more";
	await page.click(".opc-3d-variant-walls-one");
	await rest();
	let now = await at();
	if (now.walls.join() !== "0") return `cards on walls ${now.walls}`;
	if (now.doors.join() !== "k1@0,k4@0") return `doors: ${now.doors}`;
	const seen = await page.evaluate(() => {
		const box = (el) => el.getBoundingClientRect();
		const cards = [...document.querySelectorAll(".opc-room-card:not(.is-title)")].filter((c) => c.style.display !== "none").map(box);
		return [...document.querySelectorAll(".opc-room-plate")].map((p) => {
			const leaf = box(document.querySelector(`.opc-room-leaf[data-id="${p.dataset.id}"]`));
			const b = box(p);
			return { text: p.textContent, fits: p.scrollHeight <= p.clientHeight + 2, order: cards.every((c) => c.bottom < b.top + 1) && b.bottom < leaf.top + 1, wide: b.width };
		});
	});
	if (seen.length !== 2 || seen.some((p) => !p.order || !p.fits || p.wide < 5)) return `plates: ${JSON.stringify(seen)}`;
	if (seen[0].text !== "Card k1") return `plate says ${seen[0].text}`;
	const tap = async (sel) => {
		const b = await page.locator(sel).boundingBox();
		if (!b) throw new Error(`${sel} not on the screen: ${JSON.stringify(await page.evaluate(() => [window.rooms.pose(), window.rooms.room.S, window.rooms.room.H, document.activeElement?.className]))}`);
		await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
		await page.waitForTimeout(100);
		await rest();
	};
	await tap('.opc-room-card[data-id="k4"]');
	now = await at();
	if (now.room !== "m" || now.near !== "k4") return `a tap on a card with children: ${JSON.stringify(now)}`;
	await page.keyboard.press("Home");
	await page.waitForTimeout(100);
	await rest();
	await tap('.opc-room-leaf[data-id="k4"]');
	now = await at();
	if (now.room !== "k4") return `the door led to ${now.room}`;
	await page.click(".opc-3d-nav-mother");
	await page.waitForTimeout(100);
	await rest();
	if ((await at()).room !== "m") return "no way back";
	await page.click(".opc-3d-variant-walls-four");
	await rest();
	if ((await at()).walls.length < 2) return "not back on four walls";
	return "";
}
