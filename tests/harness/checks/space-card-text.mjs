export const id = "space-card-text";
export const bug = "3D view (26 Dec): cards keep their board proportions and line breaks, highlights, bold, colors, word marks and bullets show on the blocks, a long text is whole and never ends with …; in the rooms a card is laid out as wide as on the board (no word split over lines) and a door sign's name never lies over the small cards under it, also when it grows later";
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	const long = "The scan without contrast shows place, size and density of the stone and the signs of obstruction. ".repeat(12).trim();
	const card = (id, text, x, y, width = 300, height = 80) => ({ id, text, x, y, width, height });
	const spec = [card("R", "Instrumental examinations", 0, 0, 400, 80), card("A", "Ultrasound first choice", 500, 0, 300, 80), card("B", long, 500, 200, 600, 200), card("C", "Radiography", 500, 500), ...[1, 2, 3].map((i) => card(`A${i}`, `Child ${i} determinate extraordinarily`, 1000, i * 100))];
	const edges = [["R", "A"], ["R", "B"], ["R", "C"], ["A", "A1"], ["A", "A2"], ["A", "A3"]].map(([f, t], i) => ({ id: `e${i}`, fromNode: f, toNode: t }));
	// 1. A dressed card read and painted.
	const read = await page.evaluate(() => {
		const el = document.body.createDiv();
		el.style.cssText = "position:absolute;left:0;top:0;width:300px;font:16px sans-serif;color:rgb(10,10,10);background:#fff";
		el.innerHTML = '<h2>Title</h2><p>one <strong>bold</strong> <mark style="background:rgb(255,240,100)">marked words</mark> <span style="color:rgb(200,0,0)">red</span> <span style="border:2px solid rgb(0,0,255);border-radius:4px">boxed</span> <u>under</u></p><ul><li>first</li><li>second</li></ul>';
		const s = window.sheets.readSheet(el);
		const c = document.createElement("canvas");
		c.width = 600; c.height = 600;
		const g = c.getContext("2d");
		window.sheets.paintSheet(g, s, 0, 0, 600, 600, "#000");
		const m = s.boxes.find((b) => b.fill === "rgb(255, 240, 100)");
		const k = Math.min(600 / s.w, 600 / s.h);
		const px = m && [...g.getImageData((m.x + 1) * k + (600 - s.w * k) / 2, (m.y + 2) * k + (600 - s.h * k) / 2, 1, 1).data];
		el.remove();
		return { words: s.words.map((w) => w.text).join(" "), bold: s.words.find((w) => w.text === "bold")?.font, red: s.words.find((w) => w.text === "red")?.color, plain: s.words.find((w) => w.text === "one")?.color, frames: s.frames.map((f) => f.fill), dots: s.boxes.filter((b) => !b.fill).length, lines: s.lines.length, px };
	});
	if (read.words !== "Title one bold marked words red boxed under first second") return `the card's words are not all read: ${read.words}`;
	if (!/700/.test(read.bold) || read.red !== "rgb(200, 0, 0)" || read.plain !== null) return `bold or colors are lost: ${JSON.stringify(read)}`;
	if (read.frames.join() !== "rgb(0, 0, 255)" || read.dots !== 2 || !read.lines) return `the word mark's frame, the bullets or the underline are lost: ${JSON.stringify(read)}`;
	if (!read.px || read.px[0] !== 255 || read.px[2] !== 100) return `the highlight is not painted: ${read.px}`;
	// 2. On the blocks: shapes as on the board, the long text whole.
	await page.evaluate(([s, e]) => window.openSpace(s, e, "B", { mode: "map", reading: false }), [spec, edges]);
	await wait(1200);
	const space = await page.evaluate(() => {
		const v = window.space;
		const s = v.sheets.done.get("B")?.sheet;
		const b = v.blocks.get("B");
		return { words: s?.words.map((w) => w.text).join(" "), ratio: b.half.y / b.half.x, wider: b.half.x / v.blocks.get("C").half.x, left: document.querySelectorAll(".opc-3d-sheet").length };
	});
	if (space.words !== long) return `the long card's text is not whole on its block: …${space.words?.slice(-60)}`;
	if (Math.abs(space.ratio - 200 / 600) > 0.01 || space.wider < 1.3) return `the block does not keep the card's shape: ${JSON.stringify(space)}`;
	if (space.left) return "cards rendered out of sight are left behind";
	await page.evaluate(() => window.space.close());
	// 3. In the rooms.
	await page.evaluate(([s, e]) => window.openRooms(s, e), [spec, edges]);
	await wait(900);
	const sign = () => page.evaluate(() => {
		const el = document.querySelector('.opc-room-card[data-id="A"]');
		const body = el.querySelector(".opc-columns-body");
		const mini = el.querySelector(".opc-room-mini");
		return { under: mini.offsetTop - (body.offsetTop + body.offsetHeight), out: el.scrollHeight - el.offsetHeight, dots: getComputedStyle(mini.firstChild).textOverflow, wide: Number.parseFloat(document.querySelector('.opc-room-card[data-id="B"]').style.width) };
	});
	let s = await sign();
	if (s.under < 0 || s.out > 2) return `a door's name lies over the small cards, or is cut: ${JSON.stringify(s)}`;
	if (s.dots === "ellipsis") return "the small cards' names are cut with dots";
	if (s.wide < 590) return `a card in a room is not laid out as wide as on the board: ${s.wide}`;
	await page.evaluate(() => (document.querySelector('.opc-room-card[data-id="A"] .opc-columns-body').createDiv().style.height = "150px"));
	await wait(400);
	s = await sign();
	if (s.under < 0 || s.out > 2) return `a name that grew later lies over the small cards, or is cut: ${JSON.stringify(s)}`;
	await page.evaluate(() => window.rooms.close());
	// 4. Flash cards: back and forward in the deck.
	await page.evaluate(([s, e]) => window.openFlash(s, e, {}, null), [spec, edges]);
	await wait(300);
	const at = () => page.evaluate(() => [window.flash.pos, document.querySelector(".opc-fc-card.is-current")?.dataset.id ?? "end", document.querySelector(".opc-fc-prev-card").disabled].join());
	if ((await at()) !== "0,A,true") return `the deck does not start on its first card: ${await at()}`;
	await page.click(".opc-fc-next-card");
	if ((await at()) !== "1,B,false") return `the arrow does not go to the next card: ${await at()}`;
	await page.click(".opc-fc-prev-card");
	if ((await at()) !== "0,A,true") return `the arrow does not go back: ${await at()}`;
	return "";
}
