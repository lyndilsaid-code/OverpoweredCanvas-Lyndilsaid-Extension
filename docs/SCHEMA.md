# The `x-opc` data schema

Canvas files stay **JSON Canvas 1.0**. Everything this plugin adds lives in one namespaced
property, `"x-opc"`, on nodes, edges and the file root. Types: `src/data/schema.ts`.
Validation: `src/data/validate.ts`. Current version: **1**.

## Rules

1. **Standard node types only.** Sticky notes, shapes, free lines and ink are stored as `text`
   (or `group`) nodes with `x-opc.kind`. Vanilla Obsidian drops nodes of unknown types on save
   (see INTERNALS.md → `importData`), so a custom type would lose data.
2. **Only non-default values are stored.** Defaults are listed in `NODE_DEFAULTS` /
   `EDGE_DEFAULTS`; writing a default removes the field, and an empty `x-opc` removes the key.
3. **Immutable writes.** Never mutate an `x-opc` object in place — undo snapshots share it.
   All writes go through `ctx.data.node(n).set(patch)` / `.edge(e)` / `.root(canvas)`.
4. **Validated both ways.** Reads drop invalid fields (modules only see clean data). Writes
   throw on invalid values, which rolls back the whole transaction.
5. **Unknown fields are kept.** A field this version doesn't know (written by a newer version)
   is never removed by a write.
6. **Graceful fallback in vanilla Obsidian.** Where a standard field can approximate our data,
   we write it too — e.g. a custom arrow style also sets `fromEnd`/`toEnd` to `arrow`/`none`.
   Text alignment is logical (`start`/`center`/`end`, plus `justify`) so it stays correct in RTL.
7. **Mind-map structure is not stored**; parent/child is derived from edge direction.

## Versioning and migrations

- The root carries `"x-opc": { "v": <n> }` once any root data exists. A file with no root
  object is treated as the current version.
- A migration upgrades a whole file from `v` to `v + 1` (`src/data/migrations/`), is pure,
  and has unit tests. Files are migrated in memory on load and written back on the next save.
- A file from a **newer** version is read but never written: every write is refused and the
  user gets a notice (data safety).

## Types (version 1)

