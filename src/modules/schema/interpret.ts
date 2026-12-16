/**
 * Schema mode: reads the drawn symbols and the cards around them as an outline (headings and
 * bullets). Pure: cards, symbols and pages in, items out. The rules (user's spec of 15 Dec):
 *
 * - Reading order: left to right, then top to bottom, in each section.
 * - Pages and boxes are regions; bars touching the region's outline (or another bar) at both ends
 *   cut it into sections, read one after the other. Arrows on bars only reorder the sections.
 * - A card (or a box holding just one card) touching a section's outline is its title: a heading
 *   one level below the context, the section's content one level below it. A tag with + signs on a
 *   bar sets the section's heading level; without a title its first card takes that level.
 * - A box without a title, once there is a heading above it, starts with its first card as the
 *   next heading. With no heading above, boxes are plain groups of bullets.
 * - A consequence sign (short bar with an arrow, or a curly brace) puts what lies on its arrow's side
 *   under a "ne consegue" line next to what lies on the other side (or, preset "none", under the
 *   last of those).
 * - A connector from a card (or a box) to boxes makes their content children of that card (or of
 *   the box's heading).
 * - An H sign makes a card a heading, one level below the heading it sits under.
 */
import { area, boundsOf, center, inside, overlapShare, rectPoly, splitPolygon, toOutline, toPolyline, type Rect } from "./geometry";
import type { ConseqPreset, Pt, SchemaBar, SchemaBox, SchemaCard, SchemaConseq, SchemaDots, SchemaHead, SchemaItem, SchemaLink, SchemaPage, SchemaShape } from "./model";

export interface SchemaInput {
	cards: SchemaCard[];
	shapes: SchemaShape[];
	/** Fixed-size pages, in reading order; none = one endless region. */
	pages?: SchemaPage[];
	/** Text of a "ne consegue" line whose sign has no preset of its own. */
	consequence?: string;
	/** What a consequence sign without a preset of its own writes (default: the text above). */
	defaultPreset?: ConseqPreset;
	/** Text of the heading a bracket bar with + tags makes (it has no card of its own). */
	section?: string;
	/** How near counts as touching, in board units (default: from the cards' size). */
	tol?: number;
}

interface Region {
	id: string;
	poly: Pt[];
	box?: SchemaBox;
	parent: Region | null;
	children: Region[];
	area: number;
}

interface Zone {
	poly: Pt[];
	region: Region;
	/** Bars whose segment is part of this zone's outline. */
	bars: SchemaBar[];
	bounds: Rect;
}

type Element = { kind: "card"; card: SchemaCard; rect: Rect } | { kind: "box"; region: Region; rect: Rect };

const DEFAULT_CONSEQ = "Ne consegue che";
const DEFAULT_SECTION = "Sezione";

