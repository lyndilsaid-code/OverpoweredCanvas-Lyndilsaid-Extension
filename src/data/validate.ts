/**
 * Pure sanitizers for "x-opc" data. Reading never throws: invalid fields are dropped so modules
 * only ever see well-formed values. Writing (applyPatch) throws on invalid values, so a bug can
 * never put bad data into a canvas file.
 */
import { isFrameId } from "../geometry/frames";
import type { ConseqPreset, Pt, SchemaBar, SchemaBox, SchemaConseq, SchemaDots, SchemaHead, SchemaLink, SchemaShape } from "./schema-shapes";
import {
	ARROW_STYLES,
	CARD_FONTS,
	FONT_FAMILY, FONT_WEIGHTS,
	CARD_FONT_MAX,
	CARD_FONT_MIN,
	BORDER_STYLES,
	DIRECTIONS,
	MAP_LAYOUTS,
	EDGE_PATH_STYLES,
	EDGE_ROUTES,
	EDGE_SIDES,
	NODE_KINDS,
	SHAPES,
	STROKE_TOOLS,
	TEXT_ALIGNS,
	VERTICAL_ALIGNS,
	type Attach,
	type CropRect,
	type GuideData,
	type LayerInfo,
	type LayerSequence,
	type LayerStepInfo,
	type PresentationInfo,
	LAYER_CAMERAS,
	LAYER_REVEALS,
	type PageInfo,
	type LineData,
	type OpcEdge,
	type OpcNode,
	type OpcRoot,
	type Point,
	type QuerySpec,
	type StickyData,
	type NeatMove,
	type Stroke,
	type TypedWords,
	type TocArrangement,
	type PaperDivider,
	type PaperMark,
	type PaperPlace,
	type PaperSpec,
	PAPER_FORMAT_IDS,
	PAPER_PATTERNS,
	IMAP_SECTORS,
	IMAP_SHAPES,
	type ImapView,
	type ImapViewLook,
	IMAP_KIDS_SHOW,
	CARD_REP_KINDS,
	type CardRep,
	type InkNote,
	type InkSound,
	type InkTagged,
	type InkWords,
	TOC_LINES,
	type TocBlock,
	type TocSeparator,
	type TocSubGroup,
	type TocTree,
	type GridPagesData,
	type GridCut,
	type GridFlow,
	type GridPlace,
	type GridSplit,
	type SavedGridView,
} from "./schema";

/** Returns the cleaned value, or undefined when the input is unusable. */
export type Sanitizer<T> = (raw: unknown) => T | undefined;
export type Shape<T> = { readonly [K in keyof T]-?: Sanitizer<NonNullable<T[K]>> };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value) as unknown;
	return proto === Object.prototype || proto === null;
}

// ---------- primitives ----------

export const oneOf =
	<T extends string>(values: readonly T[]): Sanitizer<T> =>
	(raw) =>
		typeof raw === "string" && (values as readonly string[]).includes(raw) ? (raw as T) : undefined;

export const finite: Sanitizer<number> = (raw) => (typeof raw === "number" && Number.isFinite(raw) ? raw : undefined);

export const inRange =
	(min: number, max: number): Sanitizer<number> =>
	(raw) => {
		const n = finite(raw);
		return n !== undefined && n >= min && n <= max ? n : undefined;
	};

export const bool: Sanitizer<boolean> = (raw) => (typeof raw === "boolean" ? raw : undefined);
export const str: Sanitizer<string> = (raw) => (typeof raw === "string" ? raw : undefined);
export const nonEmptyStr: Sanitizer<string> = (raw) => (typeof raw === "string" && raw.length > 0 ? raw : undefined);

export const arrayOf =
	<T>(item: Sanitizer<T>, { min = 0, dropInvalid = true } = {}): Sanitizer<T[]> =>
	(raw) => {
		if (!Array.isArray(raw)) return undefined;
		const out: T[] = [];
		for (const entry of raw) {
			const clean = item(entry);
			if (clean === undefined) {
				if (!dropInvalid) return undefined;
				continue;
			}
			out.push(clean);
		}
		return out.length >= min ? out : undefined;
	};