```ts
interface OpcRoot {                       // file root "x-opc"
  v: 1;
  frontmatter?: Record<string, unknown>;  // canvas properties (tags, aliases, cssclasses, …)
  dir?: "ltr" | "rtl" | "auto";           // overrides the global direction
  presentation?: {
    start?: string; last?: string;        // slides along edges: start slide, where it last stopped
    layers?: {                            // presentation by layers (absent: every layer shown, bottom to top)
      steps?: { layer: string; reveal?: "accumulate" | "replace"; camera?: "keep" | "layer" | "canvas" }[];
      reveal?: "accumulate" | "replace";  // default for steps without their own; default "accumulate"
      camera?: "keep" | "layer" | "canvas"; // default "canvas"
      base?: string[];                    // layer ids shown throughout (never also a step)
    };
  };
  frameOrder?: string[];                  // group ids, Frames panel order
  layers?: { id: string; name: string; hidden?: boolean; locked?: boolean }[];  // bottom to top
  activeLayer?: string;                   // layer id that new items go to
  imapShape?: one of IMAP_SHAPES (src/data/schema.ts: "right", "both", "outline", "organic", "fan", "shelves", "mix"…); // Infinite mind map: this map's layout (absent = the settings')
  imapRatio?: number; // Infinite mind map: each level this much of the level above, for cards without their own mapScale (0.05-1; absent = 1)
  imapLevels?: number[]; // Infinite mind map: each generation's size against its mother's (0.05-1), first one under the start first, the last goes on; wins over imapRatio
  imapSectors?: "off" | "light" | "medium" | "strong"; // Infinite mind map, organic layout: how much whole branches shrink round their card (absent = "medium")
  imapViews?: { id: string; card: string; name?: string; looks?: { name?: string; shape?: <imapShape>; mode?: "alone" | "hide" }[]; look?: number }[]; // Infinite mind map: saved views (a card's branch shown alone; `looks` = ways to show it, `look` = the one used last); the index orders them by the map's outline
  mapLayouts?: Record<string, MapLayout>; // root card id → layout last applied to its map (Auto layout,
                                          // or built from a note); a card dropped into the map re-arranges it
  pages?: { id: string; anchor: string; root: string; parent?: string }[];
                                          // Pages: `anchor` = the card left in the parent page (absent parent =
                                          // main page), `root` = the page's first card (a copy of the anchor)
  pageIndexCards?: string[];              // text cards listing every page and subpage as links (kept up to date)
  childOrder?: Record<string, string[]>;  // parent card id → its children in outline order (sibling order).
                                          // Written by drops on "Add as child / sibling", Tab / Enter, the column
                                          // view's + buttons, a hand move among siblings, a radial layout and a
                                          // note's outline; read by every layout, the walk, the column view and
                                          // the Markdown export. Children it doesn't name keep their board place.
                                          // Not copied into a note's data block (the outline is the order).
  tocLayouts?: Record<string, {           // Table of contents, free arrangement: parent card id (or
    rows: { id: string; tree: TocTree; stack?: true; color?: string; width?: number; line?: "solid" | "dashed" | "dotted"; radius?: number; card?: string; plain?: true }[][];
                                          // (plain: no group, only cards sharing one cell: no outline, color or name)
                                          // Cells "sep:<id>" are separators (`tocSeparators`); "sep:=<id>" double lines, drawn
                                          // with the grid's own lines, with no entry in `tocSeparators`
                                          // ("page:<id>", "page:" = main page's top level). Outline: color = canvas color
                                          // "1"–"6", theme slot "7"–"32" or "#rrggbb"; width / radius px (absent: settings)
  }>;                                     // → rows of cells; a block is one cell or a cell group (outline color
                                          // "1"–"6" or "#rrggbb"). TocTree = card id | { dir: "row" | "col";
                                          // items: TocTree[]; group?: { id; color?; width?; line?; radius?; card?; plain? } } (cells
                                          // beside / below each other; with `group`: a sub-group, its own
                                          // outline inside the block's group, nested at any depth). stack: cells
                                          // placed beside / below a cell of its own, no group and no outline.
                                          // card: a named group's name, a canvas group on the board (its
                                          // label the name) holding the group's cells (named-groups module).
  tocLocked?: boolean;                    // table of contents: layout locked (no cell or group moves)
  inkEmbeds?: Record<string, string[]>;   // drawing embeds: SVG file path → the drawing cards it shows; the
                                          // file is written again when one of them changes (drawing module)
  paper?: {                               // page format (paper module); absent = the infinite canvas
    format: "A3" | "A4" | "A5" | "Letter" | "Legal" | "custom";
    landscape?: boolean;
    width?: number; height?: number;      // custom size, millimetres (50–2000)
    stacks?: Record<string, { x: number; y: number; count?: number }>;
                                          // page of the canvas ("" = main) → top-left of its stack of sheets
                                          // (board px, 1 mm = 96/25.4 px) and sheets added by hand
    single?: boolean;                     // Infinite paper: one sheet at a time (view kept on the sheet)
    free?: boolean;                       // Infinite paper: paper without limits around the sheets too (ink not cut)
    pattern?: "grid" | "lines" | "dots";  // ruling of the sheets, 5 mm apart (absent = plain)
    desk?: string;        // #rrggbb around the sheets in the Infinite paper (absent = theme gray)
    ruleColor?: string;   // #rrggbb of the ruling (absent = theme border color)
    ruleWidth?: number;   // ruling line width, 0.5–6 px on screen (absent = 1)
    ruleGap?: number;     // ruling gap in mm, 2–30 (absent = 5; lines 1.5×)
  };
  paperView?: boolean;                    // the canvas opens straight in the Infinite paper
  paperFolded?: string[];                // infinite paper: collapsed frames ("card#2") and groups (grid group id)
  gridPages?: { mode?: "sheets" | "endless"; grids: Record<cardId, { x: number; y: number; inside?: boolean; scale?: number; fit?: number; border?: number }>; paper?: PaperSpec; split?: GridSplit; map?: { flow?: GridFlow; grids? }; all?: boolean; saved?: SavedGridView[] }; // grid pages (`split`: how the sheets were last made, cut lines included; `map`: the whole map on one endless page, its layout and, once moved by hand, its places; `all`: later grids find a place by themselves; `saved`: named views, each the same data plus id, name and `whole`, their page ink on `~grid-pages:<id>` / `~grid-map:<id>`; `paper`: the sheets' look, as root `paper`, absent = plain A4; `fit`: size of a grid inside its mother's cell, next to hers; ink on the sheets is on the private page "~grid-pages", never shown on the board): where each card's grid is (page px, sheets stacked with a gap), shown inside its mother's grid, its own scale (absent: as its mother grid, never wider or taller than a sheet) and line thickness (absent: the mother grid's); `font` of older versions is kept but not used
  rooms?: Record<cardId | "*", cardId[][]>; // 3D view rooms: for each room (a card with children; "*" = the hall holding several first cards) the cards on its 4 walls (front, right, back, left), in order; cards not listed go on the emptiest wall
  roomsOneWall?: Record<cardId | "*", cardId[][]>; // the same with all cards on the front wall (option roomWalls "one"): only the first list is used
  loci?: string;                          // 3D view, furnished rooms: which object, furniture and kind of room each card has; 9 letters a card (5: hash of its id, 2: object and color, 1: furniture, 1: room), see space-3d/loci.ts. Written without an undo step
  paperDividers?: Record<string, { x1: number; y1: number; x2: number; y2: number }[]>; // infinite paper: lines dividing a frame or group (box id), ends as fractions of its box
  schema?: SchemaShape[]; // schema mode (src/data/schema-shapes.ts): boxes, bars (arrows, + tags), consequence signs (bar / brace / arrow, preset), dots (bracket: a ⊢—⊣ bar keeping a row together), H marks, connectors card→box or box→box (same: same level, else one level down); each with f (nested frame) and page; look (a preset id, or "auto" = the preset of its level, worked out when drawn), color, width; boxes: fit (automatic mode: the outline follows the cards it holds); H marks: frame "tab" (card = title of box `box`, in a tab on its top border) or "corner" (card = title of the section it sits in, framed in its top-left corner)
  paperMarks?: { id: string; name: string; cx: number; cy: number; z: number; f?: string; page?: string; folder?: string; level?: number }[]; // f: nested frame of cx/cy/z (see inkFrame); level (1 to 3): a line of the contents, not a bookmark
  inkTags?: string[]; // tags of the whole note, without "#"
  inkTagged?: { tags: string[]; ids: string[] }[]; // tags of lassoed strokes (their ids; typed words keep the ids of their handwriting)
                                          // Infinite paper bookmarks: a named place + zoom (page = Pages page,
                                          // folder = "a/b" path)
}

// "right" | "left" | "down" | "up" | "balanced" | "radial" | "layered-right" | "layered-left" |
// "layered-down" | "layered-up" | "grid". "right"/"left" are logical (mirrored in RTL canvases).
// Written by Auto layout and by Canvas ⇄ Markdown; read when a note changes a map's structure,
// so the map is re-arranged the same way. A map without an entry is hand-arranged.

interface OpcNode {
  kind?: "sticky" | "shape" | "line" | "ink" | "text" | "guide";  // absent = ordinary node
  shape?: FlowchartShape | StandaloneShape;
  border?: "solid" | "dotted" | "dashed" | "none";
  align?: "start" | "center" | "end" | "justify";
  valign?: "top" | "middle" | "bottom";   // absent = top (stickies: middle)
  mapScale?: number;                      // infinite map: branch size vs the level above (0.001–4); absent = 1
  cellColor?: string;                     // indented table: background of the card's cell (canvas color or #rrggbb); absent = the table's colors
  cellKidsColor?: string;                 // indented table: background of the cells of the card's children
  mapDir?: "right" | "left" | "up" | "down"; // infinite map: where the branch grows; absent = as its parent
  mapKidsShape?: one of IMAP_SHAPES (src/data/schema.ts: "right", "both", "outline", "fan", "shelves", "mix"…); // infinite map: this card's children laid out so (over the map's layout)
  mapKidsShow?: "table" | "grid";        // infinite map: the card also shows its children inside, one column per branch
  flash?: { due: number; ivl: number; ease: number; reps: number; lapses: number }; // flash cards: due = local day number, ivl = days, ease ≥ 1.3, reps in a row, lapses (spaced repetition)
  mapNear?: { of: string; map?: [x, y]; near?: [x, y] }; // infinite map, one card at a time: put by hand; its middle from the middle of its mother `of` (her units), per way to place the cards
  mapHang?: { on: string; piece: 0 | 1 | 2; t: number }; // infinite map: hangs on the connector to sibling `on` (piece 0 out of the parent, 1 stem, 2 into the sibling; t 0–1 along it)
  fontSize?: number;                      // text size in px (6–200); absent = the canvas's size
  fontWeight?: number;                    // 100 (thin) to 900 (black), steps of 100; absent = regular
  font?: "hand" | "serif" | "sans" | "mono"; // the card's font; absent = the canvas's own
  header?: number;                        // header card: a heading in the Markdown note; 0 = automatic level,
                                          // -1 = never a header (wins over the automatic header rules),
                                          // 1–6 = its own (only deeper than automatic). Text starting with
                                          // "## " counts as a header too, at that level.
  dir?: "ltr" | "rtl" | "auto";
  autoResize?: boolean;                   // grow in height with the text
  autoWidth?: boolean;                    // grow in width (no wrapping) and height
  autoFit?: boolean;                      // width fits the text up to the auto-resize max width, then wraps; height follows
  autoWrap?: boolean;                     // with autoWidth: grows only up to the auto-resize max width, then wraps
  sizedByHand?: boolean;                  // resized by hand: "Fit text (soft)" leaves it alone
  anchor?: string;                        // ink carriers: id of the card the strokes are drawn on (moves / copies / deletes with it)
  inkText?: { card: number; text: number }; // a card written on by hand: the width of its lines of text (px of its content) at card width `card`, kept so words stay under the ink
  drawingCard?: boolean;                  // a card made for a drawing ("Embed into a new card"): ink stuck to it stretches with it
  linkSign?: boolean;                     // a page link made as a sign (Infinite paper): only the link, drawn as a small round icon
  cardPattern?: "grid" | "lines" | "dots"; // the card's background (squares, lines, dots), on the board and in every view
  rep?: { kind: "table" | "columns"; ids: string[]; cells: string[][]; cap?: string; last: string }; // Infinite paper "Show as" table: the cards it shows (and their children), the card of each cell, the title card, the table last written (to read what was typed in it)
  paperCard?: boolean;                    // Infinite paper: a page link card that holds its page as a paper of its own (picture inside)
  ghostOf?: string;                       // Infinite paper: copy of a card of another page where a connector went on to this page (hidden in the map of all pages)
  motherCopy?: boolean;                   // Infinite paper: with ghostOf, a copy of the mother card beside her children (outside the hierarchy; her connectors drawn through it)
  locked?: boolean; breakpoint?: number; collapsed?: boolean;
  styles?: Record<string, string>;        // custom style attributes → data-* attributes
  fill?: string; stroke?: string; strokeWidth?: number; opacity?: number; rotation?: number;
  line?: { points: [number, number][]; from?: Attach; to?: Attach; startArrow?: ArrowStyle; endArrow?: ArrowStyle };
  sticky?: { author?: string; created?: number; footer?: boolean };
  crop?: { x: number; y: number; w: number; h: number };   // normalized 0–1
  pdf?: { pinned: boolean };              // left by PDF annotation (docs/REMOVED.md): kept as it is, nothing reads it; the page itself is the standard `subpath`
  portal?: { open: boolean };
  kanban?: { key: string; value: string };
  query?: { tags?: string[]; folder?: string; properties?: { key: string; value?: string }[]; linksTo?: string[]; auto?: boolean };
  queryOwner?: string;
  strokes?: Stroke[];                     // only on kind: "ink"
  inkScale?: number;                      // ink drawn in the Infinite paper: board units per stored unit (a power of two); absent = 1
  inkOffset?: [number, number];           // with inkScale: exact origin of the strokes from the node's corner (board units)
  inkFrame?: string;                      // ink drawn deep in the Infinite paper: nested frame "i,j/i,j/…" (each level 2^16 finer, cells 16 units of the parent); then inkOffset is the origin IN that frame and inkScale frame units per stored unit; the node box is approximate
  cardScale?: number;                     // a card made deep in the Infinite paper: board units per unit of its content (text size, padding), below 1 (made deep, or shrunk with the lasso) or above (grown with the lasso); its box is its real board size
  cardFrame?: string;                     // a card placed deep in the Infinite paper: its nested frame (as inkFrame); the node box is approximate
  cardPos?: [number, number];             // with cardFrame: its top-left corner IN that frame
  cardAt?: [number, number];              // with cardFrame: the node's corner when cardPos was stored (moved on the board since: moves by as much)
  cardSize?: [number, number, number, number]; // with cardFrame: exact width and height there, and the (rounded) board size they had
  inkAt?: [number, number];               // with inkFrame: the node's corner when the ink was stored (a node moved on the board moves its ink by as much)
  guide?: { axis: "h" | "v"; angle?: number; width: number };  // only on kind: "guide"; angle 0–180°, clockwise
  layer?: string;                         // layer id; absent or unknown = bottom layer
  page?: string;                          // page id (root `pages`); absent = the main page
  slide?: boolean;                        // a presentation slide (group)
  revealLayers?: string[];                // layer ids revealed when a presentation (edges, frames) reaches this card
  smartGroup?: string;                    // smart group id: cards sharing it select and move as one
                                          // (no frame); copies get a fresh id, a lone copy none
}

interface OpcEdge {
  path?: "solid" | "dotted" | "short-dashed" | "long-dashed";
  arrows?: { from?: ArrowStyle; to?: ArrowStyle };
  route?: "bezier" | "straight" | "orthogonal" | "astar";
  waypoints?: [number, number][];         // absolute; override `route`
  labelT?: number;                        // 0–1 along the path
  floating?: { from?: boolean; to?: boolean };
  order?: number;                         // presentation order
  portalTarget?: { end: "from" | "to"; nodeId: string };
  styles?: Record<string, string>;
  auto?: boolean;                         // made by auto-edges from a frontmatter property
  bent?: boolean;                         // `route` was set by auto layout (no clear side); a later layout may clear it
}

interface Stroke {
  id: string; tool: "pen" | "pencil" | "marker" | "highlighter";
  color: string; size: number; opacity?: number; smoothing?: number; locked?: boolean;
  uniform?: boolean; // drawn without pressure sensitivity: one width all along
  dash?: "dash" | "dot"; // the line in dashes or dots, as long as its width asks; absent: whole
  grain?: number;    // pencil with grain: side of one point of the paper (stored units); absent: plain pencil
  pts: number[];   // flat [x, y, pressure, …] relative to the carrier node
  tilt?: number[]; // flat [tiltX, tiltY, …], one pair per point
}
```