export function interpret(input: SchemaInput): SchemaItem[] {
	const cards = input.cards.filter((c) => c.w > 0 && c.h > 0);
	const heights = cards.map((c) => Math.min(c.w, c.h)).sort((a, b) => a - b);
	const typical = heights.length ? heights[Math.floor(heights.length / 2)]! : 40;
	const tol = input.tol ?? Math.max(2, typical * 0.15);
	const boxes = input.shapes.filter((s): s is SchemaBox => s.kind === "box" && s.pts.length >= 3);
	const bars = input.shapes.filter((s): s is SchemaBar => s.kind === "bar" && s.pts.length >= 2);
	const conseqs = input.shapes.filter((s): s is SchemaConseq => s.kind === "conseq" && s.pts.length >= 2);
	const dots = input.shapes.filter((s): s is SchemaDots => s.kind === "dots" && s.pts.length >= 1);
	const heads = input.shapes.filter((s): s is SchemaHead => s.kind === "head");
	const links = input.shapes.filter((s): s is SchemaLink => s.kind === "link");
	const consequenceText = input.consequence ?? DEFAULT_CONSEQ;
	const sectionText = input.section ?? DEFAULT_SECTION;
	/** Which element each item of a section's list stands for (set as the list is made). */
	const itemElement = new Map<SchemaItem, Element>();
	const rectOf = (c: SchemaCard): Rect => ({ x: c.x, y: c.y, w: c.w, h: c.h });

	// ---- regions: pages (or one endless region), boxes nested by where their middle lies ----
	const all = [...cards.map((c) => rectPoly(rectOf(c))).flat(), ...input.shapes.flatMap((s) => ("pts" in s ? s.pts : [s.at]))];
	const roots: Region[] = (input.pages?.length ? input.pages : [padded(all.length ? boundsOf(all) : { x: 0, y: 0, w: 1, h: 1 }, typical * 100)]).map((p, i) => {
		const poly = rectPoly(p);
		return { id: `page:${i}`, poly, parent: null, children: [], area: area(poly) };
	});
	const regions: Region[] = [...roots];
	for (const box of [...boxes].sort((a, b) => area(b.pts) - area(a.pts))) {
		const mid = center(boundsOf(box.pts));
		const a = area(box.pts);
		const host = smallest(regions.filter((r) => r.area > a && inside(r.poly, mid))) ?? null;
		if (!host) continue;
		const region: Region = { id: box.id, poly: box.pts, box, parent: host, children: [], area: a };
		host.children.push(region);
		regions.push(region);
	}
	const regionById = new Map(regions.map((r) => [r.id, r]));

	/** The innermost region a point is in. */
	const regionAt = (p: Pt): Region | null => smallest(regions.filter((r) => inside(r.poly, p))) ?? null;

	// ---- titles: a card (or a box with one card) touching the outline it sits against ----
	const cardsIn = (r: Region): SchemaCard[] => cards.filter((c) => regionAt(center(rectOf(c))) === r);
	/** Boxes that only hold a title: their card is the title of the region or section around them. */
	const titleHolders = new Map<Region, SchemaCard>();
	const titleOfBox = new Map<Region, SchemaCard>();
	const used = new Set<string>();
	const touches = (r: Rect, line: Pt[], closed: boolean) => touchDistance(r, line, closed) <= tol;
	// A card in a tab on a box's top border (automatic mode) is that box's title.
	for (const h of heads) {
		if (h.frame !== "tab" || !h.box || !h.card) continue;
		const r = regionById.get(h.box);
		const card = cards.find((c) => c.id === h.card);
		if (!r || !card || titleOfBox.has(r)) continue;
		titleOfBox.set(r, card);
		used.add(card.id);
	}
	// Cards straddling a box's outline are its title (the topmost one).
	for (const r of regions) {
		if (!r.box) continue;
		const straddling = cards.filter((c) => crosses(rectOf(c), r.poly) && !used.has(c.id));
		const first = straddling.sort((a, b) => a.y - b.y)[0];
		if (first) {
			titleOfBox.set(r, first);
			used.add(first.id);
		}
	}
	for (const r of regions) {
		if (!r.box || r.children.length) continue;
		let own = cardsIn(r).filter((c) => !used.has(c.id));
		// A box whose only card sticks out of its outline is still a holder: that card is not the box's own title.
		const straddler = titleOfBox.get(r);
		if (straddler && !own.length && !cards.some((c) => c !== straddler && regionAt(center(rectOf(c))) === r)) own = [straddler];
		else if (straddler) continue;
		if (own.length !== 1) continue;
		const host = r.parent;
		if (!host) continue;
		const outlines = [host.poly, ...bars.map((b) => b.pts)];
		if (touches(boundsOf(r.poly), host.poly, true) || bars.some((b) => touches(boundsOf(r.poly), b.pts, false))) {
			if (!outlines.length) continue;
			titleHolders.set(r, own[0]!);
			if (straddler) {
				titleOfBox.delete(r);
				used.delete(straddler.id);
			}
		}
	}

	// ---- sections of every region: cut by its bars ----
	const zonesOf = new Map<Region, Zone[]>();
	/** The innermost region holding a whole polyline (a bar along a box's edge belongs to the region around the box). */
	const regionOfLine = (pts: Pt[]): Region | null => {
		const samples = [0.25, 0.5, 0.75].map((t) => pointAlong(pts, t));
		return smallest(regions.filter((r) => samples.every((q) => inside(r.poly, q)))) ?? null;
	};
	const barsIn = (r: Region) => bars.filter((b) => regionOfLine(b.pts) === r);
	for (const r of regions) {
		let zones: Zone[] = [{ poly: r.poly, region: r, bars: [], bounds: boundsOf(r.poly) }];
		const pending = barsIn(r);
		for (let pass = 0; pass < pending.length + 1; pass++) {
			let cut = false;
			for (const bar of [...pending]) {
				for (const z of zones) {
					const halves = splitPolygon(z.poly, bar.pts, tol * 2);
					if (!halves) continue;
					zones = zones.filter((x) => x !== z);
					for (const h of halves) zones.push({ poly: h, region: r, bars: [...z.bars, bar], bounds: boundsOf(h) });
					pending.splice(pending.indexOf(bar), 1);
					cut = true;
					break;
				}
			}
			if (!cut) break;
		}
		zonesOf.set(r, orderZones(zones, bars, tol));
	}
	const zoneAt = (r: Region, p: Pt): Zone | undefined => {
		const zones = zonesOf.get(r) ?? [];
		return zones.find((z) => inside(z.poly, p)) ?? zones.map((z) => ({ z, d: toOutline(z.poly, p).d })).sort((a, b) => a.d - b.d)[0]?.z;
	};

	// Titles and level tags of bar sections: a card or a title box touching a bar of the section.
	const zoneTitle = new Map<Zone, SchemaCard>();
	const zoneLevel = new Map<Zone, number>();
	for (const [r, zones] of zonesOf) {
		for (const z of zones) {
			// A card framed in the section's corner (automatic mode) is its title.
			const framed = heads.find((h) => {
				if (h.frame !== "corner" || !h.card || used.has(h.card)) return false;
				const c = cards.find((x) => x.id === h.card);
				return !!c && regionAt(center(rectOf(c))) === r && zoneAt(r, center(rectOf(c))) === z;
			});
			if (framed) {
				zoneTitle.set(z, cards.find((x) => x.id === framed.card)!);
				used.add(framed.card!);
				continue;
			}
			// Tags on the region's own bars count for the section they hang into.
			const candidates: { card: SchemaCard; y: number }[] = [];
			for (const c of cardsIn(r)) {
				if (used.has(c.id) || !inside(z.poly, center(rectOf(c)))) continue;
				if (z.bars.some((b) => touches(rectOf(c), b.pts, false))) candidates.push({ card: c, y: c.y });
			}
			for (const holder of r.children) {
				const card = titleHolders.get(holder);
				if (!card || !inside(z.poly, center(boundsOf(holder.poly)))) continue;
				if (z.bars.some((b) => touches(boundsOf(holder.poly), b.pts, false)) || touches(boundsOf(holder.poly), r.poly, true)) candidates.push({ card, y: boundsOf(holder.poly).y });
			}
			const first = candidates.sort((a, b) => a.y - b.y)[0];
			if (first && (z.bars.length || r.box === undefined)) {
				zoneTitle.set(z, first.card);
				used.add(first.card.id);
			}
		}
		// A tag whose bar has no section on that side (a bar along the page's top) still names the section it hangs into.
		for (const bar of bars) {
			for (const tag of bar.tags ?? []) {
				const z = zones.find((x) => inside(x.poly, tag.at));
				if (z && regionAt(tag.at) === r && !zoneLevel.has(z)) zoneLevel.set(z, tag.level);
			}
		}
	}
	// Box titles from title holders that sit on a box's own outline (not on a bar).
	for (const [holder, card] of titleHolders) {
		const host = holder.parent;
		if (!host?.box || used.has(card.id) || titleOfBox.has(host)) continue;
		if (touches(boundsOf(holder.poly), host.poly, true)) {
			titleOfBox.set(host, card);
			used.add(card.id);
		}
	}
	for (const [holder, card] of titleHolders) if (!used.has(card.id)) titleHolders.delete(holder);

	// ---- links: targets leave their place and hang under their source ----
	const targetOf = new Map<Region, SchemaLink>();
	for (const link of links) {
		if (link.same) continue;
		for (const id of link.to) {
			const r = regionById.get(id);
			if (!r || r === regionById.get(link.from)) continue;
			targetOf.set(r, link);
			// Boxes touching a target (drawn as one block) go with it.
			const queue = [r];
			while (queue.length) {
				const at = queue.shift()!;
				for (const other of regions) {
					if (other === at || !other.box || other.parent !== r.parent || targetOf.has(other) || titleHolders.has(other) || links.some((l) => l.from === other.id)) continue;
					if (toOutlineDistance(other.poly, at.poly) <= tol * 2) {
						targetOf.set(other, link);
						queue.push(other);
					}
				}
			}
		}
	}

	// ---- heading marks ----
	const marked = new Set<string>();
	for (const h of heads) {
		if (h.frame) continue;
		const card = h.card ? cards.find((c) => c.id === h.card) : nearestCard(cards, h.at, typical);
		if (card) marked.add(card.id);
	}

	// ---- building the items ----
	const cardItem = (c: SchemaCard, hd: number): SchemaItem => {
		const item: SchemaItem = { text: c.text, card: c.id, children: [] };
		if (marked.has(c.id)) item.heading = hd + 1;
		for (const link of links.filter((l) => l.from === c.id && !l.same)) attachTargets(item, link, item.heading ?? hd, false);
		return item;
	};

	/** The content of linked boxes, under `item`. */
	const attachTargets = (item: SchemaItem, link: SchemaLink, hd: number, separate: boolean) => {
		const targets = [...targetOf].filter(([, l]) => l === link).map(([r]) => r);
		const ordered = orderRects(targets.map((r) => ({ r, rect: boundsOf(r.poly) })), (x) => x.rect).map((x) => x.r);
		const plain: SchemaItem[] = [];
		const titled: SchemaItem[] = [];
		for (const t of ordered) {
			const title = titleOfBox.get(t);
			if (title && item.heading !== undefined) titled.push(withBoxLinks(t, { text: title.text, card: title.id, heading: hd + 1, children: regionContent(t, hd + 1) }, hd + 1));
			else if (title) plain.push(withBoxLinks(t, { text: title.text, card: title.id, children: regionContent(t, hd) }, hd));
			else plain.push(...withBoxLinksList(t, regionContent(t, hd), hd));
		}
		if (plain.length && separate && item.children.length) item.children.push({ text: consequenceText, marker: "text", children: plain });
		else item.children.push(...plain);
		item.children.push(...titled);
	};

	/** The box's own connectors, under its heading item. */
	const withBoxLinks = (r: Region, item: SchemaItem, hd: number): SchemaItem => {
		for (const l of links.filter((x) => x.from === r.id && !x.same)) attachTargets(item, l, item.heading ?? hd, true);
		return item;
	};
	/** The box's own connectors when it has no heading: under its only card, else under a "ne consegue" line. */
	const withBoxLinksList = (r: Region, content: SchemaItem[], hd: number): SchemaItem[] => {
		const own = links.filter((x) => x.from === r.id && !x.same);
		if (!own.length) return content;
		const only = content.length === 1 && content[0]!.card ? content[0]! : null;
		if (only) {
			for (const l of own) attachTargets(only, l, only.heading ?? hd, false);
			return content;
		}
		const anchor: SchemaItem = { text: consequenceText, marker: "text", children: [] };
		for (const l of own) attachTargets(anchor, l, hd, false);
		return anchor.children.length ? [...content, anchor] : content;
	};

	/** Items of a box placed freely in a section. */
	const boxItems = (r: Region, hd: number): SchemaItem[] => {
		const title = titleOfBox.get(r);
		const sourceLinks = links.filter((l) => l.from === r.id && !l.same);
		if (title) {
			const level = hd + 1;
			const item: SchemaItem = { text: title.text, card: title.id, heading: level, children: regionContent(r, level) };
			for (const l of sourceLinks) attachTargets(item, l, level, true);
			return [item];
		}
		if (hd >= 1) {
			const content = regionContent(r, hd + 1);
			const first = content.findIndex((i) => i.card && i.heading === undefined);
			if (first >= 0) {
				const head = content[first]!;
				head.heading = hd + 1;
				head.children.push(...content.splice(first + 1));
				for (const l of sourceLinks) attachTargets(head, l, hd + 1, true);
				return content;
			}
			return withBoxLinksList(r, content, hd + 1);
		}
		return withBoxLinksList(r, regionContent(r, hd), hd);
	};

	/** All the sections of a region, one after the other. */
	const regionContent = (r: Region, hd: number): SchemaItem[] => (zonesOf.get(r) ?? []).flatMap((z) => sectionItems(z, hd));

	const sectionItems = (z: Zone, hd: number): SchemaItem[] => {
		const title = zoneTitle.get(z);
		const tag = zoneLevel.get(z);
		if (title) {
			const level = tag ?? hd + 1;
			return [{ text: title.text, card: title.id, heading: level, children: elementsItems(z, level) }];
		}
		if (tag !== undefined) {
			const content = elementsItems(z, tag);
			const first = content.findIndex((i) => i.card);
			if (first >= 0) {
				const head = content[first]!;
				if (head.heading === undefined) head.heading = tag;
				head.children.push(...content.splice(first + 1));
			}
			return content;
		}
		return elementsItems(z, hd);
	};

	/** Boxes joined by a connector without an arrow: the second comes right after the first (a chain follows its connectors). */
	const sameLevelOrder = (els: Element[]): Element[] => {
		const same = links.filter((l) => l.same);
		if (!same.length) return els;
		const byBox = new Map<string, Element>();
		for (const e of els) if (e.kind === "box") byBox.set(e.region.id, e);
		const next = new Map<Element, Element[]>();
		const follows = new Set<Element>();
		for (const l of same) {
			const a = byBox.get(l.from);
			if (!a) continue;
			for (const id of l.to) {
				const b = byBox.get(id);
				if (!b || b === a || follows.has(b)) continue;
				next.set(a, [...(next.get(a) ?? []), b]);
				follows.add(b);
			}
		}
		const out: Element[] = [];
		const put = (e: Element) => {
			if (out.includes(e)) return;
			out.push(e);
			for (const n of next.get(e) ?? []) put(n);
		};
		for (const e of els) if (!follows.has(e)) put(e);
		for (const e of els) put(e);
		return out;
	};

	/** The cards and boxes of a section, with consequence signs applied. */
	const elementsItems = (z: Zone, hd: number): SchemaItem[] => {
		const r = z.region;
		const els: Element[] = [];
		for (const c of cardsIn(r)) {
			if (used.has(c.id) || !inside(z.poly, center(rectOf(c)))) continue;
			if (zoneAt(r, center(rectOf(c))) !== z) continue;
			els.push({ kind: "card", card: c, rect: rectOf(c) });
		}
		for (const child of r.children) {
			if (titleHolders.has(child) || targetOf.has(child)) continue;
			if (zoneAt(r, center(boundsOf(child.poly))) !== z) continue;
			els.push({ kind: "box", region: child, rect: boundsOf(child.poly) });
		}
		const ordered = sameLevelOrder(orderRects(els, (e) => e.rect));
		const signs = conseqs.filter((s) => regionOfLine(s.pts) === r && zoneAt(r, midpointOf(s.pts)) === z);
		const brackets = dots.filter((d) => d.bracket && d.level && d.pts.length >= 2 && regionOfLine(d.pts) === r && zoneAt(r, midpointOf(d.pts)) === z);
		return bracketSections(ordered, applyConsequences(ordered, signs, hd), hd, brackets);
	};

	/**
	 * Bracket bars with + tags (15 Dec 19:33): the cards a bar holds become a heading of that level
	 * (a heading of its own, with the section text), closed by the bar; what follows, up to the next
	 * such bar, is a new heading of the same level. A deeper level with no open heading above it
	 * gets one, so `+` (B, C) then `++` (D, E) then F, G reads # (B, C), # (## (D, E), ## (F, G)).
	 */
	const bracketSections = (els: Element[], top: SchemaItem[], hd: number, tagged: SchemaDots[]): SchemaItem[] => {
		if (!tagged.length) return top;
		const index = new Map(els.map((e, i) => [e, i]));
		const groups = tagged
			.map((d) => ({ level: d.level!, members: new Set(bracketHeld(d.pts, els)) }))
			.filter((g) => g.members.size)
			.map((g) => ({ ...g, last: Math.max(...[...g.members].map((e) => index.get(e)!)), item: null as SchemaItem | null }))
			.sort((a, b) => a.last - b.last);
		if (!groups.length) return top;
		const out: SchemaItem[] = [];
		/** Open headings by level (1 = the first under this section): they take more sections below. */
		const open: (SchemaItem | null)[] = [];
		const heading = (level: number, children: SchemaItem[]): SchemaItem => ({ text: sectionText, heading: hd + level, children });
		const place = (level: number, item: SchemaItem) => {
			let parent: SchemaItem | null = null;
			for (let l = level - 1; l >= 1; l--) {
				if (open[l]) {
					parent = open[l]!;
					break;
				}
			}
			// Missing levels in between get a section heading of their own.
			const from = parent ? parent.heading! - hd + 1 : 1;
			for (let l = from; l < level; l++) {
				const h = heading(l, []);
				(parent ? parent.children : out).push(h);
				open[l] = h;
				parent = h;
			}
			(parent ? parent.children : out).push(item);
		};
		let current: { level: number; item: SchemaItem; closed: boolean } | null = null;
		const groupOf = (e: Element | undefined) => (e ? groups.find((g) => g.members.has(e)) : undefined);
		for (const it of top) {
			const e = itemElement.get(it);
			const g = groupOf(e);
			if (g) {
				const same = current && !current.closed && current.item === g.item;
				if (!same) {
					const h = heading(g.level, []);
					g.item = h;
					place(g.level, h);
					open.length = g.level;
					current = { level: g.level, item: h, closed: false };
				}
				current!.item.children.push(it);
				if (index.get(e!) === g.last) {
					current!.closed = true;
					open[g.level] = null;
				}
				continue;
			}
			if (!current) {
				out.push(it);
				continue;
			}
			if (current.closed) {
				// After a bar: the next section of the same level.
				const h = heading(current.level, []);
				place(current.level, h);
				open.length = current.level;
				open[current.level] = h;
				current = { level: current.level, item: h, closed: false };
			}
			current.item.children.push(it);
		}
		return out;
	};

	/** The cards a bracket bar holds: those along its length, on its nearer side, up to about a card size away. */
	const bracketHeld = (pts: Pt[], els: Element[]): Element[] => {
		const a = pts[0]!;
		const z = pts[pts.length - 1]!;
		const len = Math.hypot(z.x - a.x, z.y - a.y) || 1;
		const ux = (z.x - a.x) / len;
		const uy = (z.y - a.y) / len;
		const along = els.filter((e) => {
			const c = center(e.rect);
			const t = (c.x - a.x) * ux + (c.y - a.y) * uy;
			return t >= -typical * 0.3 && t <= len + typical * 0.3 && touchDistance(e.rect, pts, false) <= typical * 1.2;
		});
		return bracketSide(pts, along);
	};

	/** Dots between cards spaced far apart: the nearest element on each side of them (within one and a half card sizes). */
	const dotsNeighbours = (pts: Pt[], els: Element[]): Element[] => {
		const b = boundsOf(pts);
		const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
		const upright = b.h >= b.w;
		const reach = typical * 1.5;
		const pick = (side: -1 | 1) => {
			let best: Element | undefined;
			let bestD = Infinity;
			for (const e of els) {
				const ec = center(e.rect);
				if (Math.sign((upright ? ec.x - c.x : ec.y - c.y)) !== side) continue;
				// Level with the dots: the element spans their middle across.
				if (upright ? c.y < e.rect.y - typical * 0.3 || c.y > e.rect.y + e.rect.h + typical * 0.3 : c.x < e.rect.x - typical * 0.3 || c.x > e.rect.x + e.rect.w + typical * 0.3) continue;
				const dist = touchDistance(e.rect, pts, false);
				if (dist <= reach && dist < bestD) {
					best = e;
					bestD = dist;
				}
			}
			return best;
		};
		return [pick(-1), pick(1)].filter((e): e is Element => !!e);
	};

	const applyConsequences = (els: Element[], signs: SchemaConseq[], hd: number): SchemaItem[] => {
		const itemsOf = new Map<Element, SchemaItem[]>();
		for (const e of els) itemsOf.set(e, e.kind === "card" ? [cardItem(e.card, hd)] : boxItems(e.region, hd));
		for (const [e, list] of itemsOf) for (const it of list) itemElement.set(it, e);
		const index = new Map(els.map((e, i) => [e, i]));
		// Which sign each element is a consequence of: the nearest sign it lies after.
		const sides = signs.map((s) => sidesOf(s, els));
		// Elements joined by dots are one row of siblings: a consequence takes all of them.
		const joined = new Map<Element, Element[]>();
		for (const d of dots) {
			let near = els.filter((e) => touchDistance(e.rect, d.pts, false) <= typical * 0.6);
			if (d.bracket && d.pts.length >= 2) near = bracketHeld(d.pts, els);
			else near = [...new Set([...near, ...dotsNeighbours(d.pts, els)])];
			for (const e of near) joined.set(e, [...new Set([...(joined.get(e) ?? [e]), ...near])]);
		}
		for (const side of sides) {
			for (const [e, dist] of [...side.after]) {
				for (const mate of joined.get(e) ?? []) if (!side.after.has(mate) && !side.before.includes(mate)) side.after.set(mate, dist);
			}
		}
		const parentSign = new Map<Element, number>();
		for (const e of els) {
			let best = -1;
			let bestD = Infinity;
			sides.forEach((side, i) => {
				const d = side.after.get(e);
				if (d !== undefined && d < bestD) {
					best = i;
					bestD = d;
				}
			});
			if (best >= 0 && sides[best]!.before.length) parentSign.set(e, best);
		}
		// Markers (or the last element before) that take each sign's consequences.
		const anchorOf = (i: number): Element | undefined => {
			const before = sides[i]!.before.filter((e) => !(parentSign.get(e) === i));
			return before.sort((a, b) => index.get(a)! - index.get(b)!).at(-1);
		};
		const markerOf = new Map<number, SchemaItem>();
		const top: SchemaItem[] = [];
		const placeAfter = new Map<Element, SchemaItem[]>();
		const lastItem = (e: Element) => itemsOf.get(e)!.at(-1);
		for (let i = 0; i < signs.length; i++) {
			const anchor = anchorOf(i);
			if (!anchor) continue;
			// An arrow from one card to another: what it leads to goes straight under that card (no line of its own).
			if (sides[i]!.direct) continue;
			const preset: ConseqPreset = signs[i]!.preset ?? input.defaultPreset ?? { kind: "text", text: consequenceText };
			if (preset.kind === "none") continue;
			const marker: SchemaItem = { text: preset.kind === "text" ? preset.text : preset.kind === "dot" ? "•" : "▪", marker: preset.kind, children: [] };
			markerOf.set(i, marker);
			const list = placeAfter.get(anchor) ?? [];
			list.push(marker);
			placeAfter.set(anchor, list);
		}
		const childrenOf = (e: Element): SchemaItem[] => {
			const host = lastItem(e);
			return host ? host.children : top;
		};
		// Each element goes into its sign's marker, under the last element before it, or stays here.
		const seen = new Set<Element>();
		const listFor = (e: Element): SchemaItem[] => {
			const i = parentSign.get(e);
			if (i === undefined) return top;
			const marker = markerOf.get(i);
			if (marker) return marker.children;
			const anchor = anchorOf(i);
			if (!anchor || anchor === e) return top;
			return childrenOf(anchor);
		};
		for (const e of els) {
			// Placed in element order; markers right after the element they follow.
			seen.add(e);
			const target = listFor(e);
			target.push(...itemsOf.get(e)!);
			const markers = placeAfter.get(e);
			if (markers) {
				const holder = parentSign.has(e) ? listFor(e) : top;
				holder.push(...markers);
			}
		}
		// What an arrow leads to comes in the order it is reached: the card at its tip first, then those joined to it by dots.
		const elementOf = new Map<SchemaItem, Element>();
		for (const [e, list] of itemsOf) for (const it of list) elementOf.set(it, e);
		signs.forEach((sign, i) => {
			if (sign.form !== "arrow") return;
			const marker = markerOf.get(i);
			const anchor = anchorOf(i);
			const list = marker ? marker.children : anchor && sides[i]!.direct ? childrenOf(anchor) : null;
			if (!list) return;
			const tip = sign.pts[sign.pts.length - 1]!;
			const key = (it: SchemaItem) => {
				const e = elementOf.get(it);
				return e ? rectDistance(e.rect, tip) : Infinity;
			};
			// Only this arrow's items are reordered, in the places they hold.
			const slots = list.map((it, k) => ({ it, k })).filter(({ it }) => {
				const e = elementOf.get(it);
				return !!e && parentSign.get(e) === i;
			});
			// Reading order, or its reverse when the arrow reaches the row from its far end (a tip in the middle keeps reading order).
			const inOrder = slots.map((x) => x.it);
			const reversed = [...inOrder].reverse();
			const sorted = inOrder.length > 1 && key(reversed[0]!) < key(inOrder[0]!) - 1e-6 ? reversed : inOrder;
			slots.forEach((slot, j) => (list[slot.k] = sorted[j]!));
		});
		return top;
	};

	const out: SchemaItem[] = [];
	for (const root of roots) out.push(...regionContent(root, 0));
	return liftHeadings(out);
}

