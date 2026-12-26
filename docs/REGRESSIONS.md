# Regressions: bugs that must never come back

The owner asked (15 Dec 2026) for a tool that catches, in our own tests, every bug that already came
back once, so he does not have to find it again on the iPad.

## How to run

- `npm run regress` — the data and settings checks (`src/regressions/*.test.ts`, also part of
  `npm test`) and the browser checks (`tests/harness/run.mjs`: builds the Infinite paper test page
  from `src/`, opens it in Chromium with Playwright, runs every file in `tests/harness/checks/`).
- `node tests/harness/run.mjs <name>` runs the checks whose file name contains `<name>`.
- Run `npm run build` first (the page uses the built `styles.css`).

**Before every release: `npm run regress` must pass.**

## Rule

A bug reported a second time (or one that cost real time) gets a check here, in the same change
that fixes it. Write the check first, see it fail on the old code (restore the touched files with
`git show HEAD:<file>`), then see it pass with the fix.

- Logic and data (validators, settings, interpretation): a test in `src/regressions/`.
- Anything on screen (presses, tools, menus in the paper): a check in `tests/harness/checks/`
  (`export const id, bug; export async function run(page, h)`; `h` has `board`, `button`, `stroke`,
  `shapes`, `outline`, `expect`, `wait`). Return or throw a message to fail.

## Checks