Flowchart shapes: `terminal`, `process`, `decision`, `input-output`, `on-page-reference`,
`predefined-process`, `document`, `database`, `pill`.
Standalone shapes: `rectangle`, `rounded-rectangle`, `ellipse`, `diamond`, `triangle`,
`parallelogram`, `trapezoid`, `pentagon`, `hexagon`, `octagon`, `star`, `cross`, `heart`,
`cylinder`, `cloud`, `speech-bubble`, `callout`, `block-arrow-left|right|up|down|double`.
Arrow styles: `triangle`, `triangle-outline`, `halved-triangle`, `thin-triangle`, `diamond`,
`diamond-outline`, `circle`, `circle-outline`, `blunted`, `none`.

## Example

```json
{
  "nodes": [
    { "id": "a1", "type": "text", "text": "Start", "x": 0, "y": 0, "width": 240, "height": 80,
      "x-opc": { "shape": "terminal", "border": "dashed" } },
    { "id": "s1", "type": "text", "text": "Idea", "x": 300, "y": 0, "width": 200, "height": 200, "color": "#ffd43b",
      "x-opc": { "kind": "sticky", "sticky": { "created": 1760425200000 } } }
  ],
  "edges": [
    { "id": "e1", "fromNode": "a1", "fromSide": "right", "toNode": "s1", "toSide": "left", "toEnd": "arrow",
      "x-opc": { "arrows": { "to": "diamond" }, "route": "orthogonal", "labelT": 0.3 } }
  ],
  "x-opc": { "v": 1, "dir": "rtl", "frontmatter": { "tags": ["project"] } }
}
```