// ---------- helpers ----------

function padded(r: Rect, pad: number): Rect {
	return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
}

function smallest<T extends { area: number }>(list: T[]): T | undefined {
	return list.sort((a, b) => a.area - b.area)[0];
}

function midpointOf(pts: readonly Pt[]): Pt {
	return pointAlong(pts, 0.5);
}

/** The point at share `t` of the polyline's length. */
function pointAlong(pts: readonly Pt[], t: number): Pt {
	let total = 0;
	for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
	let left = total * t;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]!;
		const b = pts[i]!;
		const l = Math.hypot(b.x - a.x, b.y - a.y);
		if (l >= left && l > 0) return { x: a.x + ((b.x - a.x) * left) / l, y: a.y + ((b.y - a.y) * left) / l };
		left -= l;
	}
	return pts[0]!;
}

/** Nearest distance between a rectangle and a line (0 when they cross). */
function touchDistance(r: Rect, line: Pt[], closed: boolean): number {
	const pts = closed ? [...line, line[0]!] : line;
	let best = Infinity;
	const corners = rectPoly(r);
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]!;
		const b = pts[i]!;
		if (segmentHitsRect(a, b, r)) return 0;
		for (const c of corners) best = Math.min(best, toPolyline([a, b], c));
		for (const p of [a, b]) {
			const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w));
			const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
			best = Math.min(best, Math.hypot(dx, dy));
		}
	}
	return best;
}