export const recordOf =
	<T>(value: Sanitizer<T>): Sanitizer<Record<string, T>> =>
	(raw) => {
		if (!isPlainObject(raw)) return undefined;
		const out: Record<string, T> = {};
		for (const [k, v] of Object.entries(raw)) {
			const clean = value(v);
			if (clean !== undefined) out[k] = clean;
		}
		return Object.keys(out).length > 0 ? out : undefined;
	};

/** Keeps only known, valid fields. Returns undefined when nothing valid remains. */
export const objectOf =
	<T extends object>(shape: Shape<T>, { required = [] as (keyof T)[] } = {}): Sanitizer<T> =>
	(raw) => {
		if (!isPlainObject(raw)) return undefined;
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(shape) as (keyof T & string)[]) {
			if (!(key in raw)) continue;
			const clean = shape[key](raw[key]);
			if (clean !== undefined) out[key] = clean;
		}
		for (const key of required) if (!(key in out)) return undefined;
		return Object.keys(out).length > 0 ? (out as T) : undefined;
	};

/** Any JSON value (no NaN/Infinity, functions, cycles or class instances), up to a depth limit. */
export function isJsonSafe(value: unknown, depth = 32, seen = new Set<object>()): boolean {
	if (value === null) return true;
	switch (typeof value) {
		case "string":
		case "boolean":
			return true;
		case "number":
			return Number.isFinite(value);
		case "object": {
			if (depth <= 0 || seen.has(value)) return false;
			seen.add(value);
			const ok = Array.isArray(value)
				? value.every((v) => isJsonSafe(v, depth - 1, seen))
				: isPlainObject(value) && Object.values(value).every((v) => v === undefined || isJsonSafe(v, depth - 1, seen));
			seen.delete(value);
			return ok;
		}
		default:
			return false;
	}
}

export const jsonRecord: Sanitizer<Record<string, unknown>> = (raw) =>
	isPlainObject(raw) && isJsonSafe(raw) ? raw : undefined;

// ---------- schema pieces ----------

const point: Sanitizer<Point> = (raw) => {
	if (!Array.isArray(raw) || raw.length !== 2) return undefined;
	const x = finite(raw[0]);
	const y = finite(raw[1]);
	return x !== undefined && y !== undefined ? [x, y] : undefined;
};
export const points = arrayOf(point, { dropInvalid: false });

/** An object may say nothing and still count (an empty one is "as usual"); elsewhere it is dropped. */
const orEmpty =
	<T extends object>(of: Sanitizer<T>): Sanitizer<T> =>
	(raw) =>
		of(raw) ?? (isPlainObject(raw) ? ({} as T) : undefined);

const attach = objectOf<Attach>({ node: nonEmptyStr, side: oneOf(EDGE_SIDES) }, { required: ["node"] });
const arrow = oneOf(ARROW_STYLES);

const line = objectOf<LineData>(
	{ points: arrayOf(point, { min: 2, dropInvalid: false }), from: attach, to: attach, startArrow: arrow, endArrow: arrow },
	{ required: ["points"] },
);

const sticky = objectOf<StickyData>({ author: str, created: finite, footer: bool });

const unit = inRange(0, 1);
const crop: Sanitizer<CropRect> = (raw) => {
	const c = objectOf<CropRect>({ x: unit, y: unit, w: unit, h: unit }, { required: ["x", "y", "w", "h"] })(raw);
	return c && c.w > 0 && c.h > 0 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9 ? c : undefined;
};

const query = objectOf<QuerySpec>({
	tags: arrayOf(nonEmptyStr),
	folder: str,
	properties: arrayOf(objectOf<{ key: string; value?: string }>({ key: nonEmptyStr, value: str }, { required: ["key"] })),
	linksTo: arrayOf(nonEmptyStr),
	auto: bool,
});