## Node kinds (Phase 5)

All kinds are `text` nodes, so vanilla Obsidian and other JSON Canvas apps still load them.

| kind | Stored | Without the plugin |
|---|---|---|
| `ink` | `strokes` (points relative to the node). Text is `✏️`. The node box always wraps its strokes (re-fitted after every edit). | A small card with ✏️ |
| `line` | `line.points` relative to the node, `from`/`to` attachments, arrowheads; `strokeWidth`; color in the standard `color` field. | An empty card where the line was |
| `shape` | `shape`, `fill` (`"solid"`, `"none"`, a hex color; absent = light tint), `strokeWidth`, `opacity`, `rotation`; color in `color`. | A card with the shape's text |
| `sticky` | Color in `color` (hex, any color), optional `sticky: { author, created, footer }`. | A colored card |
| `text` | Floating text: an ordinary text card drawn without background or border, usually with `autoWidth`. | An ordinary text card |
| `guide` | Infinite line: `guide: { axis, width }`, color in `color`. The node is a small handle on the line; the line itself is drawn across the whole board. | A small empty card |

Other Phase 5 fields: `crop` on image file nodes (normalized rectangle; the image file is never
changed) and `locked` on any node.

**Neat handwriting:** a stroke with `typed` is shown as words in a font: its `pts` are only the corners and the middle
line of the words' box (so every tool moves and scales it as a stroke), `typed.was` keeps the handwriting and `typed.at` the box it
belongs to; putting it back fits the handwriting to the box as it is now. A stroke with `neat` was straightened: `neat` is
the way back to how it was written. Readers that know neither still see strokes.
With `typed.math`, `typed.text` is a formula in a small part of LaTeX (`src/geometry/math.ts`), drawn to fill the box; a table is
`\begin{table}…\end{table}` with `&` and `\\` between its cells.