| Id | Bug it guards |
| --- | --- |
| R1 (`src/regressions`) | A card's look (border, color slots 1–32, width, font, weight, scale) is kept on every load |
| R2 (`src/regressions`) | No module's settings are changed by being read again (data eaten by sanitizing) |
| R3 (`src/regressions`) | The canvas root keeps schema shapes |
| paper-opens-clean | The paper opens styled and scaled cards without errors and leaves their look data alone |
| paper-lasso-handles | The board's lasso over the paper took every press: corners could not resize (15 Dec 19:53) |
| paper-pen-no-pinch | A finger release lost outside the paper made every pen press a pinch: the pen zoomed (15 Dec 20:11) |
| paper-any-color | "Any color…" opened no picker on iPad; now a visible color square (15 Dec 20:11) |
| schema-consequence-1900 | Bar + arrow = consequence of all; plain arrow = children of one card |
| schema-bracket-sections | + beside a bracket bar makes Section headings |
| schema-box-link | Box-to-box line: same level, arrow head one level down, tap menu |
| schema-auto-drop | Card dropped on a side half lands as sibling / child where shown, no overlaps (15 Dec 21:02); a child hangs by a real connector (16 Dec 15:49) |
| schema-auto-box | Box with this, title and new section on a border, palette bar with preset look, bend keeps right angles |
| schema-auto-subgroup | A card from one box dropped on a card of another: sub-group between blue level-2 bars, no new box |
| schema-bars-follow | A card moved freely onto a bar: the bar steps round it at right angles |
| schema-group-selection | Group on a selection: side by side in reading order, one box, same level |
| schema-auto-1216 | Box born with two cards (automatic look, purple), a rectangle round its cards, shrinks when a card leaves; border tap opens the presets menu; bar icon drag takes its level's look (16 Dec) |
| schema-lasso-carry | A box selected with its cards (lasso) shrinks with them and moves with them, bars and signs too (16 Dec) |
| schema-sections-1416 | Inside a box: below the line, section title in its corner frame, box title in a tab; Mind map / Standard switch gives beside indicators with no box (16 Dec) |
| schema-subsection-sel | Named selection buttons: Make a sub-section (level-2 line round the cards, no card moves, lines inside the box, 16 Dec 15:49), Title of this section (corner frame in the section's color); levelAt read the line below instead of above (16 Dec) |
| schema-portal | Card on card: Portal: new page puts a link on the sheet's nearest edge, the card on the new page, connectors through the link (15 Dec 21:00, asked again 16 Dec) |
| paper-finger-navigates | Once the pen is used, a finger tap selects nothing and a finger drag moves the view, never a card (16 Dec 15:49) |
| schema-standard-grid | Standard mode drops like the grid: a line on the nearest side, the card right under / beside, free drop elsewhere, no box or arrow (16 Dec 15:49) |
| schema-standard-free | Standard mode is free like the grid: small cards stack beside a tall one where let go, nothing else moves; middle of a card offers Box with this / Child box (16 Dec 16:43) |
| pages-card-back-keeps-page | A card that comes back with its id (undo, reload) keeps its page; only new cards go to the page shown (16 Dec 16:43: other pages' cards and drawings piled on one page) |
| auto.test.ts "symbols of deleted cards go with them" | Deleting cards also removes the automatic boxes they leave empty and their lines (16 Dec 17:08: marks that could not be removed) |
| R6 (src/regressions/regressions.test.ts) | Drawer: removed entries are kept in the settings to put back; placing never removes (16 Dec 15:49: entries lost) |
| schema-drawer-drop | An entry from the drawer held under a card in Standard mode shows the guide line and lands right under the card (16 Dec 15:49) |
| R5 (src/regressions/perf.test.ts) | Automatic dots of 2,000 cards found in under 80 ms: the iPad froze 9 s while dragging in Schema mode (16 Dec) |
| `src/modules/schema/auto.test.ts` | Every drop option on every side, 60 random drops: no overlap, cards stay in their box |
| smd-view-basics | Enhanced Markdown: sheets, Ctrl+wheel zoom, a tap edits only that block's lines, a stroke sticks to its block when text above changes, a finger after the pen only moves, a link tap opens it (phase 1, 16 Dec) |
| smd-hierarchy | Enhanced Markdown: section index numbers, level colors start again under each heading, symbols mode has no indent and wider symbols for deeper levels, past-the-edge items are reached by a tap and a top item brings the view back, size multiplier (phase 2, 16 Dec) |
| smd-pages | Enhanced Markdown: two columns, book mode (headings across, even columns, next heading below both), landscape from page 2 on only, pages across, layout saved with the note (phase 3, 16 Dec) |
| smd-lines | Enhanced Markdown: tap selects, level down/up through the line tools, level chip jumps H1 to H3 and undo, hold-drag drops as Child and as Sibling, lasso selects two lines, a drawing goes beside the words (phase 4, 16 Dec) |
| smd-convert | Enhanced Markdown: a heading's section as each of the 8 forms (text unchanged, every block one box, boxes apart, fit to the page, text after it below), a tap on a box selects its line and Edit changes only it, Mermaid, a canvas saved unchanged writes nothing and a card added there comes back as a line, back to text, start/end marks, undo (phase 5, 16 Dec) |
| smd-links | Enhanced Markdown: note names become links (text unchanged), a tap opens the note, portal to another page with its number and a sign back, portal to another note, a link to a heading of the note jumps in the view, only the first mention, off, links inside a converted mind map (phase 6, 16 Dec) |
| smd-pen-text | Enhanced Markdown: pen line under words = underline, loop = box/circle, line through = highlight, zig-zag = divider; after words are added before them all marks and a free stroke follow their words; bigger text wraps the underline with its words; eraser and undo; the note's text never changes (phase 7, 16 Dec); a free stroke grows with its word when the text gets bigger (17 Dec) |
| paper-show-as | Infinite paper Show as: a card with children arranged as a tree (first card keeps its place, no cards on each other, no repeated connectors), grid (one frame per branch), table card (title, levels; follows a changed card and a new child; a cell typed in goes back to its card) (phase 8, 16 Dec) |
| smd-zoom | Enhanced Markdown zoom: zoom button + pen tap on a line shows only it and its sub-outline, as if alone (index from 1, indent from the left edge); a tap outside brings the whole note back with the tool still on; hide only moves nothing; the bar button shows the whole note (17 Dec) |
| imap-solo | Infinite mind map zoom (first check that mounts the map in the harness, `window.openMap`): pen tap shows only a branch, a finger only moves, a layout for the branch alone is not written to the map, as if alone with both sides splits the card's children, a tap beside the cards brings the whole map back, hide only keeps the directions (17 Dec); a finger tap with the zoom on zooms (no flying to the card), a finger tap beside comes back; a layout for the zoom refits the view; the map-wide branch size (50%) shrinks each level (17 Dec) |
| imap-views | Infinite mind map saved views: six views saved out of order are listed in the map's outline order with nested views one level in; opening a view shows its branch; a second way (another layout) is kept and switched from the bar; the window renames and deletes (17 Dec); a view opened in another layout fits all its cards on screen (17 Dec) |
| imap-stop | Infinite mind map: the Patogenesi view stops at the gene card that starts a deeper view; its sign opens the gene view; the arrow toward the parent from the start of the gene view goes back to Patogenesi; arrows right go Patogenesi → Meccanismo → Gene → into the gene view; with the stop off the whole branch shows (17 Dec) |
| imap-as-text | Infinite mind map: the zoomed Patogenesi branch as text (heading + items by level, link kept); a changed line changes its card; an added line is refused, undone, with a notice; Back to the map closes it and the zoom stays (17 Dec) |
| smd-picture-draw | Enhanced Markdown: tap on a picture of a selected line → drawing holding it opens, the embed is swapped only there, undo brings the picture back (17 Dec) |
| imap-special-layouts | Infinite mind map: fishbone right/left, both timelines, tree list, radial, org chart, the three sequences, snake and table (cells hold their rows) on a 6-child map with sub-branches: no card covers another, every connector reaches its card's side, sizes shrink by level, a card's own timeline layout under a map laid out to the right (17 Dec) |
| imap-wires | Infinite mind map: on a 31-card map whose first card has 10 children (they spread round it in groups) no connector crosses another or runs under a card, in every layout; with `MAP=<file.canvas>` the same on a copy of a real map (tester's map failed in 10 layouts on 0.138.0). Unit test `src/modules/infinite-map/wires.test.ts` checks every layout on 24 random maps (17 Dec) |
| imap-stop (17 Dec, 2nd round) | Also: a view opened from the index or the arrows is zoomed on its first card (centered, at its own size); back out of a deeper view lands on the card where it started, the next arrow back on the holding view's first card. Fails on 0.138.1 |
| imap-solo (17 Dec, 2nd round) | Also: with the zoom on, a finger tap beside the cards no longer leaves the zoom; the bar's Show the whole map does |
| imap-kids-table | Infinite mind map, children shown as a table (`SHOW=grid` for the grid): the table is a card of its own, A's child (A → table card → children, a connector from A to it); 10 children make columns K0-2 / K3-5 / K6-8 / K9, each one branch (up, right, down, up), 2 rows of columns; a pen drag of K0 below K4 shows a drop line and gives K1K2K3 / K4K0K5, K0 now right and K3 up; entries in their cards' font (a theme with its own monospace card font: entry and card match) ; the table card's frame as thick ON SCREEN as its card's border (7 px theme border, levels at 70%; failed on 0.141.0: 3.6 vs 5.1 px) (17 Dec) |
| imap-kids-dots | Infinite mind map: a tapped card with children shows table + grid signs (grid on the left); the table sign makes a table at once (no menu), then shows a cross + grid; a child of the table shows an arrow-up sign that focuses the table card; the grid sign makes a grid, the cross goes back to branches and the table card goes (17 Dec 21:40) |
| imap-pinch-lost-release | Infinite mind map: a finger on a table entry whose release never arrives, and one released outside the map, then a pinch round the card: it zooms in and the point between the fingers stays put (failed on 0.139.1: the lost finger stayed in the pinch, the map did not zoom; reported twice, 17 Dec) |
| imap-view-jumps | Infinite mind map, saved views Tipi ⊃ Cisteina: the back button goes Cis@Tipi, Tipi@Tipi, Tipi@whole map; the in button goes Tipi@Tipi, Cis@Cis; arrows back from the deeper view: Cis@Tipi then Tipi@Tipi; index names without `<mark>` code (failed on 0.139.1; asked twice, 17 Dec 21:50) |
| imap-view-links | Infinite mind map, views Tipi ⊃ Cisteina: in Tipi the cisteina card is a link pill and its children are not shown; a tap on the pill opens the cisteina view (no longer a pill there); the whole map ends at the Tipi pill (17 Dec 22:25) |
| imap-lasso-shows-picked | Infinite mind map: a lasso round 4 cards with their own border thickness (8): 4 picked and 4 drawn as picked (a dashed frame in the overlay; the card's border outline hid the picked outline, 17 Dec 22:52) |
| R7 (src/regressions) | Deeper views as links: an old stopAtViews: false (a bar toggle tapped by mistake, on the owner's iPad) is ignored, the new setting viewLinks is on (17 Dec 22:46, third report) |
| R8 (src/regressions/map-perf.test.ts) | A map of 10,000 cards arranges itself again after a 150-card branch joined it in well under a second (23 Dec: freezes from the 5th big quote dropped; before: minutes) |
| R9 (src/regressions/restart-tabs.test.ts) | Tabs of ours (reader, enhanced Markdown, home, pages…) restored before the modules start keep their state and get the real view; every module tab type is registered at load (24 Dec, 2nd report: notes closed or empty tabs on restart); the fake Obsidian keeps a view whose type stays the same, as the real one does (26 Dec: the waiting view stayed, the note loaded forever) |
| R10 (src/regressions/tab-titles.test.ts) | A restored tab (PDF, enhanced Markdown) with an empty, half or old title gets its file's name and icon without a tap, also when Obsidian has not opened it yet (26 Dec, reported again) |
| reader-arrows | Reader arrows (18 Dec): hidden unless the button is on, pen only (a finger scrolls), one mother, no loops, eraser + Undo, sign to a page not drawn, a mother drags out with her children as a tree, saved with the highlights |
| reader-arrows-perf | 400-page PDF, 4,800 highlights, 4,400 arrows: nothing drawn while off; on in well under 250 ms, only the drawn pages' arrows, scrolling stays fast |
| `src/modules/drawer/nest.test.ts` | The drawer follows the arrows (child under mother, back to the top level); a quote taken back leaves the quotes under it |
| reader-auto-color-drop | Automatic color (dark, see-through, unlike neighbours, never replaces the chosen color); an arrow being drawn lights both ends; a drawer entry let go on a highlight makes the arrow, an entry of another book does not (18 Dec evening) |
| reader-squares-underline | Squares where an arrow is let go in the empty page (continued from a square or an arrow line, children of the first mother, tap shows the words, eraser + Undo, saved); underliner thick (thickness per underline, from the bar or settings), colors take turns, grey when an arrow joins it (22 Dec) |
| paper-big-map-perf | Infinite paper with 5,000 cards: read and drawn fast, a quote of 151 cards dropped into it fast, redraws stay short (23 Dec) |
| paper-pinch-frames | Infinite paper zoom on a ~220-card map: no word-by-word text measuring and no second page layout inside frames; real cards' lines read once the zoom stops (23 Dec, 2nd report of small slowdowns) |
| reader-underline-fixes | Reader underliner (23 Dec, 2nd report): a pen under the words or past the line's end reaches the line's last word (`pickNearSpan`, unit test near-span.test.ts); underlining over an underline grows it, Undo restores; words show highlighted while it moves; arrowed underline fully grey (no note-link line); finger tap / pen hold on a square shows its words |
| smd-write-flow | Enhanced Markdown writes like an editor: Enter (next item / new paragraph / split), Backspace and Delete join, arrows go from block to block, Tab nests, one editor stays focused, swipes kept from Obsidian (23 Dec) |
| smd-page-flow | Enhanced Markdown pages: fit the screen and move only up and down (a wide table slides alone), swipes glide, long blocks split across pages, objects moved whole with a filling frame, continuous mode, margins above and below, justified text, text fitting the screen (23 Dec) |
| smd-book-three | Enhanced Markdown book mode redone: a section per heading with lines in its color, columns up to a chosen height then a new row, dashed lines between blocks, blocks going on in the next column; three pages side by side (23 Dec) |
| smd-tables-look | Enhanced Markdown tables (session 5): note font and color in boxes, colors as backgrounds by family, the note's Tables and diagrams menu under a part's options, start at the line's indent, border thickness, tap on a box of a shrunk table zooms on it, a part past the edge slides alone, deeper levels smaller, portals hide book links (23 Dec) |
| smd-tables-rest | Enhanced Markdown tables (session 6): depth, the six ways deeper sub-outlines go on after a part with a sign and a way back, a box's branch on its own, boxes colored by hand with the lasso, column table wrap at 5 x 5, a held box dragged to another column moves its line, choices kept with the note (23 Dec) |
| smd-block-targets | Enhanced Markdown block menu (step 3): conversions take the line's children by default (line stays, part starts from its box), sisters' children (one part each) or the line itself; menu depth; Mermaid, headings one level down, a sub-section of its own; the Infinite paper gets every line of a part with a depth (23 Dec) |
| smd-annotations | Enhanced Markdown session 8: annotation on chosen words = hidden section at the note end (lines untouched), yellow sign after the words reopens it where it was left, delete; general index with pages; text looks off by default; headings below a part go on or restart from H1; zoom lens by finger tap after the pen and from the line bar (23 Dec) |
| smd-word-marker | Enhanced Markdown session 9: the word marker marks the words drawn across (first to last word, sized to the text), a tap marks one word, half box by pen, syllable lines in a box with per-piece background, yellow background option, tap menu and lasso menu change line color and background apart, remove + undo (23 Dec) |
| zoom-grid-look | New zoom grid (session 10): the classic grid looks as before; the zoom grid shows the same cells as a table (1px lines, no gaps), cards at real size, group outline in its color with no padding, palette button and no cascade; colors look colors only group cards (background or text), the look menu has 4 choices (23 Dec) |
| paper-no-grid-groups | Infinite paper (session 10b): no grid frames, groups, dividers or side bars on the paper, no Groups fluid/rigid or Divider buttons, a drop offers Child and Sibling only, the grid's stored groups are kept (23 Dec) |
| zoom-grid-reveal | Zoom grid (session 11): zooming in on a card with children shows its sub-grid in its place (card grows down, width kept), zooming on goes into it (editable, level above drawn around), zooming out goes back up; no redraws while idle (23 Dec) |
| zoom-grid-modes | Zoom grid (session 12): sub-grid by a card's button (kept at any zoom, back to a card from it or from inside), show all / all back, tap option, small under the text past a line, column-by-column order (23 Dec) |
| smd-zoom-grid | Enhanced Markdown (session 12b): zoom grid conversion replaces the 'coming' item; sub-grid in place when zoomed in (closes at page size), by a box's button, all at once from the part menu, small under the text past a line; depth cuts; note text unchanged (23 Dec) |
| flash-cards | Flash cards (session 13): decks by mother (small families under the grandmother, border color per mother), branch, level; highlights covered else some words, tap shows a piece; Show then 4 answers kept on the card, again at the end of the round; random order keeps every card; columns top to bottom with checks; small map; from a card only its branch; Esc closes (23 Dec) |
| grid-pages | Grid pages (session 14): only the first grid at first; indicators on cells with children; tap places the child grid beside its mother with a connector, drag where let go; past the sheet bottom = next sheet with page links at both ends; cells in the grid view's stored order; into the mother = nested with indicators for its cells; mother grid's text size inherited; endless page has no sheets (23 Dec) |
| space-3d | 3D view (session 15): every card in space, first card on top; nothing drawn while idle; drag turns; tap flies to a card (middle, branch bright, others dim, path on the bar), Up goes to the mother; far out = chips; sphere = first card in the middle; auto spin only while on; second tap shows the card on the board; Esc closes (23 Dec) |
| space-rooms | Rooms (session 16): children on four walls in order, room card above the front wall; only faced walls drawn, nothing while idle; turn buttons and drag turn; tap walks up to a card; held card moved to another wall, order saved; door leads into its room, way back on its back wall returns facing that door; path on the bar; switch to the map in space; hall for several first cards; second tap shows the card on the board; Esc closes (23 Dec) |
| smd-fixes-12-23 | Enhanced Markdown fixes (23 Dec): windows inside the view with grip and corner, long choices wrap; index keeps heading colors; justify button; zoom as a title; column-end arrows next / back; a box stops at an underline; mark backgrounds under the words; finger tap on a mark with the pen opens its menu; empty annotation ready to type |
| smd-breaks-images | Enhanced Markdown (23 Dec): page break by hand starts a new page (undo takes it away), ornament in the room it leaves (no dashed frame); a hand line takes room, has its color, its menu removes it; pictures small on the page, a tap opens one alone fitted, zoom in past 100x, Fit, wheel, Esc closes |
| smd-edit-across | Enhanced Markdown (24 Dec): lines chosen together open in one editor and are edited as one text (a selection across blocks replaced), Shift+ArrowDown at an editor's end takes the next block in with the selection kept; no change = nothing written |
| smd-row-pages | Enhanced Markdown (24 Dec): the Pages side by side button only in that layout; 5 pages in a row; half-height pages; lines above headings on by default there (none in other layouts) and off when chosen |
| smd-deep-outline | Enhanced Markdown (24 Dec): Deep outlines look: first levels of a deep section at the edge (flat, then level symbols), later levels indented; a shallow section unchanged |
| smd-map-peek | Enhanced Markdown (24 Dec): Where it is in the map opens the whole note (1,000+ boxes) quickly, the line's box lit and centred, plain text in boxes; another form drawn and kept; a tap on a box goes to its line; the note unchanged |
| smd-select-across | Enhanced Markdown (24 and 26 Dec, reported twice): with real touches, hold a word and drag selects text into the next blocks (the note is not changed, no line moves); handles, copy, bold on / off, delete act on exactly those words; a tap elsewhere clears; mouse drag + Delete; from inside an open block: a chosen word can be typed over, an end dragged goes on into the next blocks with no button |
| smd-menus | Enhanced Markdown (26 Dec): a finger drag on a menu's entries scrolls it and chooses nothing, along the bar it switches nothing; no entry cut or over another; titles with an "i"; a menu reopened after a choice keeps its place; headings start a page; the color round the pages |
| smd-branch-page | Enhanced Markdown (26 Dec, asked twice): a line's branch on a page of its own at the end (text unchanged, the lines after it stay), its link and the way back, brought back; into a new note with links both ways |
| smd-mark-floor | Enhanced Markdown (23 and 26 Dec): boxes, half boxes and syllable strokes over an underline stop at it |
| smd-marks-stay | Enhanced Markdown (26 Dec): circles, boxes and underlines keep their words through added, moved, split and corrected lines and Undo; marks and selection stay on the words when the browser scrolls the page for the keyboard |