function segmentHitsRect(a: Pt, b: Pt, r: Rect): boolean {
	// Liang–Barsky clipping.
	let t0 = 0;
	let t1 = 1;
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const clip = (p: number, q: number) => {
		if (p === 0) return q >= 0;
		const t = q / p;
		if (p < 0) {
			if (t > t1) return false;
			if (t > t0) t0 = t;
		} else {
			if (t < t0) return false;
			if (t < t1) t1 = t;
		}
		return true;
	};
	return clip(-dx, a.x - r.x) && clip(dx, r.x + r.w - a.x) && clip(-dy, a.y - r.y) && clip(dy, r.y + r.h - a.y) && t0 <= t1;
}

/** Does the outline run through the rectangle (part of it inside, part outside)? */
function crosses(r: Rect, poly: Pt[]): boolean {
	const corners = rectPoly(r);
	const ins = corners.filter((c) => inside(poly, c)).length;
	return ins > 0 && ins < 4;
}

function toOutlineDistance(a: Pt[], b: Pt[]): number {
	let d = Infinity;
	for (const p of a) d = Math.min(d, toOutline(b, p).d);
	for (const p of b) d = Math.min(d, toOutline(a, p).d);
	return d;
}

function nearestCard(cards: SchemaCard[], p: Pt, typical: number): SchemaCard | undefined {
	let best: SchemaCard | undefined;
	let bestD = typical * 1.5;
	for (const c of cards) {
		const dx = Math.max(c.x - p.x, 0, p.x - (c.x + c.w));
		const dy = Math.max(c.y - p.y, 0, p.y - (c.y + c.h));
		const d = Math.hypot(dx, dy);
		if (d < bestD) {
			best = c;
			bestD = d;
		}
	}
	return best;
}