**Links to a place:** the sign of a link is a text card with `inkNote: { link: true, place: { cx, cy, z, f?, page? }, keepZoom?, twin? }`.
Its text links to the other note (`[[note]]`, or `[[note|name]]` once renamed); with no link in it, the place is in the same canvas.
`twin` is the id of the card at the other end; `keepZoom` arrives at the zoom of the moment instead of `place.z`.

**Recordings:** the sign of a sound is a text card linking to its file (`[[Recording ….m4a]]`) with
`inkNote: { link: true, sound: { len, said? } }`: `len` is its length in seconds, `said` gives for each stroke written meanwhile
(by id) the second it landed.

**Decision on stroke storage:** strokes live on ink carrier nodes, not on the root. Carriers
take part in z-order, culling, copy/paste, selection and undo like any card. By default every
stroke gets its own carrier, so strokes select, move and resize on their own (resizing a carrier
by hand scales its strokes). With the drawing setting `groupStrokes` on, a new stroke joins the
topmost unlocked carrier within 60 px instead. The command *Split drawings into separate strokes*
turns carriers holding several strokes into one carrier per stroke.

## Existing Advanced Canvas data

Files edited by Advanced Canvas contain its own keys (root `metadata`, edge `fromFloating`, …).
They are left untouched: we neither read nor convert them, and our writes never remove them.