/** Flat number arrays must hold whole tuples. */
const flatTuples =
	(tuple: number): Sanitizer<number[]> =>
	(raw) => {
		const arr = arrayOf(finite, { dropInvalid: false })(raw);
		return arr && arr.length % tuple === 0 ? arr : undefined;
	};

const stroke: Sanitizer<Stroke> = (raw) => {
	const s = objectOf<Stroke>(
		{
			id: nonEmptyStr,
			tool: oneOf(STROKE_TOOLS),
			color: nonEmptyStr,
			size: inRange(0.01, 10_000),
			opacity: unit,
			smoothing: unit,
			locked: bool,
			uniform: bool,
			grain: inRange(1e-4, 1000),
			dash: oneOf(["dash", "dot"] as const),
			pts: flatTuples(3),
			tilt: flatTuples(2),
			typed: (v) => {
				const t = objectOf<TypedWords>({ text: nonEmptyStr, font: nonEmptyStr, bold: bool, math: bool, at: flatTuples(4), was: arrayOf(stroke, { min: 1 }) }, { required: ["text", "font", "at", "was"] })(v);
				return t && t.at.length === 4 ? t : undefined;
			},
			neat: objectOf<NeatMove>({ turn: finite, k: inRange(1e-3, 1000), off: point, len: finite }, { required: ["turn", "k", "off", "len"] }),
		},
		{ required: ["id", "tool", "color", "size", "pts"] },
	)(raw);
	if (!s) return undefined;
	if (s.tilt && s.tilt.length / 2 !== s.pts.length / 3) delete s.tilt;
	return s;
};