/** Left to right, then top to bottom: rows of things that sit side by side. */
export function orderRects<T>(list: T[], rectOf: (t: T) => Rect): T[] {
	const sorted = [...list].sort((a, b) => rectOf(a).y + rectOf(a).h / 2 - (rectOf(b).y + rectOf(b).h / 2));
	const rows: { top: number; bottom: number; items: T[] }[] = [];
	for (const t of sorted) {
		const r = rectOf(t);
		const row = rows.find((x) => overlapShare(x.top, x.bottom, r.y, r.y + r.h) >= 0.5);
		if (row) {
			row.items.push(t);
			row.top = Math.min(row.top, r.y);
			row.bottom = Math.max(row.bottom, r.y + r.h);
		} else rows.push({ top: r.y, bottom: r.y + r.h, items: [t] });
	}
	rows.sort((a, b) => a.top - b.top);
	return rows.flatMap((row) => row.items.sort((a, b) => rectOf(a).x - rectOf(b).x));
}

/** Sections in reading order, then reordered by the arrows on their bars. */
function orderZones(zones: Zone[], bars: SchemaBar[], tol: number): Zone[] {
	const base = orderRects(zones, (z) => z.bounds);
	const rank = new Map(base.map((z, i) => [z, i]));
	const after = new Map<Zone, Set<Zone | "start">>();
	for (const bar of bars) {
		for (const tip of bar.arrows ?? []) {
			const head = zones.find((z) => inside(z.poly, tip));
			if (!head) continue;
			// The tail: the point mirrored across the bar.
			let best = { d: Infinity, at: tip };
			for (let i = 1; i < bar.pts.length; i++) {
				const n = nearestOnSegmentLocal(tip, bar.pts[i - 1]!, bar.pts[i]!);
				if (n.d < best.d) best = n;
			}
			const mirror = { x: 2 * best.at.x - tip.x, y: 2 * best.at.y - tip.y };
			const tail = zones.find((z) => z !== head && inside(z.poly, mirror));
			if (best.d > tol * 50) continue;
			const set = after.get(head) ?? new Set();
			set.add(tail ?? "start");
			after.set(head, set);
		}
	}
	if (!after.size) return base;
	// Kahn's order, ties by reading order; sections an arrow comes from the outside go first.
	const out: Zone[] = [];
	const left = new Set(base);
	const ready = (z: Zone) => [...(after.get(z) ?? [])].every((t) => t === "start" || !left.has(t));
	while (left.size) {
		const starts = [...left].filter((z) => after.get(z)?.has("start") && ready(z));
		const pool = starts.length ? starts : [...left].filter(ready);
		const next = (pool.length ? pool : [...left]).sort((a, b) => rank.get(a)! - rank.get(b)!)[0]!;
		out.push(next);
		left.delete(next);
		if (starts.includes(next)) after.get(next)!.delete("start");
	}
	return out;
}

