export const id = "flash-cards";
export const bug = "Flash cards (23 Dec, session 13): decks by mother (small families joined under the grandmother, one border color per mother), by branch, by level; highlighted words covered (else some words), a tap shows them; four answers kept on the card with when it comes back, again comes back in the round; outline or random order, previous/next deck; all cards in columns (top to bottom) with checks; the deck done again as often as wanted, in order, shuffled or only the missed cards, by itself when chosen (26 Dec); small map; from a card only its branch; Esc closes";
const card = (id, text, x, y) => ({ id, text, x, y, width: 200, height: 60 });
const spec = [
	card("R", "Hypertension", 0, 0),
	card("A", "Causes", 300, 0),
	card("B", "Signs", 300, 200),
	card("C", "Care", 300, 400),
	...["Salt", "Kidney", "Stress", "Genes", "Age"].map((t, i) => card(`A${i + 1}`, i === 1 ? "The ==kidney== keeps salt" : t, 600, i * 80)),
	card("B1", "Headache in the morning", 600, 500),
	card("B2", "Nosebleed", 600, 580),
	card("C1", "Diuretics lower the pressure", 600, 700),
];
const edges = [
	["R", "A"], ["R", "B"], ["R", "C"],
	["A", "A1"], ["A", "A2"], ["A", "A3"], ["A", "A4"], ["A", "A5"],
	["B", "B1"], ["B", "B2"], ["C", "C1"],
].map(([f, t], i) => ({ id: `e${i}`, fromNode: f, toNode: t }));
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	const open = (patch = {}, start = null) => page.evaluate(([spec, edges, patch, start]) => window.openFlash(spec, edges, patch, start), [spec, edges, patch, start]);
	const st = () =>
		page.evaluate(() => {
			const f = window.flash;
			return {
				decks: f.decks.map((d) => d.cards.map((c) => c.id).join(" ")),
				deck: f.deck,
				queue: f.queue.map((c) => c.id),
				pos: f.pos,
				current: document.querySelector(".opc-fc-card.is-current")?.dataset.id ?? null,
				hidden: [...document.querySelectorAll(".opc-fc-card .opc-fc-hide")].map((h) => h.textContent),
				ghosts: document.querySelectorAll(".opc-fc-ghost").length,
				border: document.querySelector(".opc-fc-card.is-current") ? getComputedStyle(document.querySelector(".opc-fc-card.is-current")).borderTopColor : "",
				grades: document.querySelectorAll(".opc-fc-grade").length,
			};
		});
	// 1. By mother: R's children (3, kept: no grandmother), A's 5, then B's and C's small families joined under R.
	await open();
	await wait(400);
	let s = await st();
	if (s.decks.join(" | ") !== "A B C | A1 A2 A3 A4 A5 | B1 B2 C1") return `decks by mother are wrong: ${s.decks.join(" | ")}`;
	if (s.current !== "A" || s.ghosts !== 2) return `the first card is not on its deck with the next ones under it: ${JSON.stringify(s)}`;
	// 2. The deck with the highlight: the kidney is covered; no answers before the card is shown.
	await page.evaluate(() => window.flash.goDeck(1));
	await wait(300);
	await page.evaluate(() => window.flash.answer("A1", "good"));
	await wait(400);
	s = await st();
	if (s.current !== "A2") return `the next card did not come after an answer: ${JSON.stringify(s)}`;
	if (s.hidden.join() !== "kidney") return `the highlighted word is not what is covered: ${s.hidden}`;
	if (s.grades) return "the answers show before the card is shown";
	await page.click(".opc-fc-card.is-current .opc-fc-hide");
	await wait(250);
	if (!(await page.evaluate(() => !!document.querySelector(".opc-fc-card.is-current .opc-fc-hide.is-shown")))) return "a tap on a covered word did not show it";
	await page.click(".opc-fc-show");
	await wait(250);
	s = await st();
	if (s.grades !== 4) return `after Show, there are not four answers: ${s.grades}`;
	// "Again": it comes back at the end of the round.
	await page.click(".opc-fc-grade.is-again");
	await wait(400);
	s = await st();
	if (s.queue.at(-1) !== "A2" || s.current !== "A3") return `"again" did not put the card at the end of the round: ${JSON.stringify(s)}`;
	const saved = await page.evaluate(() => ({ a1: window.extra.get("A1")?.flash, a2: window.extra.get("A2")?.flash }));
	if (!saved.a1 || saved.a1.ivl !== 1 || !saved.a2 || saved.a2.lapses !== 1) return `the answers are not kept on the cards: ${JSON.stringify(saved)}`;
	// A card with nothing marked: some of its words are covered.
	await page.evaluate(() => window.flash.goDeck(1));
	await wait(400);
	s = await st();
	if (s.current !== "B1" || !s.hidden.length) return `a card with nothing marked has no words covered: ${JSON.stringify(s)}`;
	// Two mothers in one deck: two border colors.
	const b1 = s.border;
	await page.evaluate(() => {
		window.flash.queue = window.flash.queue.slice(2);
		window.flash.pos = 0;
		window.flash.render();
	});
	await wait(300);
	s = await st();
	if (s.current !== "C1" || s.border === b1) return `cards of different mothers have the same border color: ${b1} / ${s.border}`;
	// 3. Branch and level groupings; random order shuffles.
	await page.evaluate(() => window.flash.set({ grouping: "branch" }));
	await wait(300);
	s = await st();
	if (s.decks.join(" | ") !== "A A1 A2 A3 A4 A5 | B B1 B2 | C C1") return `decks by branch are wrong: ${s.decks.join(" | ")}`;
	await page.evaluate(() => window.flash.set({ grouping: "level" }));
	await wait(300);
	if ((await st()).decks.length !== 2) return "decks by level are wrong";
	await page.evaluate(() => {
		window.flash.deck = 1;
		window.flash.set({ grouping: "family", order: "random" });
	});
	await wait(300);
	s = await st();
	if ([...s.queue].sort().join() !== "A1,A2,A3,A4,A5") return `random order lost cards: ${s.queue}`;
	// 4. All in columns: top to bottom first, checks on each card.
	await page.evaluate(() => window.flash.set({ order: "outline", layout: "columns", perColumn: 2 }));
	await wait(400);
	const cols = await page.evaluate(() => {
		const r = (id) => document.querySelector(`.opc-fc-cols .opc-fc-card[data-id="${id}"]`).getBoundingClientRect();
		return { down: Math.abs(r("A1").left - r("A2").left) < 2 && r("A2").top > r("A1").top, right: r("A3").left > r("A1").left + 50 };
	});
	if (!cols.down || !cols.right) return `the columns do not fill top to bottom, then left to right: ${JSON.stringify(cols)}`;
	await page.click('.opc-fc-cell:has(.opc-fc-card[data-id="A4"]) .opc-fc-known');
	await wait(300);
	if (!(await page.evaluate(() => document.querySelector('.opc-fc-card[data-id="A4"]').classList.contains("is-known")))) return "the check on a card in columns did not mark it known";
	// The deck again before the next one (26 Dec): in order, only the missed, shuffled, by itself.
	const round = async (miss = []) => {
		for (let i = 0; i < 12; i++) {
			const c = (await st()).current;
			if (!c || (await page.evaluate(() => window.flash.round)) !== at) return;
			await page.evaluate(([c, g]) => window.flash.answer(c, g), [c, miss.includes(c) ? "again" : "good"]);
			miss = miss.filter((m) => m !== c);
			await wait(200);
		}
	};
	let at = 1;
	await page.evaluate(() => { window.flash.set({ layout: "stack", onlyDue: false }); window.flash.deck = 1; window.flash.restart(); });
	await wait(200);
	await round(["A3"]);
	const kept = await page.evaluate(() => JSON.stringify(window.extra.get("A1")?.flash));
	await page.click(".opc-fc-redo.is-outline");
	await wait(200);
	s = await st();
	if (s.queue.join() !== "A1,A2,A3,A4,A5" || s.deck !== 1) return `the deck did not start again in order: ${JSON.stringify(s)}`;
	at = 2;
	await round(["A2", "A4"]);
	if ((await page.evaluate(() => JSON.stringify(window.extra.get("A1")?.flash))) !== kept) return "a second round on the same day pushed a known card further away";
	await page.click(".opc-fc-redo.is-missed");
	await wait(200);
	s = await st();
	if (s.queue.join() !== "A2,A4") return `only the missed cards should come again: ${s.queue}`;
	at = 3;
	await round();
	await page.click(".opc-fc-redo.is-random");
	await wait(200);
	s = await st();
	if ([...s.queue].sort().join() !== "A1,A2,A3,A4,A5") return `shuffled, the whole deck should come again: ${s.queue}`;
	await page.evaluate(() => window.flash.setOptions({ atEnd: "outline" }));
	at = 4;
	await round();
	s = await st();
	if (s.current !== "A1" || s.pos !== 0 || s.deck !== 1) return `the deck should start again by itself: ${JSON.stringify(s)}`;
	await page.evaluate(() => window.flash.setOptions({ atEnd: "ask" }));
	// 5. The small map (26 Dec): its button in the bar, no texts, the map's lines, the deck and the way to the current card marked.
	const map = () =>
		page.evaluate(() => {
			const b = document.querySelector("button.opc-fc-map").getBoundingClientRect();
			const bar = document.querySelector(".opc-fc-bar").getBoundingClientRect();
			const p = document.querySelector(".opc-fc-minimap");
			const ids = (sel) => [...(p?.querySelectorAll(sel) ?? [])].map((r) => r.dataset.id).sort().join();
			return {
				inBar: b.top >= bar.top && b.bottom <= bar.bottom + 1,
				cards: p?.querySelectorAll("rect.opc-fc-map-card").length ?? 0,
				deck: ids(".is-in"), way: ids(".opc-fc-map-card.is-way"), current: ids(".is-current"),
				lines: (p?.querySelector(".opc-fc-map-line")?.getAttribute("d").match(/M/g) ?? []).length + (p?.querySelector(".opc-fc-map-line.is-way")?.getAttribute("d").match(/M/g) ?? []).length,
				words: p?.querySelectorAll("text").length ?? 0,
				box: p?.querySelector("svg").getAttribute("viewBox") ?? "",
			};
		});
	await page.evaluate(() => window.flash.set({ layout: "stack" }));
	await wait(250);
	let m = await map();
	if (!m.inBar) return "the small map's button is not in the bar";
	if (m.cards !== spec.length || m.lines !== edges.length || m.words) return `the small map does not show the map's shape: ${JSON.stringify(m)}`;
	const cur = (await st()).current;
	if (m.deck !== "A1,A2,A3,A4,A5" || m.current !== cur || m.way !== ["A", cur, "R"].sort().join()) return `the small map does not mark the deck and the way to the current card: ${JSON.stringify(m)}`;
	await page.screenshot({ path: "/tmp/fc-map.png" });
	const whole = m.box.split(" ").map(Number);
	await page.click(".opc-fc-map-near");
	await wait(200);
	m = await map();
	if (!(Number(m.box.split(" ")[3]) < whole[3])) return "close to the deck, the small map still shows the whole map";
	await page.click("button.opc-fc-map");
	await wait(200);
	if ((await map()).cards || (await page.evaluate(() => window.flashOpts.map)) !== false) return "the button did not hide the small map (and keep it so)";
	await page.click("button.opc-fc-map");
	await open({}, "B");
	await wait(300);
	s = await st();
	if (s.decks.join(" | ") !== "B1 B2") return `from a card, the decks are not its branch: ${s.decks.join(" | ")}`;
	await page.keyboard.press("Escape");
	await wait(100);
	if (!(await page.evaluate(() => window.flashClosed && !document.querySelector(".opc-fc")))) return "Esc did not close the flash cards";
}