## Words read from the pictures of a book (`<book>.words.json`)

`{ "version": 1, "by": "<engine, languages>", "pages": { "<page>": [ { "text", "rect": [x1, y1, x2, y2], "line", "was"? } ] } }`.
Boxes are in PDF units; words of one line of one cell share `line`. A page's list follows the page's own text items, and places
(`page=N&selection=…`) count both: **words are only ever added at the end**; one taken out stays with an empty `text`. `was` is how
many letters a corrected word had, so that places made before still cover all of it. A page read with nothing found is `[]`.

## Notes between the lines of a book (`<book>.notes.json`)

`{ "version": 1, "notes": [...] }`, beside the book. A note: `id`, `page`, `item` (the PDF text item it
comes after) and `words` (that item's text, to find it again), `place` (`text`, `side`, `icon`), `cut`
(right after the words, not under their paragraph), `text` (Markdown), `ink` (`w`, `h` in px and
`strokes` as in `x-opc`), `at` (ms). Apart from `<book>.highlights.json` on purpose: a version that does
not know the notes cannot write over them. Code: `src/modules/reader/book-notes.ts`, `note-layer.ts`,
`note-card.ts`, `note-pad.ts`.

## Study books (`<name>.study.md`)

A Markdown note (frontmatter `opc-study: 1`) made of pieces. Each piece follows a hidden line
`%%opc-piece {"id","book","at","color","in"}%%`: `book` is the PDF's path, `at` its anchors there (two when a
paragraph goes over a page's end), `color` the paragraph's color, `in` its indent. Without `book` the words are the
owner's. Highlights are never kept here: they are the PDF's own, in `<book>.highlights.json`. Code:
`src/modules/reader/study.ts`, `study-source.ts`, `study-books.ts`, `study-view.ts`.