/** A cell tree of the table of contents (at most 12 levels deep, 200 cells a level). */
function tocTree(raw: unknown, depth = 12): TocTree | undefined {
	if (typeof raw === "string") return raw.length > 0 ? raw : undefined;
	if (depth <= 0 || !isPlainObject(raw) || (raw.dir !== "row" && raw.dir !== "col") || !Array.isArray(raw.items) || raw.items.length > 200) return undefined;
	const items = raw.items.map((item) => tocTree(item, depth - 1)).filter((item): item is TocTree => item !== undefined);
	if (!items.length) return undefined;
	const group = tocSubGroup(raw.group);
	return group ? { dir: raw.dir, items, group } : { dir: raw.dir, items };
}
const hexColor: Sanitizer<string> = (raw) => (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : undefined);
const tocColor: Sanitizer<string> = (raw) => (typeof raw === "string" && /^(?:[1-9]|[12][0-9]|3[0-2]|#[0-9a-fA-F]{6})$/.test(raw) ? raw : undefined);
const tocStyle = { color: tocColor, width: inRange(0.5, 48), line: oneOf(TOC_LINES), radius: inRange(0, 48), card: nonEmptyStr, colorSet: bool, plain: bool };
const tocSubGroup = objectOf<TocSubGroup>({ id: nonEmptyStr, ...tocStyle }, { required: ["id"] });
const tocBlock = objectOf<TocBlock>({ id: nonEmptyStr, tree: (raw) => tocTree(raw), stack: bool, ...tocStyle }, { required: ["id", "tree"] });
const tocSeparator = objectOf<TocSeparator>({ arrow: bool, reverse: bool, full: bool, color: tocColor, width: inRange(0.5, 48), line: oneOf(TOC_LINES) });
const tocArrangement = objectOf<TocArrangement>({ rows: arrayOf(arrayOf(tocBlock, { min: 1 })) }, { required: ["rows"] });

const paperStack = objectOf<{ x: number; y: number; count?: number }>({ x: finite, y: finite, count: inRange(1, 999) }, { required: ["x", "y"] });
export const paperSpec = objectOf<PaperSpec>(
	{ format: oneOf(PAPER_FORMAT_IDS), landscape: bool, width: inRange(50, 2000), height: inRange(50, 2000), stacks: recordOf(paperStack), single: bool, free: bool, pattern: oneOf(PAPER_PATTERNS), desk: hexColor, ruleColor: hexColor, ruleWidth: inRange(0.5, 6), ruleGap: inRange(2, 30) },
	{ required: ["format"] },
);

const layerStep = objectOf<LayerStepInfo>({ layer: nonEmptyStr, reveal: oneOf(LAYER_REVEALS), camera: oneOf(LAYER_CAMERAS) }, { required: ["layer"] });
const layerSequence = objectOf<LayerSequence>({ steps: arrayOf(layerStep), reveal: oneOf(LAYER_REVEALS), camera: oneOf(LAYER_CAMERAS), base: arrayOf(nonEmptyStr) });

// ---- schema mode (root `schema`) ----
const schemaPt = objectOf<Pt>({ x: finite, y: finite }, { required: ["x", "y"] });
const schemaPts = (min: number) => arrayOf(schemaPt, { min });
const schemaLook = { look: nonEmptyStr, color: (raw: unknown) => (typeof raw === "string" && /^#[0-9a-f]{3,8}$/i.test(raw) ? raw : undefined), width: inRange(0.5, 24) };
const frameId = (raw: unknown) => (isFrameId(raw) && raw !== "" ? raw : undefined);
const schemaPlace = { f: frameId, page: nonEmptyStr };
const conseqPreset: Sanitizer<ConseqPreset> = (raw) => {
	if (!isPlainObject(raw)) return undefined;
	if (raw.kind === "text") return typeof raw.text === "string" ? { kind: "text", text: raw.text.slice(0, 200) } : undefined;
	return raw.kind === "dot" || raw.kind === "square" || raw.kind === "none" ? { kind: raw.kind } : undefined;
};
const SCHEMA_SHAPES: Record<SchemaShape["kind"], Sanitizer<SchemaShape>> = {
	box: objectOf<SchemaBox>({ id: nonEmptyStr, kind: oneOf(["box"] as const), pts: schemaPts(3), form: oneOf(["rect", "round", "ellipse", "poly"] as const), fit: bool, ...schemaLook, ...schemaPlace }, { required: ["id", "kind", "pts", "form"] }),
	bar: objectOf<SchemaBar>({ id: nonEmptyStr, kind: oneOf(["bar"] as const), pts: schemaPts(2), arrows: arrayOf(schemaPt), tags: arrayOf(objectOf<{ level: number; at: Pt }>({ level: inRange(1, 99), at: schemaPt }, { required: ["level", "at"] })), ...schemaLook, ...schemaPlace }, { required: ["id", "kind", "pts"] }),
	conseq: objectOf<SchemaConseq>({ id: nonEmptyStr, kind: oneOf(["conseq"] as const), pts: schemaPts(2), toward: schemaPt, form: oneOf(["bar", "brace", "arrow"] as const), preset: conseqPreset, thin: bool, ...schemaLook, ...schemaPlace }, { required: ["id", "kind", "pts", "toward", "form"] }),
	dots: objectOf<SchemaDots>({ id: nonEmptyStr, kind: oneOf(["dots"] as const), pts: schemaPts(1), bracket: bool, level: inRange(1, 99), ...schemaLook, ...schemaPlace }, { required: ["id", "kind", "pts"] }),
	head: objectOf<SchemaHead>({ id: nonEmptyStr, kind: oneOf(["head"] as const), at: schemaPt, card: nonEmptyStr, frame: oneOf(["tab", "corner"] as const), box: nonEmptyStr, ...schemaLook, ...schemaPlace }, { required: ["id", "kind", "at"] }),
	link: objectOf<SchemaLink>({ id: nonEmptyStr, kind: oneOf(["link"] as const), from: nonEmptyStr, to: arrayOf(nonEmptyStr), pts: schemaPts(2), same: bool, ...schemaLook, ...schemaPlace }, { required: ["id", "kind", "from", "to", "pts"] }),
};
const schemaShape: Sanitizer<SchemaShape> = (raw) => (isPlainObject(raw) && typeof raw.kind === "string" && raw.kind in SCHEMA_SHAPES ? SCHEMA_SHAPES[raw.kind as SchemaShape["kind"]](raw) : undefined);

const gridFlow = oneOf(["right", "around", "star", "both", "down", "sides", "left", "up"] as const);
const gridPlaces = recordOf(objectOf<GridPlace>({ x: inRange(-1e7, 1e7), y: inRange(-1e7, 1e7), inside: bool, font: inRange(6, 72), border: inRange(0, 12), scale: inRange(1e-6, 1e3), fit: inRange(1e-4, 100), via: oneOf(["right", "bottom", "left", "top"] as const) }, { required: ["x", "y"] }));

const gridPages: Shape<Omit<GridPagesData, "saved">> = {
	mode: oneOf(["sheets", "endless"] as const),
	paper: paperSpec,
	// A map none of whose grids has a place on the sheets still keeps the rest (its layout, its views).
	grids: orEmpty(gridPlaces),
	split: objectOf<GridSplit>(
		{ kind: oneOf(["auto", "hand"] as const), count: inRange(0, 1000), size: inRange(1, 100), both: bool, flow: gridFlow, cuts: arrayOf(objectOf<GridCut>({ dir: oneOf(["row", "col"] as const), at: finite, from: finite, to: finite }, { required: ["dir", "at", "from", "to"] })), real: bool },
		{ required: ["kind"] },
	),
	map: objectOf<{ flow?: GridFlow; grids?: Record<string, GridPlace> }>({ flow: gridFlow, grids: gridPlaces }),
	all: bool,
};

export const ROOT_SHAPE: Shape<OpcRoot> = {
	v: (raw) => {
		const n = finite(raw);
		return n !== undefined && Number.isInteger(n) && n >= 1 ? n : undefined;
	},
	frontmatter: jsonRecord,
	dir: oneOf(DIRECTIONS),
	presentation: objectOf<PresentationInfo>({ start: nonEmptyStr, last: nonEmptyStr, layers: layerSequence }),
	frameOrder: arrayOf(nonEmptyStr),
	layers: arrayOf(objectOf<LayerInfo>({ id: nonEmptyStr, name: str, hidden: bool, locked: bool }, { required: ["id", "name"] }), { min: 1 }),
	activeLayer: nonEmptyStr,
	inkWords: arrayOf(objectOf<InkWords>({ ids: arrayOf(nonEmptyStr, { min: 1 }), text: str, alt: str, own: bool }, { required: ["ids", "text"] })),
	inkData: str,
	inkTags: arrayOf(nonEmptyStr),
	inkTagged: arrayOf(objectOf<InkTagged>({ tags: arrayOf(nonEmptyStr, { min: 1 }), ids: arrayOf(nonEmptyStr, { min: 1 }) }, { required: ["tags", "ids"] })),
	mapLayouts: recordOf(oneOf(MAP_LAYOUTS)),
	imapShape: oneOf(IMAP_SHAPES),
	imapSectors: oneOf(IMAP_SECTORS),
	imapRatio: inRange(0.05, 1),
	imapLevels: arrayOf(inRange(0.05, 1), { min: 1 }),
	imapViews: arrayOf(
		objectOf<ImapView>(
			{
				id: nonEmptyStr,
				card: nonEmptyStr,
				name: str,
				looks: arrayOf(orEmpty(objectOf<ImapViewLook>({ name: str, shape: oneOf(IMAP_SHAPES), mode: oneOf(["alone", "hide"] as const) }))),
				look: inRange(0, 19),
			},
			{ required: ["id", "card"] },
		),
	),
	pages: arrayOf(objectOf<PageInfo>({ id: nonEmptyStr, anchor: nonEmptyStr, root: nonEmptyStr, parent: nonEmptyStr }, { required: ["id", "anchor", "root"] })),
	pageIndexCards: arrayOf(nonEmptyStr),
	childOrder: recordOf(arrayOf(nonEmptyStr)),
	tocLayouts: recordOf(tocArrangement),
	tocFrames: recordOf(recordOf(inRange(1, 999))),
	tocSeparators: recordOf(tocSeparator),
	tocLocked: bool,
	inkEmbeds: recordOf(arrayOf(nonEmptyStr, { min: 1 })),
	paper: paperSpec,
	paperView: bool,
	paperFolded: arrayOf(nonEmptyStr),
	gridPages: objectOf<GridPagesData>({ ...gridPages, saved: arrayOf(objectOf<SavedGridView>({ ...gridPages, id: nonEmptyStr, name: str, whole: bool }, { required: ["id", "name", "grids"] })) }, { required: ["grids"] }),
	rooms: recordOf((raw) => arrayOf(arrayOf(nonEmptyStr))(raw)?.slice(0, 4)),
	loci: str,
	paperDividers: recordOf(arrayOf(objectOf<PaperDivider>({ x1: inRange(0, 1), y1: inRange(0, 1), x2: inRange(0, 1), y2: inRange(0, 1) }, { required: ["x1", "y1", "x2", "y2"] }))),
	schema: arrayOf(schemaShape),
	paperBoxGrow: recordOf(objectOf<{ w: number; h: number }>({ w: inRange(0, 1e9), h: inRange(0, 1e9) }, { required: ["w", "h"] })),
	paperMarks: arrayOf(objectOf<PaperMark>({ id: nonEmptyStr, name: str, cx: finite, cy: finite, z: inRange(1e-300, 1e300), f: frameId, page: nonEmptyStr, folder: nonEmptyStr, level: inRange(1, 3) }, { required: ["id", "name", "cx", "cy", "z"] })),
};

export const NODE_SHAPE: Shape<OpcNode> = {
	kind: oneOf(NODE_KINDS),
	shape: oneOf(SHAPES),
	border: oneOf(BORDER_STYLES),
	borderWidth: inRange(0.5, 48),
	borderColor: (raw) => tocColor(raw),
	background: (raw) => tocColor(raw),
	autoBackground: bool,
	align: oneOf(TEXT_ALIGNS),
	valign: oneOf(VERTICAL_ALIGNS),
	fontSize: (raw) => {
		const n = finite(raw);
		return n !== undefined && n >= CARD_FONT_MIN && n <= CARD_FONT_MAX ? n : undefined;
	},
	font: oneOf(CARD_FONTS),
	fontFamily: (raw) => (typeof raw === "string" && FONT_FAMILY.test(raw.trim()) ? raw.trim() : undefined),
	fontWeight: (raw) => {
		const n = finite(raw);
		return n !== undefined && (FONT_WEIGHTS as readonly number[]).includes(n) && n !== 400 ? n : undefined;
	},
	header: (raw) => {
		const n = finite(raw);
		// -1: never a header (wins over the automatic header rules).
		return n !== undefined && Number.isInteger(n) && n >= -1 && n <= 6 ? n : undefined;
	},
	dir: oneOf(DIRECTIONS),
	autoResize: bool,
	autoWidth: bool,
	autoFit: bool,
	autoWrap: bool,
	sizedByHand: bool,
	anchor: str,
	inkText: objectOf<{ card: number; text: number }>({ card: inRange(1, 100000), text: inRange(1, 100000) }, { required: ["card", "text"] }),
	drawingCard: bool,
	linkSign: bool,
	edgeAt: str,
	innerOf: str,
	paperCard: bool,
	// A sticky note with nothing set yet is an empty record: still a note.
	inkNote: orEmpty(objectOf<InkNote>({ link: bool, ink: arrayOf(nonEmptyStr), ring: bool, text: str, paper: oneOf(PAPER_PATTERNS), keepZoom: bool, twin: nonEmptyStr, sound: objectOf<InkSound>({ len: inRange(0, 1e6), said: recordOf(finite) }, { required: ["len"] }), place: objectOf<PaperPlace>({ cx: finite, cy: finite, z: inRange(1e-300, 1e300), f: frameId, page: nonEmptyStr }, { required: ["cx", "cy", "z"] }) })),
	ghostOf: str,
	motherCopy: bool,
	cardPattern: oneOf(PAPER_PATTERNS),
	rep: objectOf<CardRep>({ kind: oneOf(CARD_REP_KINDS), ids: arrayOf(nonEmptyStr), cells: arrayOf(arrayOf(str, { dropInvalid: false })), cap: nonEmptyStr, last: str }, { required: ["kind", "ids", "cells", "last"] }),
	locked: bool,
	breakpoint: finite,
	collapsed: bool,
	styles: recordOf(str),
	fill: nonEmptyStr,
	stroke: nonEmptyStr,
	strokeWidth: inRange(0, 1000),
	opacity: unit,
	rotation: inRange(-360, 360),
	line,
	sticky,
	crop,
	pdf: objectOf<{ pinned: boolean }>({ pinned: bool }, { required: ["pinned"] }),
	portal: objectOf<{ open: boolean }>({ open: bool }, { required: ["open"] }),
	kanban: objectOf<{ key: string; value: string }>({ key: nonEmptyStr, value: str }, { required: ["key", "value"] }),
	query,
	queryOwner: nonEmptyStr,
	strokes: arrayOf(stroke),
	inkScale: (raw) => {
		const n = finite(raw);
		return n !== undefined && n > 0 && n <= 1e6 ? n : undefined;
	},
	inkOffset: point,
	inkFrame: (raw) => (isFrameId(raw) && raw !== "" ? raw : undefined),
	inkAt: point,
	cardFrame: (raw) => (isFrameId(raw) && raw !== "" ? raw : undefined),
	cardPos: point,
	cardAt: point,
	cardSize: (raw) => (Array.isArray(raw) && raw.length === 4 && raw.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0) ? (raw as OpcNode["cardSize"]) : undefined),
	cardScale: (raw) => {
		const n = finite(raw);
		return n !== undefined && n > 0 && n !== 1 ? n : undefined;
	},
	guide: objectOf<GuideData>({ axis: oneOf(["h", "v"] as const), angle: inRange(0, 180), width: inRange(0.5, 200) }, { required: ["axis", "width"] }),
	layer: nonEmptyStr,
	page: nonEmptyStr,
	slide: bool,
	revealLayers: arrayOf(nonEmptyStr, { min: 1 }),
	smartGroup: nonEmptyStr,
	mapScale: inRange(0.001, 1000),
	cellColor: (raw) => tocColor(raw),
	cellKidsColor: (raw) => tocColor(raw),
	mapDir: oneOf(["right", "left", "up", "down"] as const),
	mapKidsShape: oneOf(IMAP_SHAPES),
	mapKidsShow: oneOf(IMAP_KIDS_SHOW),
	flash: objectOf<{ due: number; ivl: number; ease: number; reps: number; lapses: number }>(
		{ due: finite, ivl: inRange(0, 36500), ease: inRange(1, 10), reps: inRange(0, 1e6), lapses: inRange(0, 1e6) },
		{ required: ["due", "ivl", "ease", "reps", "lapses"] },
	),
	mapNear: objectOf<{ of: string; map?: Point; near?: Point }>({ of: nonEmptyStr, map: point, near: point }, { required: ["of"] }),
	mapHang: objectOf<{ on: string; piece: 0 | 1 | 2; t: number }>(
		{ on: nonEmptyStr, piece: (raw) => (raw === 0 || raw === 1 || raw === 2 ? raw : undefined), t: inRange(0, 1) },
		{ required: ["on", "piece", "t"] },
	),
};

export const EDGE_SHAPE: Shape<OpcEdge> = {
	path: oneOf(EDGE_PATH_STYLES),
	arrows: objectOf<{ from?: (typeof ARROW_STYLES)[number]; to?: (typeof ARROW_STYLES)[number] }>({ from: arrow, to: arrow }),
	route: oneOf(EDGE_ROUTES),
	waypoints: arrayOf(point, { min: 1, dropInvalid: false }),
	labelT: unit,
	width: inRange(0.5, 48),
	floating: objectOf<{ from?: boolean; to?: boolean }>({ from: bool, to: bool }),
	order: finite,
	portalTarget: objectOf<{ end: "from" | "to"; nodeId: string }>(
		{ end: oneOf(["from", "to"] as const), nodeId: nonEmptyStr },
		{ required: ["end", "nodeId"] },
	),
	styles: recordOf(str),
	auto: bool,
	bent: bool,
};

export const readRoot: Sanitizer<OpcRoot> = objectOf(ROOT_SHAPE, { required: ["v"] });
/**
 * Reads are cached per stored object: stored extra data is replaced on every write, never changed
 * in place (see access.ts), so the same object always cleans to the same result. Checking every
 * stroke point again on each read made modules that look at all cards (several times per pen
 * stroke) scale with the amount of handwriting on the board. A cheap signature (each key and its
 * value or reference) still notices an object changed in place. Callers get a shallow copy.
 */
function cachedReader<T extends object>(shape: Shape<T>): (raw: unknown) => T {
	const cache = new WeakMap<object, { sig: unknown[]; clean: T }>();
	const read = objectOf(shape);
	return (raw) => {
		if (!isPlainObject(raw)) return read(raw) ?? ({} as T);
		const sig: unknown[] = [];
		for (const key of Object.keys(raw)) sig.push(key, raw[key]);
		const hit = cache.get(raw);
		if (hit && hit.sig.length === sig.length && hit.sig.every((v, i) => v === sig[i])) return { ...hit.clean };
		const clean = read(raw) ?? ({} as T);
		cache.set(raw, { sig, clean });
		return { ...clean };
	};
}

export const readNode: (raw: unknown) => OpcNode = cachedReader(NODE_SHAPE);
export const readEdge: (raw: unknown) => OpcEdge = cachedReader(EDGE_SHAPE);

export class InvalidExtraDataError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidExtraDataError";
	}
}

/**
 * Applies a patch to stored extra data without mutating it.
 * - `undefined` in the patch removes a field; values equal to `defaults` are removed too.
 * - Fields not in the patch (including ones this version doesn't know) are kept as-is.
 * - Throws InvalidExtraDataError on unknown fields or invalid values.
 * Returns undefined when nothing is left to store.
 */
export function applyPatch<T extends object>(
	existing: unknown,
	patch: Partial<T>,
	shape: Shape<T>,
	defaults: Readonly<Partial<T>> = {} as Readonly<Partial<T>>,
): Record<string, unknown> | undefined {
	const next: Record<string, unknown> = isPlainObject(existing) ? { ...existing } : {};
	for (const [key, value] of Object.entries(patch)) {
		const sanitize = (shape as Record<string, Sanitizer<unknown> | undefined>)[key];
		if (!sanitize) throw new InvalidExtraDataError(`Unknown field "${key}"`);
		if (value === undefined) {
			delete next[key];
			continue;
		}
		const clean = sanitize(value);
		if (clean === undefined || !isJsonSafe(clean)) throw new InvalidExtraDataError(`Invalid value for "${key}": ${safeStringify(value)}`);
		if (Object.is(clean, (defaults as Record<string, unknown>)[key])) delete next[key];
		else next[key] = clean;
	}
	return Object.keys(next).length > 0 ? next : undefined;
}

function safeStringify(value: unknown): string {
	try {
		return JSON.stringify(value)?.slice(0, 200) ?? String(value);
	} catch {
		return String(value);
	}
}