function nearestOnSegmentLocal(p: Pt, a: Pt, b: Pt): { at: Pt; d: number } {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len = dx * dx + dy * dy;
	const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
	const at = { x: a.x + dx * t, y: a.y + dy * t };
	return { at, d: Math.hypot(p.x - at.x, p.y - at.y) };
}

/** Elements on each side of a consequence sign (within its span), with their distance to it. */
function sidesOf(sign: SchemaConseq, els: Element[]): { before: Element[]; after: Map<Element, number>; direct?: boolean } {
	if (sign.form === "arrow" && els.length) {
		// Between two elements: from the one at its tail to the one at its tip.
		const t = sign.pts[0]!;
		const h = sign.pts[sign.pts.length - 1]!;
		const len = Math.hypot(h.x - t.x, h.y - t.y) || 1;
		const near = (p: Pt, not?: Element) => {
			let best: { e: Element; d: number } | null = null;
			for (const e of els) {
				if (e === not) continue;
				const d = rectDistance(e.rect, p);
				if (!best || d < best.d) best = { e, d };
			}
			return best && best.d <= len * 0.8 ? best : null;
		};
		const tail = near(t);
		const tip = near(h, tail?.e);
		if (tail && tip) return { before: [tail.e], after: new Map([[tip.e, tip.d]]), direct: true };
	}
	if (sign.form === "arrow") {
		// An arrow pointing at what follows: as a bar across its middle, as wide as three times its length.
		const t = sign.pts[0]!;
		const h = sign.pts[sign.pts.length - 1]!;
		const len = Math.hypot(h.x - t.x, h.y - t.y) || 1;
		const ux = (h.x - t.x) / len;
		const uy = (h.y - t.y) / len;
		const m = { x: (t.x + h.x) / 2, y: (t.y + h.y) / 2 };
		const half = len * 1.5;
		return sidesOf({ ...sign, form: "bar", pts: [{ x: m.x + uy * half, y: m.y - ux * half }, { x: m.x - uy * half, y: m.y + ux * half }], toward: h }, els);
	}
	const a = sign.pts[0]!;
	const b = sign.pts[sign.pts.length - 1]!;
	let ux = b.x - a.x;
	let uy = b.y - a.y;
	const len = Math.hypot(ux, uy) || 1;
	ux /= len;
	uy /= len;
	// The normal pointing where the arrow points.
	let nx = -uy;
	let ny = ux;
	if ((sign.toward.x - a.x) * nx + (sign.toward.y - a.y) * ny < 0) {
		nx = -nx;
		ny = -ny;
	}
	const before: Element[] = [];
	const after = new Map<Element, number>();
	for (const e of els) {
		const corners = rectPoly(e.rect);
		const along = corners.map((c) => (c.x - a.x) * ux + (c.y - a.y) * uy);
		// A brace's span reaches a little beyond its tips.
		const slack = sign.form === "brace" ? len * 0.15 : len * 0.05;
		if (overlapShare(Math.min(...along), Math.max(...along), -slack, len + slack) <= 0) continue;
		const side = corners.map((c) => (c.x - a.x) * nx + (c.y - a.y) * ny);
		if (Math.min(...side) >= 0) after.set(e, Math.min(...side));
		else if (Math.max(...side) <= 0) before.push(e);
	}
	return { before, after };
}

