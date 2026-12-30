export const id = "paper-sheet-views";
export const bug = "Infinite paper with A4 pages (30 Dec 15:52): the arrows bring each page back at its own zoom and place, kept with the note; a page seen for the first time starts at its top; pressed fast, no page takes another's view";

export async function run(page, h) {
	const boxes = [0, 1, 2, 3].map((i) => ({ x: 0, y: i * 1200, width: 794, height: 1123 }));
	for (const single of [false, true]) {
		await h.board([{ id: "n", type: "text", text: "Hello", x: 100, y: 100, width: 200, height: 80 }]);
		await page.evaluate(([boxes, single]) => {
			window.paperHost.api = { sheets: () => boxes, addSheet: () => null, spec: () => ({ size: "A4", single }), look: (s) => s, sheetsOf: () => boxes, setUp() {}, pick() {} };
			window.paper.boardChanged();
			window.paper.goSheet(0);
		}, [boxes, single]);
		await h.wait(600);
		const what = single ? "one page at a time" : "all pages";
		const cam = () => page.evaluate(() => { const c = window.paper.camera(); return { f: c.f, x: c.cx, y: c.cy, z: c.z, at: window.paper.sheetAt() }; });
		const same = (a, b) => a.at === b.at && (a.f ?? "") === (b.f ?? "") && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.z / b.z - 1) < 0.001;
		const go = (c) => page.evaluate((c) => window.paper.jump(c), c);
		const turn = async (name, n = 1, wait = 600) => { for (let i = 0; i < n; i++) { await page.locator(`.opc-paper [aria-label="${name}"]`).first().click(); await h.wait(wait); } };
		const [next, prev] = ["Next page (adds one after the last)", "Previous page"];
		await go({ cx: 200, cy: 300, z: 2.5 });
		const a = await cam();
		await turn(next);
		const top = await cam();
		if (top.at !== 1) return `${what}: the arrow went to page ${top.at + 1}`;
		await go({ cx: 600, cy: 2000, z: 1.2 });
		const b = await cam();
		await turn(next);
		await go({ cx: 400, cy: 3000, z: 5 });
		const c = await cam();
		await turn(prev);
		if (!same(await cam(), b)) return `${what}: page 2 came back as ${JSON.stringify(await cam())}, left as ${JSON.stringify(b)}`;
		await turn(prev);
		if (!same(await cam(), a)) return `${what}: page 1 came back as ${JSON.stringify(await cam())}, left as ${JSON.stringify(a)}`;
		// Fast, before each move ends.
		await turn(next, 2, 30);
		await h.wait(700);
		if (!same(await cam(), c)) return `${what}: two fast taps gave ${JSON.stringify(await cam())}, page 3 was ${JSON.stringify(c)}`;
		await turn(prev);
		if (!same(await cam(), b)) return `${what}: after fast taps page 2 is ${JSON.stringify(await cam())}`;
		// Kept in what the note remembers.
		const kept = await page.evaluate(() => Object.keys(window.paper.state().sheets ?? {}).length);
		if (kept !== 3) return `${what}: ${kept} pages' views remembered, not 3`;
	}
	await page.evaluate(() => (window.paperHost.api = null));
	return "";
}