/** How far a point is from a rectangle (0 inside). */
function rectDistance(r: Rect, p: Pt): number {
	const dx = Math.max(r.x - p.x, 0, p.x - r.x - r.w);
	const dy = Math.max(r.y - p.y, 0, p.y - r.y - r.h);
	return Math.hypot(dx, dy);
}

/** The elements a bracket bar groups: those on its nearer side (above or left when even). */
function bracketSide(pts: readonly Pt[], near: Element[]): Element[] {
	const a = pts[0]!;
	const b = pts[pts.length - 1]!;
	const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	// The normal pointing up (or left for an upright bar).
	let nx = -(b.y - a.y) / len;
	let ny = (b.x - a.x) / len;
	if (ny > 0 || (Math.abs(ny) < 1e-9 && nx > 0)) {
		nx = -nx;
		ny = -ny;
	}
	const sideOf = (e: Element) => {
		const c = center(e.rect);
		return (c.x - a.x) * nx + (c.y - a.y) * ny;
	};
	const pos = near.filter((e) => sideOf(e) > 0);
	const neg = near.filter((e) => sideOf(e) <= 0);
	const avg = (l: Element[]) => (l.length ? l.reduce((s, e) => s + Math.abs(sideOf(e)), 0) / l.length : Infinity);
	return avg(neg) < avg(pos) ? neg : pos;
}

/** Headings that ended up under a bullet move up to the nearest heading (after its bullets). */
function liftHeadings(items: SchemaItem[]): SchemaItem[] {
	const walk = (item: SchemaItem): SchemaItem[] => {
		const lifted: SchemaItem[] = [];
		const kept: SchemaItem[] = [];
		for (const child of item.children) {
			const up = walk(child);
			kept.push(child);
			lifted.push(...up);
		}
		if (item.heading !== undefined) {
			// In Markdown a bullet after a heading would fall under it: plain items come first.
			const all = [...kept, ...lifted];
			item.children = [...all.filter((c) => c.heading === undefined), ...all.filter((c) => c.heading !== undefined)];
			return [];
		}
		const own = kept.filter((c) => c.heading !== undefined);
		item.children = kept.filter((c) => c.heading === undefined);
		return [...own, ...lifted];
	};
	const out: SchemaItem[] = [];
	for (const item of items) {
		out.push(item);
		out.push(...walk(item));
	}
	return out;
}
