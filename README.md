# Overpowered Canvas

## Plugins absorbed

## Plugins absorbed

In addition to have many features on it's own , the plugin absorbed various other plugins:

![Absorb](https://raw.githubusercontent.com/kfirgumay2005-hash/Overpowered-Canvas/main/docs/media/Absorb.gif)

Advanced Canvas,
Canvas Mindmap,
CardNote,
Arbor, and far more

![Perfect Cell](https://raw.githubusercontent.com/kfirgumay2005-hash/Overpowered-Canvas/main/docs/media/perfect-cell.gif)

## Before anything else, I want to thank

Hajime No Ippo , hopefully this plugin grows big enough so someone works in Netflix notices this and fund the series:
![Ippo](https://raw.githubusercontent.com/kfirgumay2005-hash/Overpowered-Canvas/main/docs/media/ippo.gif)

Also an additional thanks to thanderhall | Frog Grand Master for testing the plugin along with his medicine studies , many bugs and additional features were implemented thanks to him.

## The plugin includes interactive tutorials for all of it's features.

## You don't have to read any of the mentioned below, better spend this time on the tutorials.

An Obsidian plugin that turns the core Canvas into a full whiteboard with ton of features.

Every feature is a **module** you can switch off in the settings. A disabled module leaves no
patches, listeners or styling behind.

## Features

**Backups** (Lyndilsaid Extension) — copies of canvases and notes so no work is lost: made
automatically before Canvas ⇄ Markdown rewrites a canvas or a note (if the copy can't be saved,
nothing is changed), before a restore, and once a day of every canvas, the plugin's data files and its settings
(a full backup); or by hand. Restore any copy of the open file (also from full backups), or
everything a full backup holds, from the commands or the file's ⋮ menu; the current version is
backed up first. **Put cards back on their pages from a backup…** (command and ⋮ menu) puts each card and drawing
of a map back on the page it had in the copy picked, keeping where they are and everything made since. Copies are compressed JSON files (`.json.gz`, several times smaller; can be
switched off) in the `Backups` folder inside the plugin's files folder (not indexed as notes or
canvases); older plain copies restore as before. The settings show how much space the backups take; choose how
many copies per file and how many full backups to keep (each new one replaces the oldest). The extension's features have their own settings section and
their own tutorials list, apart from the original ones; the grid's and the column view's tutorials
are in it too. On tablets and phones, menu choices that are submenus on a computer (background,
border, text size…) open as a menu of their own with a tap.

**Named groups** (Lyndilsaid Extension) — a group of the table of contents can have a name, shown
beside its handle in the cards' font and wrapping at the group's width; the group stays where it
is. The name makes the group a level of the hierarchy: on the board it is a canvas group holding
its cards (arrows into it count as arrows to the group), in Canvas ⇄ Markdown a line of the
outline with the cells below it (renaming the line renames the group; new lines under it go into
the group), and a card in the column view. Name a group with the icon beside its handle (or its
menu), tap the name to edit it, hold it to take it out as a card of its own (the group gets the
standard name again), or drag a card onto the name to make its text the name. A cell moved into
or out of a named group in the grid moves into or out of the group on the board, and maps with an
auto layout arrange themselves again. New names start as the standard name of the settings (a
word or a symbol). Groups made before stay as they are until **Convert to named groups** is run on
a canvas (command palette or the tab's ⋮ menu); a backup is saved first, and names made with
0.27.0 are repaired. Group outlines can be up to 32 px thick. A name with a link shows like a card
title (the link collapsed). Each level of groups can have a preset in the settings (the first
group, its first sub-group and so on, **+** adds a level): color, width, border line and corners;
a color picked by hand on a group in the grid wins over the preset, automatic colors give way to
it. On the board a group label with a link shows it collapsed, like a card title (editing shows
the Markdown). The board stays in step with the grid: a card of a named group dragged out of its
box by hand goes back in (with its pen strokes), and a card dropped into a box that is not its
group goes out. The grid has Undo and Redo buttons (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z) and each frame
opens at the zoom and place it was left at. The grid's frame (background, border,
thickness, corners, padding, smallest width) and the size of the enter button are set there too.
A card dropped on another card's "Add as child" / "Add as sibling" target on the board leaves its
named group alone (only that card moves, with its pen strokes) and takes the look of the card it joins. On the
board the boxes of named groups are laid out like the grid (sub-groups side by side or stacked as
in the frame, with room for their labels) and take the grid's colors, so they never overlap.

**Grid cascade view** (Lyndilsaid Extension, off by default) — with the columns button in the grid's
bottom bar or the setting **Grid: cascade view**, a card's grid opens beside the grid it is in (to
the right or below, setting **Grid: cascade opens**), as in the column view, and the view glides on
to it. The grids before stay in sight: the card the next grid was opened from has an accent outline
and a pointer toward it, and that grid's border takes the same color. Tap a grid before to go back
to it, or a card there with an arrow to open its grid instead; the back button closes the last one.
Turned on deep in a map, it shows the grids above at once.
**All frames** (the network button next to it, or the setting **Cascade with all child frames**)
also shows, after the current grid, the grids of every card below it that has children, a column per
level (a row going down); frame names are bigger and wrap. A tap on a grid there puts it in focus: it and
the grids above it stay bright, the others stay but dim, as in the column view (setting **All frames: dim the
frames you are not in**, on by default; off, a tap goes straight into the grid); a second tap goes into it to work
in it. As in the column view, the focus shows only its own line: the mother card is centered above it (her
sisters dimmed), the grid's own children sit right below it, centered, and the grids of other branches are hidden. Dimmed
cards and grids are cut short, so a very long or wide sister never pushes the mother away from her children. Numbers pairing a card with its grid (1, 1.1, 2…) are a setting, off by default. Drawer entries dropped on
a grid go into it.

**Zoom grid** (Lyndilsaid Extension, new, beside the classic grid) — the button under the grid's on the
board's side bar, or the command **Zoom grid (new)**, opens the same grid drawn as a table: the same
cards, groups, names, drops, lasso, menus and drawer drops, with a line between all cards and a colored
outline for each group level inside it. Cards show at their real size by default (setting **Zoom grid:
cards at their real size**). Its options button (sliders icon; or the settings **Zoom grid: groups** and **Zoom grid:
color on**) shows groups with their outline, or by the color of their cards with no outline and no margin,
the color on the cards' background or on their text; a group's name stays as a card of its color. The
classic grid is unchanged.
In the zoom grid a card's grid is not opened, it is zoomed into: once a card with children takes a good
part of the screen it shows its sub-grid in its place, inside its outline (its sisters too), the card
growing downward to hold it while its text keeps its size; zoom on and the view goes into that sub-grid,
which is edited like any grid, with the level above still drawn around it; zoom out and the level above
is worked on again, the sub-grid shown in its card, then a card again. Each level keeps its arrangement.
Without pinching: a tap on a card with children goes into its box, a tap on a box's title goes back to the level above (two taps still
edit a card; **A tap on a card** in the options turns it off). The **table** button on the bar draws **one line round each box**, shared with
its cells and thicker on higher levels, with each group inside its cells, thinner; off, each grid has a frame of its own round it.
Each opened box has a color of its own (its card's, or one that differs from its sisters' and from the box around it) on
its edge, its name plate and faintly in its cells, and what is around the box you are in is faded; card sizes stay the
same, and **Opened boxes** in the options turns it off.
The options button also chooses **Cards at their real size** (default) or **Cards as wide as set**.
The same options button chooses how sub-grids show: **when zoomed in** (above), **with a
button on each card with children** (the sub-grid shows in the card's place whatever the zoom; a button on it,
or in the bar once inside, makes it a card again; one bar button shows every sub-grid at once and puts them all
back; an option lets a single tap on the card do it, a double tap still edits), or **small under the card's
text** past a thin line. Levels never arranged by hand can fill row by row or column by column (cards per
column). The options panel stays open while you try things and also has: **when cards open** (each card when it
is big on screen, or all cards past one zoom, which can be taken from the zoom of now), the **size of the cards
inside** (fitted in their card, or real size: the card grows to hold them), and the **borders**: thickness, solid,
dashed or dotted, color, and the thickness of group outlines. Going into a sub-grid or back up changes nothing on
screen, only which grid can be edited, and waits for the fingers to stop. All of it is also in Settings →
Presentations.

**Flash cards** (Lyndilsaid Extension) — **Study as flash cards** (the stacked cards in the canvas's side bar, card menu or command palette) studies
the card's branch, or the whole map with nothing selected. Decks by mother (her children, named after her;
a mother with fewer children than the smallest deck, 4 by default, joins her sisters' small families under
the grandmother, each mother with its own border color), by branch (a card and everything under it), by
level, or all in one deck; all decks together; only the cards due today. On each card what was highlighted
or underlined is covered (else a few of its words, always the same ones), a tap on a piece shows it, **Show
the answer** shows all. Four answers (**Again**, **Hard**, **Good**, **Easy**, each showing when the card comes
back) schedule it by spaced repetition, kept on the card; *again* comes back in the same round. One card at a
time on its deck (the next ones' outlines under it, its mother's name above) or **all the cards in columns**
(top to bottom, then left to right, cards per column settable) with a check and a cross each, zoomable;
outline or random order (shuffle again), arrows beside the card back and forward in the deck, previous / next deck and the list of decks, keep or drop the
cards' own colors, a small map without texts in a corner, shown or hidden by its button: the deck's cards in color, the way to the current card and
where it is, the whole map or close to the deck (**Show on the map** goes there). The same deck
again as many times as wanted, at its end or from the round arrow: in order, shuffled, or only the cards missed; a
finished deck can also start again by itself. A card already known today keeps its day.

**Grid pages** (Lyndilsaid Extension) — **Lay out as grids on pages** (card menu or command palette) lays a
map out by hand, on A4 sheets or on one endless page. Each card with its children is a grid that works as the
grid view does: cells as big as their cards, with their text and colors, groups and sub-groups, cards and groups
dragged anywhere, also from one grid to another, or one level up. You start with the first grid only; a cell
whose card has children shows a round button: drag it where that card's grid goes (a tap places it beside its
mother, **Place every grid** places all the missing ones). A cell with no children shows a **+** that adds them
as a grid: 3 × 3 to start with, or any size up to 6 × 6. Child grids are joined to their cells by connectors. Drag
a grid by its title; past a sheet's edge it moves to the next sheet, and **Send to another page** on its title takes
it to any page or a new one. Across sheets the connector works as in handwriting: it goes out to the sheet's edge,
where a round page link sits, and on the other sheet it comes in from the link back; connectors and links are as big
as the mother grid is drawn, as thick as its lines call for, still seen when it is tiny, and never run over a grid or cross
each other: they go round, and where no room is left a numbered link at each end takes the connector's place. **Into the mother's grid** (or dropping it on its cell) shows a grid
inside its cell. The lasso around several grids makes them bigger or smaller together, or their lines thicker;
around cards it sizes the cards. Grids higher up have thicker lines, and groups thinner ones than their grid
(**Size and lines** on a title; the default is in Settings → Grid pages). Places are saved with the map.
A card dropped on another goes below it, in a group with it; with **Cards share a cell without a group** on, it shares
the cell and no group is made, unless it is dropped on the group sign at the card's right. (The zoom grid has the same
choice in its options, and on every view a card added to a card to make a group goes below it.) Lines go from thick to
thin: cells, group, sub-group, card, and a sub-group's outline stays inside its group's. **Look of the grids** offers
other looks: one faint color for all the cards of a grid with lines to match, no color, groups filled with their color
with or without an outline, how strong the colors are, and the lines' thickness, style and color.
**Double line** (also in the zoom grid) divides a grid into panels: turn it on and draw over the grid, across or down.
The line runs from border to border with the grid's own thickness and color, and changes with them; drawn inside a
panel it divides that panel only. It means nothing in the hierarchy; a tap on it deletes it.
The sheets are those of handwriting: **Page size, squares and colors** sets their size and direction, squares, lines or
dots with their color and the color around them; **One page at a time** shows a single sheet, turned with the arrows;
**Center the page** shows all of it (again: as wide as the view). The zoom has no practical limit, so tiny grids can be
zoomed into, with lines and connectors in proportion. The **grid pages icon** beside the canvas (or **The whole map as
grids** on the bar) shows every grid of the map at once on one endless page, placed by itself. **Layout of the whole
map** chooses which way the children go: right, around the right side (as close together as possible), all around the
first grid, right and down
(filling the page), down, both sides, left or up. Each level of child grids is drawn smaller than its mother, by as much as
you choose (20 to 100%), to be zoomed into. The same panel shows every grid or **only the way to the grid in hand**, level by
level as in the column view (a tap on a card with children opens and frames their grid), can fade all but the grid in hand,
its mother and its child grids, each staying in its place (also the **focus button** on the bar), and hides the connectors, which have their mother grid's color. A tap on a connector goes to the
child grid and another comes back; a tap on a grid's title goes to its mother grid. The column view, the grid, the zoom grid and this
map stand together in one group beside the canvas. A grid
dragged there stays, a new one finds its place, and handwriting on that page is not on the sheets. From it, or from the
sheets, the scissors and the wand split the map; how it was split is kept, so the same icon opens it again with its lines
to change them, and one tap goes from the map to the sheets and back. **Saved views** (the bookmark) keeps what is shown
under a name, with places, sheets and page handwriting of its own: as many as wanted, opened with a tap, renamed and
deleted. They are not still pictures: cards and grids added or changed in the map, in any mode, show in all of them, and a
new grid takes a free place near its mother; a change to an open view stays in it. **Split into sheets** shares the whole map out
instead of placing each grid: *By itself* (the wand), each branch kept together on sheets about equally full, as many as needed
or as many as you say (fewer: smaller grids, to be zoomed into), children at the right first or also below for fuller pages; or *Along lines I draw* (the scissors), over the map on one endless
page: a stroke across or down makes a line (**Line down** and **Line across** put one there to drag), each numbered area becomes a sheet, a line is dragged to move it and tapped
to delete it, and an area bigger than a sheet is made smaller or goes on to more sheets. It is only a preview until
**Make the sheets**; Cancel leaves everything as it was. **Write with the pen** opens the drawing tools: ink on a cell is
its card's, ink on the empty page stays on that page, only in this view.

**3D view** (Lyndilsaid Extension) — **Open the 3D view** (the box in the canvas's side bar, or the command palette), or **Show in 3D** on a card's
menu to fly straight to it, shows the map's cards in space as solid blocks, with their colors and their text on
every face, joined by thin round branches in the cards' colors. Cards keep their proportions, line breaks and
formatting from the board (highlights, colors, fonts, word marks); a long text is written smaller, never cut. Four layouts: a **tree** (the first card at the
foot; each card's children grow in directions of their own, as near as their cards allow), **close together**
(short branches: each card in the free place nearest its mother; what stands before the card you fly to is left out),
a **cone tree**
(children on a circle one level below) and a **sphere** (the first card in the middle). Drag turns the map, pinch /
wheel / buttons zoom, two fingers or Shift + wheel move it. A tap on a card flies to it, on the side where the
least stands before it: its branch stays bright, the other branches fade, and the book button at the lower left opens a
small panel with the card itself, its links and pictures (× folds it away); the bar shows the path (tap a name to go there) and **Whole map**. A
second tap on a card, or **Show on the board**, closes the view on that card. **Turn by itself** spins the map
slowly. The sliders button opens the **options**: layout, **One child per face** (off by default: each face of a
block stands for a child, whose branch leaves from it; faces are divided past six children), texts only around you
(default) or everywhere they can be read, the card's panel, turning speed, card width and distance between levels.
Drawn by the device's graphics card, and only while something moves: maps of thousands of long cards stay quick.
**One button** at the start of the tools shows the mode and opens the list of all of them (the card you are on stays), and
beside it are the variants of that mode. **Finding your way** (the compass turns it on or off, in every mode): large buttons
go **back the way you came** and forward again, to the mother card, to the first child, turn, go nearer or farther, and look
more from above or from the front. The **hand** on the bar makes one finger move the view with its tilt kept, instead of
turning it; a tap then goes to a card with the same tilt. Under
the card you look at, two arrows lead to its mother and its first child. In the modes with rooms a tap on the floor takes
you there, still looking at the card before you.
**Rooms** is another way: you stand in a room, a
card with children, whose children hang on its four walls on boards like the grid's (the room's own card above
the front wall). A card with children of its own is a box: its text, its cards small, and a **door** down to the
floor. Drag (it glides on after the finger) or the turn buttons look around, pinch / wheel / walk buttons go
forward and back, a tap walks up to a card. Near a door you look at, it opens and shows the room behind it; go on,
or tap it, to walk through, and it closes behind you. The way back is a door in the back wall (or on the bar) and
leaves you facing the door you used. Only your room and the one behind the open door are loaded. Hold a card a
moment, then drag it to another place or wall: the walls keep that order (saved with the map; text is not edited
here). Several first cards make a hall. **One grid on the front wall** (beside the mode) hangs all the cards on one
wall, with the doors under them, each with a name plate; it keeps an order of its own. The sliders button sets turning speed, walking speed and card width.
**Table as buildings** (the building) is the indented table in space: every card lies on the roof of a building as long as
those of all its children, which stand beside it one step lower. Tap a card, or any side of its building, to go down to its
level (the cards above come along beside it) and go back to go up; drag to move over it, twist two fingers to turn it, move them up or down side by side to tilt it, all the way to straight from above.
Children shrink until together they are as long as their mother's building, so her name is as large as her whole branch:
zoom over a roof to go into it without end, with the names of the mothers above always beside what you look at. **Size of
the cards** in the options gives every card its own size again.
Sisters share a color and families stand farther apart. The eye on the indented table's bar opens it on the card in hand.
**The citadel** (the castle): the map as one connected place in the air, made to be remembered. Every card with
children is a building on an island of its own, its children on the four sides, and bridges lead to the buildings of
those with children. Each branch has its own color and corner towers, each building another roof (spires, domes,
pyramids, obelisks, a lighthouse, a windmill…); the looks come from the cards, so they stay when the map is edited and
nothing more is saved.
**Furnished rooms** (the armchair): to learn a map by heart. Every card with children is a room of its own kind (16:
library, kitchen, laboratory, greenhouse, ship…), its children on the walls, each over an object of its own (80 objects
in 10 colors) on a piece of furniture shared with its neighbors in the outline (36 pieces). The objects are saved with
the map, nine letters a card, so adding, moving or deleting cards changes none of the others. You are
**inside** the rooms: drag to look around, tap the floor to walk, tap a card to stand before it, tap a door (or walk up
to it) and it opens and lets you through. Beside the mode are four ways to join the rooms: **straight behind their
doors** (simple; such rooms would not fit in a real house), a **library** (a room with much in it grows upward: galleries,
doors and furniture on every level, stairs between them that a tap climbs, and the room's name on a lantern in the middle),
**a real building** with short corridors, stairs and floors,
and a lift where a corridor would be long, or the **islands seen from above**. **Condensed** puts all the children of a
card together on one shelf, like a grid, and gives a card whose children have none of their own a shelf in the same room.
Doors and furniture are shared out evenly over the walls, and the colors are quiet (full ones are in the options).
The options hold the **style**: mixed, medieval, science fiction, magic, gardens and kiosks; it changes only the looks.
**Present, card by card** (the screen button, in every way): one card at a time, near enough to read, with a bar of
large buttons: next and previous in reading order, four arrows to the joined card on that side of the screen, and
**See it from another side**, which the next cards keep. Turning, zooming and moving still work, and the zoom stays
for the next cards. With rooms the eye walks through the doors; a building or a furnished room is shown side by side, then along each branch or bridge.
The view opens the way used last. The same options are in Settings → 3D view.

**Endless zoom into a card from the grid or the column view** (Lyndilsaid Extension, with the
Infinite paper on) — keep zooming in over a card past the view's limit (pinch or wheel): the card
goes on in the Infinite paper, at the same place on screen, and the zoom never ends, so you can keep
writing inside it at any depth. The same pinch carries on into the card without stopping, and the
card keeps its colors, border and font however close you get. Zoom back out past that point, or tap
the back arrow on the paper's bar, and the grid or the column view is back as you left it.

**Grid panes** (Lyndilsaid Extension) — the panes button in the grid's bottom bar shows the same
note's grid in several panes of the same tab (two side by side, two stacked, one plus two, three,
or two by two); the tab bar stays on top. Each pane has its own level and zoom, so a card's grid
can sit next to the level above it. Drag a card (or the lasso's picks) from one pane into another
in the free layout: it lands by the rules of that pane (into a card's grid on its middle, beside a
card, in a new row), with its branch; a group arrives whole, with its sub-groups, outlines and names. Drag the line between panes to resize them. The pane touched
last has an accent border, and keys act on it. The drawer drops into any pane. Each note remembers
its panes on this device.

**Grid tools** (Lyndilsaid Extension) — in the grid's bottom bar: **+** adds a card to the frame
(a child of the frame's card, edited at once); separator **bars** (across the whole frame on a row
of their own, as tall as their row between cells, stopping at a group's border) and separator
**arrows** (pointing along their row or column), dragged like cells, with color, thickness, line,
direction, full length (on by default: from border to border of the frame, also from a column) and delete in their menu,
and no place in the hierarchy; **Ready-made bars and arrows** (settings) keeps bars and arrows with their own look, offered by the add buttons so several kinds can be placed; the **lasso** (stays on until turned off) picks cards by drawing
around them or tapping them (the menu then opens by itself, a setting), and a long press, right click or **⋯** opens their menu: cut, copy,
group (two or more cards become a group where the first one is, or a sub-group inside their group; groups and sub-groups among them keep their outlines and places as sub-groups of the new group),
move up one level (out of the card above, next to it; a group's handle menu moves a whole group or
sub-group up the same way, keeping its shape and names), paste next to a card (also inside its group) or inside it (as its children), background, border,
border thickness, border color, text size, font, delete. Dragging a picked card moves all the picks
(a badge counts them): next to a card, below a group in its cell, or into a card's frame. Any card
can be dropped below a group, in the same cell. At real size a round handle resizes a card (the
board card follows and keeps that size), an empty new card stays for pen writing, and a card with
very long text wraps at the width of the frame's widest row. Pen marks keep their spot on their
card through every move and re-layout. A group or sub-group dragged onto the middle of a card goes
into that card's frame, keeping its layout, outlines and names. While dragging, a small token above
the finger stands for what moves (the cards stay in sight), and over the middle of a card two icons
appear: the left one (an arrow into a box) puts a single card into that card's frame (also inside a
sub-group), the right one (two joined boxes) forms a group with it. A card's background color shows
in the grid over any card background a CSS snippet sets, and the line under the frame's name takes
the frame's border color, at the frame's border thickness. A long frame name wraps: the frame
stays as wide as its cards. A level with many cards can be split into
as many **frames** as you like, laid out in lines: in the free layout, start dragging a cell or
group and drop it on one of the **New frame** boxes (at the end of each line of frames, or on a
new line below); the extra frames carry a link icon, cells move between them like anywhere else,
and an empty frame goes away. Frames read left to right, line by line, and that is the order of
the cards on the board and in the outline (frame 2's cards come after frame 1's).

**Drawer** (Lyndilsaid Extension) — a floating panel over every view (move it by its title, resize
it by its corner, fold it to a tab on the window's edge) holding phrases, references and quotes
until you place them. Its content is a normal note, split into named **sections** (each a note in
the `Drawer` folder of the plugin's files): the title opens the list of sections, makes a new one,
finds any note to put in the drawer, or opens the note shown. Its headings, bullets and paragraphs
show as bullet entries with their levels, quotes from PDF++ in their highlight color, and blank
lines as a space (add or remove one from the picked entries). While a drawer is shown, text you
select in a PDF with PDF++ goes straight into its current section (the highlighter button turns it
off; PDF++'s own auto-paste waits meanwhile and comes back when the drawer closes). A new entry draws only itself (the list keeps its place and scrolls down to it only when it is out of sight), and the **All** chip shows every color together in the order taken. With the pen an entry drags as soon as it moves (a finger holds it a moment first, so a finger that moves scrolls the list). A wide scroll bar at the right of the list scrolls it without taking any entry (press it or drag it, with the pen too). A tap on an entry makes it the insertion point: what comes in goes right below it, in order, instead of at the end (tap it again to go back to the end). Entries already
used get a check and are struck through; the next one is highlighted and scrolled to, and the one placed last stays marked in orange; the target button turns the scrolling by itself off (the list then stays still, also for new entries). The arrows button (and a setting) lays the entries side by side, left to right, wrapping into rows, with a width you set. Up to six
drawers can be open at once (the ⧉ button), each with its own section. The first drawer can also be a **column** at the left or right (the button next to ×, or the settings): the rest of the window gets narrower instead of being covered; drag its inner edge for its width. **A− / A+** (and a setting) make the entries' text smaller or bigger. Its button is in the side
bar of the canvas, in the grid's bar, in the infinite map's bar and on the walking pad of the columns; its commands (new
section, find a note, empty, capture) are in its own buttons too. Images in entries are dragged as
the entry, never as a picture. Drag an entry, or several picked ones, onto a canvas (with the child /
sibling targets) or into a note: it arrives without its highlight and with its links, and stays in
the drawer, marked as used. With the grid open an entry lands where the guides show (over a card's middle two icons
show, as when moving a card: the left half takes it into the card's frame, the right half makes a group with that card);
while dragging, a small label rides just above the finger (setting **Size of what you drag**, 40–150%, also for the grid's token); with the infinite map open it lands where a moved branch would
(under a card, beside it, or hanging from a connector), with the look, size mode and map size of the cards around it, fitted to its text; with the columns open, two pills on the card under the pointer make it that card's
**child** or its **sibling**. Blocks dragged from a note onto the drawer are added to it; with the drawer
open, inbox mode sends there. Search and the colors of PDF++ quotes filter the entries. **Empty
the drawer** empties or deletes a section, or lets a note go and can delete it (to the trash);
used or picked entries can be removed. Placing an entry never removes it (it is only struck through); removing the
used entries asks first, and every removed entry can be put back with **Removed entries** (the box with an arrow).

**Infinite mind map** (Lyndilsaid Extension) — a view of the canvas's mind map (the ∞ button of
the side bar, or **Infinite mind map: open or close**) with a zoom that has no limit in or out.
Each branch has its own size compared with the level above (**Branch size**: 100%, 75%, 50%, 25%
or any value; **Bigger / Smaller level** by a set step), so details can sit as deep as you like and
stay sharp: positions are kept relative to the card in view, never in one global system. Tap a card
to fly to it at its own size (**Back** returns to where you were before each jump); pinch, Ctrl + wheel or the bar's buttons zoom; cards too small to read
are colored marks and branches out of sight are not drawn. Branches grow right, left, up or down
(**Grow toward**, or drag a card onto one of the dots of another card, none on the side its own arrow comes in from,
or onto any piece of a right-angled connector, which lights up with a dot on each side: the branch hangs on that piece
at that point, on the lit side, on a short connector across the piece, turned to grow that way with its children, and the
map makes room so nothing overlaps (among the siblings it comes before or after that card, as the map shows it); on the stem's outer side it goes among the siblings at the point where it is dropped (after the connectors above that point, before those below); on a curved or straight connector it becomes the sibling
of the card that connector leads to; never a parent in between; or into the gap between two
siblings to place it among them (between siblings far apart, anywhere in the empty space between their cards), also beside its old parent one level up: the branch
really moves there on the board, arrow and outline order included; siblings go clockwise, as in the outline: above left to right, right top to bottom, below right to left, left bottom to top; a finger holds first, the pen and the
mouse drag at once). A moved or new card takes the size of the cards already at its level (setting).
**Map layout** (bar, per map; the default in the settings) lays out the branches not moved by hand: to the right,
left, down or up, both sides, above and below, or compact in every direction (each branch where the map stays
smallest, at every level); a card with many children (6 or more by default) spreads them in groups of 3 toward
different directions. Special layouts: fishbone (spine to the right or left, children on slanting bones above and
below), timeline (downward with children right and left, or to the right with them above and below), tree list
(every level indented under its card), radial (children on a circle), org chart (a row below, tree lists under
it), sequence (down, right or left, each card joined to the one before) snake (rows back and forth) and table (levels in
columns, each card in a cell as tall as its rows), fan (a small cluster round the side the card grows to) and shelves
(rows hung from a trunk, lists under them). **Organic** is a radial map without empty rings: curved branches leave in every direction and each slides
into the free room nearest its card, hollows between other branches included; very many children stand along a trunk. Whole
branches are also drawn smaller round their card, as a sector you open by zooming in (Map layout → **Organic: make whole
branches smaller**: no, a little, medium, a lot); the first card's children and sizes set by hand stay as they are.
**Mix of small layouts** picks for each card the one that suits its branches
and takes the least room; every layout, the mix too, can be given to one card's children only. **Spread many
children**, at the end of the same menu, turns that off and on. Branch sizes work with every layout: the palette on the bar
sets each generation's own size, and its **Other ways to size branches…** the whole map's or one card's children's, and can **make large
branches smaller by itself** (a little, medium, a lot; whole map or the selected card's branch): it finds the branches much
larger than their neighbors, shrinks each as a whole and goes on inside them; one Undo takes it back.
**Look** (the palette on the bar) tells the families apart, in this view only (the cards keep their own colors): cards
colored **by mother** (sisters look the same, another mother's children differ), main branch, generation or tag, on borders,
backgrounds or both, with four palettes, connectors included; borders dashed, dotted or a different line for each mother,
and their thickness; a **dashed limit or a background around the children of one mother**; and the **size of each generation**.
**Show this map as…** (the eye on the bar) turns the map into the indented table, text or 3D and back.
**One card at a time** (a view of its own: its button under ∞ and the table's in the side bar, **One card at a time: open or close**,
or the same menu) shows only the card in hand, its mother and its children, as near as they fit. A tap on
a child goes to it and brings its own children near, a tap on the mother goes back up; zooming in and out does the same.
Children stay on the side they have in the whole organic map, which is seen very faded behind (tap a faded card to go
there), or take an arrangement of their own round the card. The children's children can be shown too; sizes, room and how
faded the rest is are set from the bar. Buttons go to the next and the previous card of the whole map, as in a
presentation, and the names at the top say where you are. Children are moved by hand only while **Move the children by
hand** is on, and stay where they are put.
A tapped card with children shows two round signs over its corner: **table** turns its children into a table at once,
**grid** into a grid, in a card of their own, the card's child (the children's branches start from it); with a table
the same place shows a cross that takes it away. Every 3 children in order one column and one branch, at most 3 columns
a row and a line before the next row, entries in their cards' own font and size, with links and highlights, wrapping like
cards; with shrinking levels the table and the children are one level smaller than their card. The real children branch
out of the table card; tap a name to go there (an arrow-up sign over that card goes back to the table), drag an entry
(pen, or hold first) above, below or into another column to change its place among the children, its column and its
branch together. A layout for one card's children only is in its menu → **Show the children**. Without a
table, dragging a child onto another branch of spread children moves only that one.
**Zoom on a branch**: with the zoom button on the bar, a pen or finger tap on a card (or **Show only this branch** in its menu)
shows only that card and what grows from it, as if it were the whole map (laid out again by the map's rules; **Map
layout** then gives the branch another layout for this time only) or, by setting, only hiding the rest; **Show the whole map** (bar, a map icon) or a pen tap beside
the cards brings the whole map back, the zoom staying on for the next card (a finger tap beside the cards does nothing).
**Saved views**: while zoomed, **Save this view** keeps the branch (with its layout for that time) in the map's file;
the **Saved views** button lists them as an index in the map's own order, whatever order they were saved in (a view
inside another's branch one level in), and opens one with a tap, zoomed on its first card. A view can keep several ways to show it (each its own
layout, shown alone or only hiding the rest), chosen from **Ways to show this view**; **Manage saved views…** renames
views and ways, changes their layout and mode, opens and deletes them.
**From view to view**: opened from the index, or with **Go from view to view** at the top of the Saved views list, a view shows its branch only until a deeper
saved view starts; that card keeps its usual look, with a small link sign beside it that opens its view, and the whole map
ends at its top views the same way. Off (chosen again, or **Show the whole map**) the map is always in one piece. **Deeper
views as links** in the settings turns this off altogether. **Arrows** (on screen while zooming, or the arrow keys) move to the parent, a child or a sibling,
whichever lies that way; past the end of a view they go into the deeper view (zoomed on its first card), and back from
its start to the view that holds it, onto its card; the next arrow toward the parent goes to that view's first card. Two
corner buttons of the arrows jump between views: **back** (Page Up) to this view's first card, then to its card in the
view above, then to that view's first card…; **in** (Page Down) straight to the next deeper view's first card. The index
shows names as text. The map's bar is in groups (moving, layout, editing, window), with the views' buttons in the last
group on the right. A table card's frame is as thick on screen as its card's border.
**Show this branch as text** (bar, under the eye): the zoomed branch (else the tapped card's, else the map in view) on enhanced
Markdown sheets, the first card a heading and the others list items by level, with the sheets' zoom, levels and pen;
changing the words of a line changes its card (adding, removing or moving lines is left to the map); **Back to the
map** returns to it as it was.
Double-tap to edit; the **+** buttons beside a tapped card (or its menu) add a child or a sibling (when its children
hang on the siblings' side, the child **+** goes on with the branch's own way); after closing the map, a map with a
recorded layout arranges itself again on the board; the
**−** button on a tapped card's edge, on its children's side (or **Collapse branch** in its menu), folds the whole branch away
and then shows how many cards are hidden (tap it to expand; the board folds the same branch, `collapsed`); the
lasso picks several cards for size, level and direction, and its corner handle resizes them freely (only the picked cards: the ones under them that are not picked stay as big as they were);
the bar has **Undo** and **Redo**; connectors follow the board's style or are curved, right-angled or
straight (setting), and the layout keeps right-angled connectors from crossing each other or running under a card
(groups of branches that would meet move further out, with their connectors); the pen writes on the cards at their own size (thin like the card, or the same width on screen at any
zoom), the ink shows as soon as the pen lifts, and two fingers zoom while writing; **Highlight or color text** in the bar marks words in the cards as on the board. **Grid sizes** shows the levels as the grid does (read only). Sizes and directions are saved
in the canvas (`mapScale`, `mapDir`). The panes button in the map's bar shows the same map in several
panes of the tab, as the grid does, each with its own view; a branch dragged from one pane into
another lands there by the same rules; each note remembers its panes and their views on this device.

**Indented table with infinite zoom** (Lyndilsaid Extension) — the same map as one table (the table
button under ∞ in the side bar, **Indented table with infinite zoom: open or close**, or the eye in
the infinite map's bar, which goes back and forth). A card is a cell; its children are the cells
on its right, made smaller until together they are as tall as it is, at any depth, and the zoom has no
limit. Everything is set from its own bar:
- **Downward** (the arrow-down button, off): the table turned, with children under their mother, side by side, and as wide
  together as she is. It works in all three ways below; cells are then dropped at the left or right of a sister, and the
  arrows on the bar move a card left and right.
- **Rows**, **Titled grids** or **Grid and list**: the children under each other; or together in a grid that carries their
  mother's name, arranged as in the Grid mode; or that grid and, after a bar in the same cell, the cards that have
  children once more, one under the other, each with its own children's cell right beside it and as tall as its place.
- **Mother's name above her children** (on, the heading button): a colored heading says whose children a group is, when
  their mother is out of view.
- **A sign to show one family as a grid** (on, rows only): a small grid sign at the end of each family's heading shows
  only that mother's children as a grid, while the rest of the table stays in rows where it was; the same sign (now three
  lines) puts them back. Only a way of looking: the table opens in rows again.
- **Fitted** or **Real size**: a fitted card is only seen smaller, its text and handwriting keep their layout.
- **Card inside the cell** or **The card is the cell** (the whole cell is colored; sisters share their color).
- **Drag a cell**: at the edge of another it goes beside it, in the left half of its middle it becomes its child, in the right half a group
  with it, with the place marked and in words.
- **Colored background** (off) fills the cells with their family's color, seen through every card without a background of its own; **Condensed cells** (off) makes them as small as
  their cards allow, as in the grid. A thick dark line parts the children of two mothers.
- **Table options**: the cells' color (one for each mother's children, the card's own, one for each level, none), four
  palettes and their strength (from nothing to full color), room round the cards, columns lined up in the whole table, the lines and the
  thickness of the outlines: families thickest, then groups, sub-groups and cells. Cell lines are always thicker than
  the cards' own borders (can be turned off), and empty room parts one mother's children from the next's. A card's menu gives one cell, or its
  children's cells, a color of their own.
- **Groups and sub-groups** (the Grid mode's own, shown in both): lasso some cells and tap the group button; the card's
  menu sets the outline's thickness, line and color, chooses the group whole or undoes it.
- **Editing**: tap a card and the bar has edit, add a child or a sibling, up, down, one level out, inside the
  cell above; or drag a cell to the edge of another (beside it) or to its middle (inside it).
- **In 3D**: the eye on the bar opens the table as buildings, on the card you are at, with children on lower roofs.

**Infinite paper** (Lyndilsaid Extension, preview, off until turned on in the settings) — a view of the
canvas made for drawing (the board-with-∞ button of the side bar, or **Infinite paper: open or close**), with a zoom
that has no end (nested frames, each 65536 times finer than the one above, keep every stroke exact at any depth; the
bar shows deep zooms as a power of ten, such as 1·10³⁰ %). One engine draws everything at every zoom: the cards are
the board's real cards (formatted text, pictures, PDFs, notes, built with the board's own styles) placed by the paper's
camera, so nothing changes look while zooming; only a card far bigger than the screen or a tiny dot is drawn as a simple
box. With the pen off, a tap selects a card (a frame with four corners, and **Edit the card's text** and **Delete the
card** above it; Delete / Backspace and Esc with a keyboard), a drag moves it (a card that fills the screen once it is
selected), a corner resizes it, two taps type in it where it is, two taps on the empty paper make a new card, and links in
a card open in a new tab; ink lies over the cards. The bar above a selection also holds the board's own selection
buttons (color, border, fill, shape, text size, alignment, layers, lock, copy…). A selected card has a dot on each side:
drag one onto another card to connect them, or onto the empty paper for a new connected card; a tap on a connector
selects it (label, delete, and the board's connector buttons). A selected connector's arrow end has a dot: drag it to another card (the
connector moves there), onto the empty paper (a new card) or past the sheet's edge (a link to a new page), also for
connectors drawn from a frame's border. Free lines and infinite lines are drawn as lines in the paper too. The paper's **lasso** (bar) selects cards and strokes
together at any depth (strokes far smaller than the view too; a drawing partly inside is split), then a drag moves it
all (each drawing exactly: it stays where it is let go at any depth, and the frame fits the strokes closely) and the square outside its corner scales it all (cards' text and border
too). A card dragged onto another shows two choices: **Child** and **Sibling** (they follow the way the map grows: Child on the
growing side). Dropped on a connector a card becomes a sibling of the card the connector leads to, in the order of where it
was dropped (on a right-angled piece, **Hang here**: the branch hangs from that point, across the piece, as in the map);
dropped in the empty gap between two siblings it becomes their sibling there. Moving a card among its siblings changes their
order. A map arranged once with **Auto layout** arranges itself again after every change in the paper, and stays on its
sheet (a map that would come out past the edges is moved back onto it); page links on a sheet's edge stay out of the
layout and are put back in place afterwards, and cards with pen strokes keep their size so the strokes stay on their words.
Cards scaled in the paper show at their own size in the grid and column views. A dropped card takes the scale and text size
of the card it joins and fits its text up to the maximum width (the auto-resize setting, at the card's scale); so do blocks
from the drawer. Blocks dropped from the drawer on an empty spot take the look chosen in **How new cards look**. A card
dragged past a sheet's edge always gets the new-page question. With **One page at a time** the view zooms out to a quarter
of the sheet. **Add a child card** and **Add a sibling card** go the way the map grows (to the left in right-to-left maps,
side by side in maps that grow downward), as on the board (a card with no mother gets its sibling beside it, in the same
look). The paper does not draw the grid's frames and groups, dividers or the bars along a card's sides any more (they were
removed in 0.155.0): groups are made and shown in the grid and in the zoom grid; a named group stays a card with its name,
its cards still its children, and the groups stored by the grid are kept. Cards stay where they are put. Everything
collapses: the round button beside a card with children folds its branch away and shows how many cards it hides (tap to
open it). A card can hold an infinite paper of its own (hold a finger on the paper → **New
infinite paper card here**): a page of the same canvas, shown as a small picture in the card and drawn only while you are
in it; double-tap it or tap **Go into its paper** to write in it, and the arrow at the start of its bar leads back.
Any other card has **Go into this card** on its bar (always shown, first; also in its menu): the view goes into the
card's own infinite paper, where only the card is (its edges marked); what is drawn there, past its edges too, is the
card's own (`innerOf`). Back on the whole paper (**Leave the card** on the paper's bar) the card is a window on it: only
what lies within its edges shows (on the board, in the grid and the columns too); moving or widening an edge shows more
of it, the text always fits the card, and shrinking or growing the card scales its drawings with it. A single selected card has, besides its resize corners, the round corner that scales it whole (text and border too).
A card dropped on another takes that card's look (a child: the look of the mother's last child). Several groups picked
with the lasso: **Make the groups real groups** in their menu names them all at once. A frame's border is as thick as
its cards' border. With the lasso on, fingers still move and zoom the paper (the lasso's **Fingers** setting), and the
pen on a card moves it at once. The bar over a selection follows **Customize the bars** (popup over the selection), as
on the board.
**Background** on a selected card's bar gives it squares, lines or dots (on the board too). A card pulled out of another
takes its look and size, over the look chosen for new cards; a selected card shows two **+** buttons beside it (filled:
child, ringed: sibling, as on the board's mind map) and its bar also has **Add a child card** and **Add a sibling card**, **Color** (the six colors, none or any color), **More** (the board's own card or connector
menu: auto layout, fit, templates…), and **Scale everything** (25 %–200 %) shrinks or grows a selection in proportion;
connectors show their thickness; a connector without its own color takes the color of the border the card it goes to shows (its border color, else its color), and its thickness follows that card's scale. A text card too large on screen to be a real card is drawn with the very same line breaks as the real card, so zooming in never rewraps its text. Page links set on a sheet's edge go back onto it after **Auto layout**. Connectors leaving a frame (from one of its cards to that card's own children) start at the frame's border, named after their card when they go to a frame; with that card selected they leave from the card itself; the connector to a frame takes the route of the map's connectors (right angles, straight). Holding a finger on a card (or the selection) opens the board's full menu, every item of every module (Fit text, auto layout, templates…). A page link's sign selected alone gets the scale corner to shrink or grow it; a card resized by hand stops fitting its text (as on the board), so pictures shrink back. Blocks dragged
from a note or the drawer get the same three choices. Connectors keep their route (right angles,
straight, hand-placed bends). It opens with the pen off (cards can be touched and moved at once); with the bar's pen on, the pen and the mouse draw with the
drawing tools (pens, highlighter, eraser, lasso), one finger moves the view and two fingers zoom at any time (once the
pen has been used, a finger only moves and zooms: it never selects or moves cards, boxes or symbols),
even with the pen on (a palm resting while the pen writes is ignored); Ctrl + wheel and the bar's buttons zoom,
the zoom level in the bar goes back to 100% when tapped, **Whole drawing** shows everything. To write at the
same size again, the pipette then a tap on a stroke keeps the zoom and sets the pen to that stroke's size (zooming only
past the pen's range). **Width when you zoom**, in the pen's own panel on the drawing bar, keeps the pen **Same on screen** at every zoom
or **Fixed on the paper** (zoom in and the line looks thicker; the pipette then sets that kept size). **Bookmarks**
(bookmark button): a panel of named places and zooms kept in the canvas, in folders and subfolders that open like a file
browser (a folder shows only what is in it, the arrow goes back, new bookmarks go into the open folder); tap to fly there,
rename, move to a folder, move to the view of now, delete, sort. Its second tab, **Contents**, lists the chapters of the
note on three levels, each with its place and zoom: **+** adds the view of now, and with the lasso **Add to the contents** makes
a chapter of a title written by hand; the arrows beside a line move it a level in or out. The zoom buttons step by a set amount
(×1.6, ×2, ×4 or ×10, setting **Zoom button step**), so in and back out lands on the same zoom. The pen keeps its
width on screen at every zoom, and ink drawn deep is stored at the size it was drawn (`inkScale`, `inkOffset`
on the ink card), so it stays exact at any depth and shows on the board where it belongs. Cards made, moved or resized deep in the zoom are kept
the same way (`cardFrame`), so they stay exactly in place at any depth too, and so do **Scale**, **Arrange the
frames**, the grid order read from the paper and blocks dropped from the drawer. Only what is on
screen is drawn, on one 2D canvas, with tiny strokes skipped or drawn as dots, so thousands of strokes stay
smooth. Card text is drawn at any zoom, even letters far bigger than the screen. With more than one page, **All pages as one map** shows every page at once, each hanging by a
connector from the card that leads to it and laid out like a map (each page to the right of the page it
comes from, nothing moves in the note); it is an overview: tap a card there to open its page. The paper uses the canvas's own bars over it: the bottom bar (new card, note, media, lasso, pen, shapes, layout, every
module's button) and the side bar (zoom, undo, redo, modes, layers…), customized as on the board with **Bar buttons**
(hide, reorder, add any command such as Fit text); a card added from the bottom bar lands in the middle of the paper's
view at the size of the writing there, ready to type in. The paper's own buttons (pipette, bookmarks, pages…)
come at the end of those bars; **Customize the bars** (gear) places them. Each note remembers on this device the
page shown, its view, the last view of each page and the pen's size mode.
With a page format (**Page format…** on the paper's bar) the sheets lie on a desk, numbered; the arrows turn them (the Settings → Page format → **Default page format** sets the size, ruling, ruling color and width and desk color a new page format starts with (formats without their own ruling or desk color use them too).
last one adds a page; each page comes back at the zoom and place it was left at) and **One page at a time** keeps the view on one sheet like a notebook (a finger pushed on past
its top or bottom turns the page; the view moves freely over the sheet up to its edges). **Background**: squares, lines
or dots, with their color, line width and gap; the desk around the sheets is gray or a color of your choice, and ink
shows only on paper, unless **Paper around the sheets too** is on (no limits around the sheets). A page link is a sign: a round link icon that is part of the page (it grows and shrinks
with the zoom like the writing; setting **Page link icon size**), on the board too, without the name unless the setting
**Show the page's name beside link icons** is on; drag it with a finger to move it; following it keeps the zoom last
used on that page. A stroke that goes past its sheet's edge asks **Continue on a new page?** (next page or a new linked
page, whose link sits on the sheet by that edge; setting **Ask to continue on a new page**) (the new page starts with its link back in the top left corner of its first sheet, setting **Where a new page starts**; links on a sheet's edge always stay on it, after Auto layout and the lasso too, and slide along the edge when dragged); so does a connector pulled
out of a card past the sheet's edge, and **New linked page** then puts the new page's sign right on that edge, the connector
going out of the page through it; the new page starts with the link back right on the edge the connector comes in from,
the connector going on from it to a new card ready to type in, and a copy of the card it came from (text and look,
`ghostOf`) beside the link (in **All pages as one map** the copy is hidden and the connector starts at the card itself).
Cards (one, the selected ones, or a group) dragged past their sheet's edge onto the desk ask the same: **New linked page**
moves them to a new page, and each connector between them and a card left behind goes out through the link on that edge
and, on the new page, comes in from the facing edge through the link back to them. Hold a finger for **New card
here** (made as big on the paper as a card looks at that zoom: deep in the zoom it is tiny on the board, `cardScale`).
The pen bar keeps its own lasso for strokes only (move, resize, delete, lock, **Move to another page**). **Link to a new page (with a copy of this card)** (selected card's bar or its menu) puts a link sign beside the card
and starts the new page with an editable copy of the card (text and look) and the link back above it.
**Link to a new page** (bar button, or hold a finger on the paper) leaves a card with the page's name where you
tap and opens the new page, whose first card leads back (Pages module); a tap on a link card follows it, **Pages index**
lists every page with its subpages, and a held finger can also put an **index card** there. The pin button makes a
canvas always open straight in the paper, or the setting **Open every canvas in the Infinite paper** does it for all.

**Notes on handwriting and sticky notes** (Lyndilsaid Extension, in the Infinite paper) — circle one or more
handwritten words with the lasso and press **Add a note to this handwriting**: a thin ring stays around them (it
can be turned off) with a small cloud on its corner. **Sticky note** in the bar, then a tap, puts a cloud anywhere;
drag it to move it. A tap on a cloud opens the note in a window over the page: an infinite paper of its own, with the
same pens and zoom and a choice of squares, lines or dots, and a **text** section (type, dictate or paste; bold, italic, headings,
lists). The window can be made larger by its corner or fill the page; its arrow closes it and you are back at the same
place and zoom. Hold a cloud (or right-click it) for the ring, the name and **Delete the note**.

**Links between notes and their graph** (Lyndilsaid Extension) — in the Infinite paper hold a finger and choose **Link to another
note here**, or circle handwriting with the lasso and press **Link this handwriting to another note**: choose the note (or type the
name of a new one) and a sign stays there; a tap on it goes to that note. **Graph of notes** (command, and a button of the paper's
bar) draws every note and canvas of the vault, flat or in three dimensions: full lines are links, dashed ones join a note to another whose title it says,
even with no link. Tap a note for its connections and **Open**; show only what is around the current note, or find one by name.

**Links to a place** (Lyndilsaid Extension) — in the Infinite paper hold a finger and choose **Copy a link to this place**, then hold it
anywhere else, in the same note or in another one, and choose **Paste the link here**. Both ends get a sign, and each leads to the
other's exact point and zoom, however deep (**one way only** leaves the far end alone). Handwriting circled with the lasso can carry the link: its bar shows a pin once a place is copied.
Hold a sign to rename it, delete it, or **Arrive at the zoom I am at** instead of the one kept. Move a sign (by dragging or with the lasso)
and its place moves with it: links arrive where the sign is now. Links to another note count in the graph of notes; those inside one note do not.

**What the lasso holds** (Lyndilsaid Extension) — circle handwriting and a small menu with names opens beside it: **Cut**, **Copy**,
**Duplicate**, **Delete**, **Convert** (neat handwriting, typed words, formulas, tables), **Copy link** (to that part), **To a page**, and under
**More** the note, its words, tags, contents, size, card and lock. To paste, tap an empty spot with the lasso on, or hold a finger on the
infinite paper: on another page or in another note too.

**Notes from the Boox** (Lyndilsaid Extension) — **Bring in a Boox note…** (command, or a folder's menu) reads a `.note` file exported
by the Boox's own notes app: each page becomes a sheet of the infinite paper, each stroke stays a stroke with its pen, color and pressure, and links between
its pages still work. The file is not changed; typed text, pictures and ready-made shapes are left out, and it says how many.

**Sound while you write** (Lyndilsaid Extension, in the Infinite paper) — the **microphone** on the bar (or hold a finger, **Record sound
here**) records while you go on writing; the sound is kept with the attachments and a small microphone on the paper plays it, with a bar to
move in it and a faster speed. Lasso some handwriting written meanwhile and press **Hear what was said while writing this**: it plays from that
moment. Hold the sign to delete it with its sound. On a tablet the app must stay in front while it records.

**Layers in the Infinite paper** (Lyndilsaid Extension) — the board's layers hold there too: handwriting goes on the active layer, a hidden
layer is not shown, and the pen, the eraser and the lasso leave a locked one alone. The three dots on a layer's row open its menu for a finger.

**Words in handwriting** (Lyndilsaid Extension) — **Search the notes** (command, and a button of the paper's bar) looks in titles,
cards, sticky notes, notes and in what the handwriting says, and flies to what it finds. The Boox app reads handwriting on the
tablet itself, two languages at a time (each is downloaded once, then no internet is needed): when a sheet is closed, while nobody uses
the tablet, at a chosen hour (with the app open) or all notes at once. Obsidian has no reader of handwriting: there the words the app read are
found, and on any device you can circle handwriting and press **Write what this says**. **Words of this note** shows every line read, to
correct it, and keeps more words that should lead to the note. The graph of notes uses these words too.
**Tags**: circled handwriting takes tags of its own (**Tags of this handwriting**), and so does the whole note (**Tags of this
note**, command and a button of the search). The search lists every tag to tap, the #tags written in cards and notes included;
`#tag` shows every place that has it, and words after it are looked for only in the notes with that tag.

**Neat handwriting** (Lyndilsaid Extension) — circle handwriting with the lasso and press **Neat handwriting** (or run
**Neat handwriting: everything on this page**). **Straighten and align, in my hand** levels the lines, evens out the words
and lines up their starts, keeping your own letters. **Turn into typed words** shows them in a font, each word where you wrote it:
three hand-like fonts come with the plugin, and any font of the device can be named. Both are reversible at any time with **Back
to my handwriting**, also after moving or resizing them. **Align the lines** sets them to the start, the center or the end, or at the same
distance. **By itself as I write** does it a moment after you stop. In the Boox app, two taps of a finger on handwriting read it and turn
its lines into typed words; on typed words (and in Obsidian, which cannot read handwriting and asks what the lines say) they open the same menu.

**Formulas and tables from handwriting** (Lyndilsaid Extension) — in the same menu, **Turn into a formula** reads what you circled
as a formula (fractions, roots, powers and indices, sums and integrals with their limits, accents, matrices) and shows it typeset in
your font and color; two taps of a finger do it when the handwriting looks like a formula. **Turn into a table** makes a table with lines
from words, numbers or formulas written in rows and columns, with or without lines drawn between them. Everything is read on the device,
in Obsidian too, without internet. **Correct the formula** edits it as in LaTeX with a preview; **Back to my handwriting** undoes it.

**Mind maps drawn by hand** (Lyndilsaid Extension, in the Infinite paper) — with **Mind map by hand** on in the paper's bar, a
rectangle drawn round handwriting makes it a real card with the writing inside, still editable; an empty rectangle is an empty card
to write in. A line or an arrow from one card to another becomes a connector (the card it reaches is the child), and an arrow with its head
that ends on empty paper makes a new connected card there. Rectangles and arrows may be drawn in more than one stroke, at any zoom.
The cards stay where you drew them and are those of any mind map: move them, fold them, lay them out when you want. Undo gives the drawn
strokes back; with the button off, rectangles and arrows are plain drawings.

**Schema mode** (Lyndilsaid Extension, in the Infinite paper) — give the cards a hierarchy by where they sit. The
**Schema mode** button of the paper's bar opens the **schema bar** at the top of the paper. Drag a card onto another
and lift it on an indicator: a strip along a side, whose two halves mean **child** (with an arrow) and **sibling**
(same level), or **Box with this** in the middle. Two cards put together outside any box make the box by themselves;
boxes follow their cards (always a plain rectangle round them, growing and shrinking as cards come and go; lines inside
never run past the border); the cards around make
room; inside a box, **Box with this** makes a sub-group under a level-2 bar from border to border. Dots between cards
appear by themselves across the gap (⋮ side by side, ⋯ one under the other). With several cards selected, **Group**
puts them side by side in reading order in a box of their own (same level). The **Mind map / Standard** switch in the
schema bar changes how cards are dropped: Mind map offers child, sibling and Box with this; **Standard** drops as the
grid does: near a card a thick line shows the side nearest the finger and the card goes right there, at the usual
distance (no new box); just past the line, **Child** puts it there as close but read as
that card's child, with a small thin arrow; along the side the card stays where it is let go (snapping to the card's
edges or under the cards already there), so small cards stack beside a tall one, and only the cards it would touch
move, just enough; on the middle of a card, **Box with this** or **Child box** (a new box beside it, linked from the
card; in Mind map mode under **Box with this**); away from every card it stays
where it is let go. Drag a card to a box's border (the choices sit outside it) for **Title of this box** (in a
tab on the top border, at its left), **New section here** (the box grows on that side, with a bar), **Child box** or
**Sibling box** (a new box takes the nearest free spot beside it, like a mind map; boxes stay where you move them). On
a page with sheets, a card dropped on a card can also go through **Portal: new page**: a connector from the card to a
round link on the sheet's nearest edge, the card on a new page behind it. Inside a box the section under the finger lights up: **Into this section** (right beside the card nearest to where it is let go, or after its last card), near
a line **Above the line** / **Below the line**, or **Title of this section** (at its top left, framed in its corner).
Each sub-section (opened by a line with a level tag) is lightly tinted in its level's color; a line inside a box takes the color of the level below the box (blue in a purple box), its **+** tags sit in the line, and a section's title frame takes its line's color. Selected cards inside a box show a named **Make a sub-section** button (nothing moves: a line of the next level goes round the cards where they are, stepping at right angles round a row they share with other cards) (outside a box: **Group in a box**); one selected card inside a box shows **Title of this section** / **Title of this box**. The schema bar has one icon per symbol — box, bar, short bar, dots, bracket, arrow,
consequence, brace, heading: drag it onto the paper (or tap a preset, then the spot) and it takes the look of its
level (**Automatic**: purple, blue, green, yellow, pink, light blue, orange for levels 1–7); tap the icon for its
presets (settings: **Symbol presets**, eight to start with, black included, editable; a box's border is drawn thicker than the bars of the same preset). Bars route around the cards
with right angles, and step round a card later moved onto them. Tap a placed symbol (a box: its border) to select it
and open its menu (Automatic or a preset, flip, straighten, delete; also on its ⋯ button); drag it to move (a box
takes its cards; a lasso round a box and its cards moves or resizes them all, box, bars and signs included), drag its round handles for the corners and the square ones to bend a side at right angles. Each
drop writes "schema: drop … placement OK" (or the problem found) in the Debug log. Drawing the symbols with pens is
shelved: the setting **Schema pens** brings them back. The pens: the **Box pen** (a closed shape
becomes a straight rectangle, a rounded one, an ellipse, an L-shaped or stepped box with many right angles; an open
line becomes a straight bar whose ends snap to the box or page edge they reach; a line from one box to another joins
them at the same level, in that order, and with an arrow head drawn at its end the box goes one level down), the
**Sign pen** (dots = same level; a bracket bar ⊢—⊣ under cards joined by dots keeps them as one row; a bar with ticks
and an arrow from its middle, a short bar with an arrow head across it or a curly brace = consequence of all the cards
before, under a line at their level; a plain arrow from a card = what it points at goes straight under that card;
H by a card = heading; +, ++, +++ by a bar = the level of the section under it, and by a bracket bar = the cards it holds become a heading of that level (text: Section), with what follows forming the next one; an arrow head on a bar = the order of
its sections; tap a consequence sign or a box connector to choose what it writes or its level), the **Connector pen**
(from a card to a box: the part inside the card's box is hidden, the box shows the card's text as its title, and past
the sheet's edge it asks for a new page as connectors do; from box to box with no arrow head: same level) and the **Schema eraser** (tap a box, bar, sign, or one arrow or tag of a bar). With
an Apple Pencil only the pen draws; fingers move the view. The same symbols without drawing: with the mode on, the
bar over selected cards places a **box around**, **H**, **dots**, a **consequence** or a **bar** below or to the
right, a **section level** on the bar above, or a **connector to a new box**. **Outline** shows the hierarchy read
from positions only (boxes, sections between bars read in order, titles on borders, signs; never the cards' text),
and copies it as Markdown, makes a note of it (card text, links and embeds untouched) or a mind map. What a
consequence writes is a setting: a phrase (yours or the default), a dot, a square or nothing. Headings deeper than
level 6 are written as collapsible callouts (`> [!h7]+`), or, as set, as bold lines or level 6. Saved in the canvas
(`x-opc.schema`), per page and zoom depth. Its options have their own **Schema** tab in the settings (how cards are
dropped, consequences, deep headings, automatic dots, pens, presets). In Mind map mode a child hangs from its card by a
real connector (read as its child); entries dragged from the drawer or a note get the same indicators as a card.

**Heading styles** (Lyndilsaid Extension, notes) — a color and a size for each Markdown heading level, in notes and
cards, reading view and editing, plus levels 7 to 9 for the deep headings of Schema mode. Ready-made styles (the
theme's, rainbow, blues, grays) set every level at once; each level can then be changed or reset on its own.

**Enhanced Markdown** (Lyndilsaid Extension, notes) — a second way to show a note: on A4 sheets (or A3, A5, Letter,
Legal) with the infinite paper's zoom (pinch, Ctrl/Cmd + scroll, or the −, fit width and + buttons beside the page
number; the text stays sharp at every zoom) and pen (pen, highlighter, eraser, color, size, undo and redo on the bar at
the top; once an Apple Pencil is used, fingers only move and zoom). The file stays plain Markdown, exactly what
Obsidian shows: with the Text tool a tap on a heading, list item or paragraph opens its Markdown in place and only
those lines are written back; a tap below the last block adds one at the end; links open, checkboxes tick; a change
made in the normal view shows at once. An open block writes on like a text editor: Enter goes on in a new line (the
next list item with the same indent and marker; on an empty item it steps out), Shift+Enter is a line break inside
the block, Backspace at the start and Delete at the end join the line above or below, the arrow keys at a block's
edge go on into the next block, Tab and Shift+Tab move a list item in or out. Swipes in this view never open the
side panels or the command palette. Each stroke sticks to the block it was drawn on and moves with it when text
above changes; the ink is kept in a file of its own (setting: ink folder). The icon in a note's header (and the
command **Switch between normal and enhanced view**) switches views, remembered per note; settings: open every note
in it, page size, margin, room between pages, text size, deepest zoom, what a tap on a block does. The hierarchy shows on its own
(buttons on the bar, options in the settings): a small **section index** before every heading and list item (2.3.1;
on by default, never written into the note); **level colors** from a list of colors, starting again from the first
under each heading (list items only or headings too; the text or only its bullet, symbol and index); **list levels**
indented, as **symbols** (no indent: a symbol whose shape and color change with the level, wider for deeper levels,
the level number inside, wrapped lines aligned) or **past the page's edge** (deep levels keep their width; a tap on one
brings the view there, a tap on a higher level brings it back); one **size of everything** multiplier.
Pages (the **Pages and columns** button; defaults in the settings): portrait or landscape, 1 to 3 columns, pages going
down, across or **3 side by side** (rows of three pages touching, like one landscape page in three big columns), and
**book mode** (every heading, up to a chosen level, opens a section across the page with a line in its color; the text
under it goes in columns from left to right up to a chosen column height, then on in a new row below; dashed lines part
the blocks of text, thin lines the columns and rows, all in the heading's color; a block that does not fit goes on in
the next column); **from page … on** changes the format from one page onward, like a
section in a word processor. A note's own choices are kept with its ink, never in its text. The same menu switches
between **pages** and **continuous** (the whole note on one sheet, no page breaks; also the **scroll** button on the
bar) and left or **justified** text, and has the **page size**: the paper sizes, or **My own**, a width and height in
millimeters. **Lines above headings** (its own button) draws a line in each heading's color above it, however the pages
stand, as thick as you choose, in this note or in every note. **Font** with no line selected changes the whole note;
**Select the whole note** (list with check marks, or Ctrl/Cmd+A) takes every line at once.
**Page width** (bar button; also in the settings): *fit the screen* (default: the page fills the screen's width and the
view moves only up and down; a table or list wider than the page slides sideways on its own), *text fits the screen*
(the page is as wide as the screen at the text's own size) or *move freely*. A quick swipe glides on; the navigation
speed chip on the bar speeds moves and zooms up. **Margins** (bar button): above, below and at the sides, step by step.
**Page breaks** (scissors on the bar): a paragraph or list item that does not fit at a page's foot is split at a line
and goes on on the next page, a table at a row; text blocks and objects (tables, code, formulas) can instead move whole
to the next page, the room they leave filled by a frame with an arrow (or left empty). Pictures are never cut. In the same menu, **Where headings start**: each heading size follows on, starts the next column
or a new page. **Color around the pages** (paint bucket on the bar) sets the background outside the pages. In every menu
the **i** beside a title explains its choices.
Lines: a first tap **selects** a block (setting: or edit at once) and shows its **line tools**: one level up or down
(indent for list items, # for headings, children come along), a level chip to jump several levels, move up or down past
the next line, edit, **add pictures** (from the device into the vault, beside the line's words, several side by side)
and **add a drawing** (a new infinite paper shown in the line, a tap opens it); a tap on a picture of a selected line
opens it on an inner infinite paper to draw on, the drawing taking its place in the line. Hold a line's bullet (or a selected line anywhere) and drag it: an indicator
shows **Before**, **Sibling** or **Child**. **To another page, with all that is under it** takes a line's whole hierarchy to
a **hidden page inside the note** (like a chapter apart: not among the note's pages, the text unchanged, still in the general
index at its level, may hold other hidden pages) or into a new note. A link after the line opens it alone; the way back is
at the end of its title. Both can be a sign or words of your own.
**Text across blocks**: hold a word and drag over the other lines (or drag with the mouse): two handles change the
selection letter by letter, and a bar copies, cuts, replaces, deletes, makes bold or highlights exactly those words;
from an open block, dragging an end of the chosen words (or **Go on into other lines**) turns them into this selection. The **Select lines** tool draws a lasso to act on many lines at once.
Converted parts: a heading's section, an item with its sub-items, chosen lines, or a start mark to an end line can be
shown as a **mind map**, **radial map**, **fishbone**, **tree**, **diagram** (boxes and arrows, our own, not Mermaid),
**table by levels**, **table with a column per branch**, **grid of boxes**, **zoom grid** or **indented table with infinite zoom**; the note's text
does not change (kept with the ink). The indented table is the infinite map's: a line's children beside her, as tall together
as she is, as rows, titled grids or grid and list, to the right or downward (the part's menu); zoom in to read deep lines. The zoom grid is a table of boxes (cells per row settable) whose boxes with children show their sub-grid
as the zoom grid view does: in their place once zoomed in on them, by a button on the box (the part's menu also shows
every sub-grid at once and puts them back), or small under their text past a thin line; chosen in the part's menu, with
its depth and what follows it as in the other forms. Boxes wrap at a chosen width, show links and are their lines: a tap selects one to edit, move or change
its level. The part's icon menu: another form, back to text, fit the page width or keep its size, options for this part
(box width, room, text size, shape, lines, level colors), open on the infinite paper (changes there come back into the
note's lines), copy as Mermaid. Each form's look and what a tap on a part does are in the settings. The **Tables and
diagrams** button on the bar sets the look of every part of the note (a part's own options win over it); both panels
offer fit the page (with *tap on a box zooms on it*) or past the edge (only that part slides sideways, the page stays
still), deeper levels a little smaller (on by default), start at the line's indent or at the left margin, border and
line thickness, and colors as box backgrounds (default) or text, by family (sisters of one mother share a color) or by
column. Text in boxes and tables has the note's own font, size and color. **Levels shown** limits a part's depth (or the
whole hierarchy); deeper sub-outlines go on after the part as an outline from the left edge, as headings (one level
under the section's heading), with a symbol, in the box's color, at their own indent, or in a section of their own
shown alone; a sign (↘, settable) in the box goes there and **Back to the box** comes back (view only: the note's
indents never change). One box's branch can go out on its own; selected boxes (also with the lasso) take a color of
their own; the column table goes on in a next column after 5 entries and a new row after 5 columns (settable); a held
box dragged onto another entry or column moves its line. A paragraph at the edge after a list now belongs to the
heading, not to the list's last item. The Convert menu first asks what it takes: the line's **children** (default; the line
stays and the part starts from a box with its text, the column table showing only the children), its **sisters'
children** too (one part each) or **the line itself**, then the depth; besides the drawn forms it offers a **Mermaid
chart**, **headings one level down** (view only) and **a sub-section of its own** (shown alone through a sign after
the line, with a way back).
Links: a word that is a note's name or alias shows as a link to it (also inside converted parts; the text is not
changed; settings: on/off, shortest name, case, only the first mention). **Portals**: a round sign on the sheet's edge
beside each line that links elsewhere, the page number for a heading of this note (a sign at the target brings you
back) or ↗ for another note; a link to a heading of the note goes there in the view. Portals are off by default; on,
links to books (PDF, EPUB) in the lines are hidden, the portal holding them.
Pen on the text: with the pen, a loop round words becomes a box or a circle round them, a line under words an
underline (single, double or wavy; a line through words too: the pen never highlights, the highlighter does), a zig-zag
across a line a divider between two words; these marks are tied to the words and follow them when the text changes or wraps; other strokes
follow the word nearest them and grow or shrink with its text size (each kind, the line width and the following can be turned off in the settings).
The marks show wherever the note's text does: in reading view and, for a note made from a map, on its cards on the board,
in the grid, in the rooms and on the flash cards (which cover the marked words). While the pen, the highlighter or the
word marker is on, all their colors are on show under the bar; **+** adds one and keeps it.
**Font** (on the bar): the font of the note, of its headings, of every note, or, from a line's tools, of the selected
lines (with their own size); only the view changes. Selected text can be made bold, italic, struck through, highlighted.
**Word marker** (a tool on the bar): drawn across words with the pen, a finger or the mouse, it gives them an underline,
box, half box (open below), circle or highlight from the first word to the last, like a text selection; a tap marks one
word. Borders (rounded, square corners, dashed, double, thick), an optional background (highlighter yellow or the line's
color) and the thickness, all sized to each word's own text. With the pen, a bracket over words makes a half box and a
stroke up and down inside a box splits it between syllables, each piece with its own background. A tap on a mark, or the
lasso round several, opens a menu that changes the line's color and the background apart, the shape and the border.
**Zoom on a line**: with the zoom button on the bar, a pen tap on a line shows only it and the lines under it, laid out
as if they were the whole note (starting from the left edge, numbers, colors and indents counted again from it; setting:
or only hide the rest, nothing moving); fingers still move the view, a pen tap outside or **Show the whole note** brings
the whole note back and the zoom stays on for the next line. A finger tap zooms too after the pen was used (a finger
drag still moves the page), and **This line alone** in a selected line's tools does the same without the zoom button.
**Annotations**: choose words in a line's editor (or select a line) and tap **Annotate**: a page of its own opens, with the
words at the top and room below to write, draw, add pictures and **record** from the microphone (saved with the
attachments). A small yellow sign at the end of those words opens it again where it was left; it can be deleted. It is
kept in the same note, in a hidden comment section at its end, so the note's own lines never change.
**General index**: the note's headings under one another with their page numbers; a tap goes there.
**Text presets** (off by default, the open book on the bar, each with a small picture): Book (headings, plain paragraphs,
symbols at the edge, then bullets), Scientific paper, Numbered manual (1.2.3), Colored lines, Textbook, Essay, Light notes
Deep outlines and **Flowing text** (long lines run on as real paragraphs, opened by their title in bold; short lines stay
a list; too long branches are parted) make an outline read like a book instead of drifting right, only on screen; what a line has of its own
stays above the preset. **One paragraph** (Convert these lines): the children of a line, whatever their level, run on as
one paragraph, under the line or opened by it in bold. Missing full stops and capitals are only shown (after a page link
the first word takes the capital; a link that is a word stays as written), so the note's lines and links never change:
hold a word to select text across the sentences, tap a sentence to pick its line, **Back to text** in the part's menu
undoes it. **Headings of what goes on below** (in
the converted parts' options) chooses whether those headings go on under the section's heading or start again from H1.
Windows (index, symbols, menus) stay inside the screen and move by their top bar and resize from their corner; the
index keeps the headings' colors; a **Justify** button on the bar; **This line alone** can also show the line **as a
title** (it becomes the first heading, its children start the outline); an empty annotation opens ready to type (pencil
button). With columns or pages side by side, an **arrow** at each column's end goes to the next column's start and back
(animated; both can be turned off). Word marks: backgrounds are drawn under the words, a box stops at an underline,
nearly closed loops with corners become boxes, the mark is as thick as the stroke, and with the pen in hand a finger tap
on a mark opens its menu. **Line or break before this** in a line's tools puts in your own line (color and thickness,
tap it to change or remove) or a page or column break; empty room on a page shows a small ornament. Pictures stay
small on the page; a tap opens one alone with unlimited zoom (pinch, wheel, + and −; double tap fits, ×, Esc or a tap
beside it closes).
A block opens in Obsidian's own editor (live preview: it keeps its look, a link shows its brackets only with the cursor
inside them, link suggestions; setting to use a plain text box instead); **Edit these lines together** (several lines
chosen), Shift+↓ / Shift+↑ at the editor's edge, or a drag past it select and edit across blocks as one text. With **3
side by side**, a **Pages side by side** button: 2 to 5 pages in a row, the pages' height, a line above every heading.
Text preset **Deep outlines**: a deep section's first levels stay at the edge (no sign, then level symbols), only the
levels after them are indented. **Where it is in the map** (line tools): the whole note drawn on the spot as a mind
map, radial map, tree, fishbone or diagram, the line's box in the middle; a tap on a box goes to its line. Tabs of the
extension (readers, enhanced Markdown notes, home screen…) come back as they were after a restart.
The same forms on the Infinite paper: select a card (with its children) or cards with the lasso and press **Show as**:
mind maps, the tree and the diagram arrange the cards themselves and join mothers to children, the grid puts each
branch in a framed column, the two tables make a card holding the table, tied to the cards both ways (room between
cards, connectors and frames in the Infinite paper settings).

**Home screen** (Lyndilsaid Extension, off until turned on in the settings) — a start page in place of
Obsidian's empty tab (Obsidian's menus and side bars stay): a row of quick buttons (new note, search for a note,
open a PDF, new canvas, new base, the settings gear), two big tiles, **Notes** and **Library**, the favorites, and two
folders: **Last opened** (the files opened last, newest first) and **Presets**. A preset is a named list of notes and
folders that open together: tapping it asks, closes every tab and opens its files in order (a folder entry opens all
its notes); presets sit in folders of presets and sub-folders; a preset's menu opens, edits (entries earlier / later,
to another preset, removed; add a note or folder, add the open tabs), replaces with the open tabs, renames, moves or
deletes it. Commands: **Home screen: create a preset from the open tabs** (tab order), **Home screen: add this note to
a preset…** (with a search), **Home screen: open a preset…**; a tile's menu has **Add to a preset…**. The last opened
list, the presets and the Plugins and system folders are kept in the plugin's settings (`data.json`), so they travel with the
vault and its sync. If it stays black, **Home screen: check why it is not shown** (or **Check now** in its settings,
and by itself when a home tab is not drawn) saves a note, *Home check*, to send with a report. **Notes** shows the vault as big tiles, folder by folder (notes with their first lines,
canvases, pictures, other files), with a path to go back up and a search in the folder and below it. At the top
of the notes, **Plugins and system** groups the plugin's own files folder, the top folders with no note inside that
hold scripts, styles or data, and the folders put there from their menu; the notes show only notes, canvases and their
folders (setting **Only notes and canvases in Notes**), and **By file type** shows every file of the vault by kind (notes, canvases, bases, PDF, EPUB,
pictures, videos, audio, CSS, code and data, other files). New
notes, canvases and folders are made in the folder shown (after asking their name); while the home screen
is the open tab, Obsidian's own New note and New canvas put the file there too (setting). A long press or a
right click gives open in a new tab, rename, move to folder and delete; − / + make the tiles smaller or bigger;
sort by name or newest first. Folder tiles show what is inside them or only their name in big letters (setting);
folders side by side get their own colors (automatic, or chosen in the folder's menu). **Favorites** (menu) show on
the start page. **Select several** (or a mouse lasso / Ctrl/Cmd or Shift+click; in select mode a finger lassos) picks
tiles to cut, copy, move, pin or delete together; drag a tile or the picked ones onto a folder or a name of the path
to move them (a finger holds first); **Paste here** puts what was cut or copied into the folder shown. Settings:
open at startup, show it in new empty tabs, note previews, tile size, folder tiles, automatic colors.

**Reader and library** (Lyndilsaid Extension) — PDFs and EPUBs open in a reader tab. Books live in
the **library** (a vault folder, `Library` by default; sub-folders are shelves, shelves hold shelves):
import from the device, new shelf, search, covers, and a hold / right-click menu to open in a new
tab, move, rename or delete. **Open in Reader** (file menu or command) opens any PDF there; PDFs keep
opening as before unless **Open PDFs in the reader** is on; the full screen button at the end of the
bar is a reading mode (only the reader's bar stays; the button again or Esc leaves it); the moon button shows a PDF with dark
pages (light text on black, pictures as they are). Select words to highlight them in your
colors, copy a link or send them to the drawer, or turn on the **highlighter** (a color stays
picked, **+** adds a color; dragging over words with the pen or the mouse colors them as you go and
highlights them at once (on a PDF it follows the page's lines and words under the pen, so a stroke can start just before a word, and a stroke into the margin stops at the nearest word; the **Highlights** panel lists all colors together in the order made, or in the book's order), **Undo** takes the
last highlight back (its copy in the drawer goes too, as with a lasso delete; a PDF selection takes whole words), one finger scrolls with a glide
(or draws too: setting), two fingers scroll; with the drawer open each
highlight goes into the drawer touched last, below its insertion point). Highlights picked with the
lasso can be deleted together; **Remove unused highlights** deletes (after asking) those no note,
canvas or drawer links to. A **page bar** under a PDF (or an EPUB in pages mode) moves quickly
through the pages (setting). Big PDFs keep fewer pages drawn at once so the tablet stays fast. A PDF **area** keeps a
rectangle as a reference (`#page=N&rect=…`, like PDF++); in an EPUB the **picture** button keeps a
picture of the book (a copy goes into a folder next to the book, and it drops as an embed with its
📖 link). Drag a highlight (or several, picked with the lasso or the
highlights list) onto the board, the grid, the columns, a note or the drawer: the words arrive with a
small 📖 link (PDF++ format for PDFs, `#cfi=…` for EPUBs), without highlight marks. The link opens
the book at those words (PDF++'s links too, setting), in the book's tab when it is open or in a new
tab (setting); a picture of a book in a note or card gets a small 📖 beside it that does the same; from the book, a highlight opens the notes and cards that use it (a card is
shown in the grid when it is open). EPUBs reflow with your own size (up to 400%), font, line height, line width, side margins,
colors and justification, scrolled or in **pages** (swipe or tap a side to turn them), and
highlights stay on their words. Highlights are kept in
`<book>.highlights.json` beside the book and follow it when it is renamed or moved.
**Arrows between highlights**: the arrows button of the reader's bar shows them (they are never
drawn, and cost nothing, while it is off) and turns on the arrows' pen: draw with the pen (or the
mouse) from a highlight to another to make the first the **mother** of the second; a finger keeps
scrolling, and near the top or bottom the book scrolls so an arrow can reach another page. A
highlight has one mother (a new arrow replaces the old one; one that would make a circle is
refused). The bar's eraser removes every arrow the pen touches, **Undo** brings arrows back, and a
tap on an arrow (or **Remove the arrow from its mother** in a highlight's menu) removes one. An
arrow whose other end is on a page not drawn shows a small sign with that page: tap it to go there.
Dragged out of the book (or sent to the drawer), a mother brings her children under her: on the
board, a map, the grid or the columns they become her branches. In the drawer, a child's entry
moves under its mother's, and a quote with quotes under it shows closed (only the first level;
the arrow on its left opens it). Remove unused highlights keeps highlights joined by an arrow. While an arrow is drawn, the highlight it starts from and the one it would land on light
up. A drawer entry (or a highlight) held over a highlight of the book lights it up, and let go
there makes the entry its mother: an arrow to a quote many pages back without scrolling. The
highlighter's **automatic color** (magic wand before the colors, also in the bar over a selection)
gives each new highlight a dark, see-through tone, always unlike the highlights just before and
after it. An arrow let go in the empty page leaves a **small square**: arrows go on from
it (to more squares, on other pages too, or to highlights), and so does a stroke started on an
arrow's line; every highlight reached that way is a child of the first mother. A tap on a square
shows the mother's words for a few seconds (a finger tap or a hold too); the eraser removes squares too (Undo brings them back).
**Text that fits the screen** (a PDF's reflow, the arrow that turns back) puts the text of a PDF in lines again, with your own
size (10 to 100), font, line height and width. Titles, paragraphs and bullets are told apart, and pictures, tables and drawings stay
between the same paragraphs. It is only another view of the same places: highlights, underlines, areas, arrows and links
(PDF++'s too) show and are made in both, nothing in the PDF is changed, and the button brings the printed pages back as
they were. Italics and raised or lowered letters (10⁵, H₂O) are kept, titles and paragraphs follow the PDF's own tags when it
has them, and two columns written across the page are read one after the other. Without tags, titles and sub-titles come from
the PDF's contents, their numbers (2.1, 2.1.3), their size or bold letters, as large on every page; a caption stays by its figure. The button goes there and back at once: the word tapped or selected last (else the first in
sight) stays where it is on screen and flashes. Each page counts itself, and says so at its top when words, letters, pictures
or marks may be missing, with a button to the printed page. It needs a PDF with real text (a scanned page shows as its picture); words colored inside a line may lose their
color.

The **arrow box** (the arrow in a square) keeps arrows at hand for mothers and children on pages far apart: tap an arrow
(pen or finger), or a highlight, and choose **Keep in the arrow box**. A highlight or underline held a moment (pen or finger, linked or not, with
any tool on) opens its menu with that choice first, and its mother's arrow can be kept too. The box is a small panel over the book that stays put
while the pages move; each arrow there has its own color (its arrows in the book take it too) and number, with a few words
beside it if wanted. A tap shows its whole text (gone at a tap outside or after a while), with buttons to go to the mother and
to take the arrow out of the box, which changes nothing in the book. Dragged onto any page it makes a small square of that
mother, to draw new arrows from; on a highlight, that one becomes the child. The list goes down or sideways in one to three
columns or rows, and the panel is moved by its top and sized by its corner. It is saved with the book's highlights.

**Windows on the page** (a small window inside a larger one, PDFs) keep a part of a page in sight while you read on: draw round
it with the pen or the mouse, or tap it. What is saved stays in the **list of windows**, and the views **take turns in one
panel**: each has its own part of the page, zoom and size, the panel stays where it was last put. The **plus** on the panel
keeps what it shows now as a new view, and the first one stays as it was. The **layers** button of the list (or the settings)
allows several panels at once, also on one page. A panel is moved by its top; a button on it
chooses whether dragging an edge shows more or less of the page or makes all of it larger or smaller (two fingers do that
too). Words can be highlighted and underlined inside, and with the arrows on an arrow goes from an underline in a window to
one on the page or in another window, and back. Closed windows stay in the **list of windows** by page number, to open again
or delete. They are saved with the book's highlights; the PDF is never changed.

**Notes between the lines** (PDFs): the **note** button of the reader's bar, then a tap on the words, puts a note of your own
after them, and the flowing text makes room for it. Write by hand with the drawing bar's pens or with the keyboard (Markdown),
or both; the sheet grows with the writing. Its menu stands it in the text, beside it or closed in a small sign, under the
paragraph or right after the words. On the printed page it is a small sign at the same words, which opens it there. The bar
over a selection has the button too. Notes are kept in `<book>.notes.json` beside the book and follow it when it is renamed or
moved; the PDF is never changed. Not in the small windows on the page, and not in EPUBs yet.

**Words inside pictures, tables and scanned pages** (PDFs): the **read words** button of the reader's bar finds the printed
words in a table or a figure you draw round, on the page, or on every page of a scanned book that has none. They are then words
like the others: underlined, highlighted, quoted, joined with arrows, shown in the text that fits the screen and used in study
books. One read wrong is corrected from its selection or its highlight, and marks and links on it stay. The reading is done on the
device: what it needs (7 MB) is fetched at the first use only, then it works offline. The words are kept in
`<book>.words.json` beside the book; the PDF is not changed. It reads print in Latin letters, not handwriting.

**Study books** (Lyndilsaid Extension, in the reader) — the **notebook** button makes one source for a topic out of pieces of several PDFs and your own
words. **Study book from this PDF…** copies the pages you choose (titles, lists, figures, sentences cut by a page's end put together); select words in
a PDF and the same button adds them. In the study book a tap on a paragraph moves, cuts, deletes, edits or colors it or opens it in its PDF; **Add
from a PDF** shows any PDF beside it, whose paragraphs are picked with a tap. A highlight is one, kept with the PDF and seen in both. The PDFs are never
changed, and the book is a Markdown note (`.study.md`). The library's **Study books** button lists them all, from every shelf. **This PDF to
Markdown…**, and **Markdown** in a study book, write a clean note with figures as pictures and links to the pages it comes from.

**Windows from another PDF**: the pin on a window keeps it in every PDF you open, named by its book and page, and the button at
the top of the list of windows brings one saved in another PDF. What is highlighted or underlined in it is saved in its own
book. An arrow can join an underline in it to one on the page, either way: both books keep it, and at each end a sign names
the other book and page and goes there. A drawer entry of another book (PDF or EPUB) let go on a highlight makes the same
arrow. Taken out of the book, a mother brings its children of the other book too, each linked to its own page. Arrows and
windows follow a book that is renamed or moved.

**Windows outside the reader**: the **window** button on the side bar of the canvas and the infinite paper (right under the drawer's), and in the
bar of the A4 sheets, the maps, the tables and the other views (in the left ribbon elsewhere, or the command *Panels: saved views*) lists the saved windows of all
your PDFs and opens them over what you are doing, to write or draw with the book in sight. A part scrolled to or a zoom
changed there is kept for the reader too. Highlights show in them; new ones are made in the reader.

**Panels on any view**: the same panels show any file in any of its views. The **bookmark** at the top of the list (or the
command *Save this view*) saves what the tab shows: a canvas on its page, in the columns, the grid, the map or the paper, a
note, an enhanced note, a book, each with its place and zoom. It opens in a panel as a real view, to move in and write; the
tab keeps its own place. The views take turns in one panel or several are open at once, beside the windows on PDF pages. The
list keeps all of them in **folders and sub-folders**: drag a row by its grip into a folder or between two rows, or use its
**…** menu, which also gives a view a name of its own. The arrow on a panel opens its view in a tab, and the **minus**
folds the panel to the side as a small tab that brings it back. In a panel a view's bar starts folded and opens as one line to
slide along.

**Arrows between panels and maps**: the **arrow** button beside the window button of every view draws with the pen (or the
mouse) from a card to an underlined sentence of a PDF panel: the sentence becomes a child of the card, with its link and the
sentences its own arrows lead to. From a card to a card of another map, in a panel or beside it, you choose: link the two
both ways, or copy the second with its whole branch, look and handwriting. Two taps of a finger do the same, and the
reader's own arrows can end on a card too.

**Cards dragged between panels and maps**: a card dragged out of its map into another one (in a panel, or beside it) goes
there with its whole branch, look and handwriting, and stands exactly where it was let go: a child, beside a card, in a group,
a sub-group or a cell. Every view marks the place on the card under the finger and says it in words: a bar at an edge (before, after,
above, below), and in the middle two round signs, left half **child**, right half **group** with it; the same signs as for a card of the view
itself (grids, zoom grid, sheets, table, columns with their small grids, map at the sizes of a grid). A locked grid says so, with a button to unlock
it, and bars fade while a card is held. It is cut and pasted without asking; the **scissors** on a panel's bar change that to copy, only link
the two, or ask every time. One undo in either map puts the cards back in both. Cards picked with the lasso go together, and a
card held until its menu opens comes along too when the finger goes on. It works both ways between the board, the infinite paper, the infinite map and its table,
the grids, the grid pages, the columns and the rooms (the 3D map only receives); a line of an Enhanced Markdown page becomes a
card, and a card let go on such a page is written there as lines.

The **underliner** (after the highlighter) draws a thick, bright line under the words (four line samples beside it, or a setting, set the thickness of new underlines), its colors
taking turns so two in a row never match; an underline joined by an arrow turns fully grey, still
visible. While it moves the words show highlighted; a stroke a little under the words or past the line's end
still reaches the line's last word, and underlining over an underline grows it instead of adding a second one. In the drawer, **short entries** (lines button) shows only each entry's first words, with
a button that opens the whole text in a large panel; quotes joined by arrows are indented one step
under their mother, never deeper. Those children always show by their first words with that button, even with short entries off.

**Background colors** (Lyndilsaid Extension) — a card's color colors its border everywhere (board,
grid, columns), and the **Background** button (paint bucket) of the selection toolbar gives it a
separate background, shown in every view (a card with a shape gets it inside its shape); text turns
light on a dark background. **Background opacity** (setting) softens every background, and your own
colors (Presentations → your group colors) are offered in every Background menu. **Give colored
cards their color as background** (command) does it for cards colored before.

**Column view panes** (Lyndilsaid Extension) — the panes button with the column tools (bottom
left) shows the column view in several panes of the same tab (two side by side, two stacked, one
plus two, three, four), each at its own place in the map and its own zoom. The pane touched last
has an accent border, and the walking pad, keys and tools act on it; blocks from a note or the
drawer land in the pane they are dropped on. While drawing or highlighting, a hand resting on
another pane does nothing there. Drag the line between panes to resize them. Each note remembers
its panes and their cards on this device.

**Column view: children in full color, and as a grid** (Lyndilsaid Extension) — left to right or top to bottom, the
children of the card you are on are not faded; on a child her sisters fade and the mother stays clear (the **sun**
button at the bottom left, on by default). The **grid** button beside it (off by default) puts a sign in the top right
corner: it shows the children as a grid under their mother's name, placed and grouped as in the grid, or three a column
when never arranged there, and back. The grid's outline is the thickest line, then the lines between cells, groups and
sub-groups. It is the grid view's own grid, so it is changed right here: drag cards and groups (onto a card or its group
sign: together), several cards in one cell, edit, lasso, write with the pen. The zoom never changes by itself, only what is
in view. A tap on the grid's title goes to the mother card with the grid still open, a tap on the grid comes back to it.

**Column view: ways to show the levels** (Lyndilsaid Extension) — a button in the bar at the bottom left opens a list
that stays open while you try each one, left to right or top to bottom:
- **In a line**: every level in a line, a grid only with the sign (the default).
- **Last children as a grid**: the children of the card you are on are always a grid; on a cell with children they
  become the grid, and the one before goes back in a line. A tap on that
  grid's title goes back to the mother's level, that is the grid again, until a card is tapped.
- **Grid, and what comes after it**: beside the grid, once more, its cards that have children: tap one to go on.
- **Cards with their grid attached**: every level in a line, and beside each card (under it from top to bottom) its
  children's grid drawn small. A tap on the small grid shows the children as that grid, another puts them back in a line;
  on another card's small grid it goes there. Their size is a slider at the end of the list.
- **Grid with the children's names** (extra): each card has its children's names beside it; tap one to go straight there.
- **Column view: cards are the grid's cells** (on): each card fills its cell with its color, its text and handwriting as
  they are; off, it has its own box inside the cell.

A level once in a line stays in a line when you tap a sister of the mother, and the zoom stays the one you set.

**Column view: flash cards in place** (Lyndilsaid Extension) — the button with stacked cards at the bottom left goes
through the branches right in the columns, or grids, mother first. What is highlighted, underlined or framed on the cards
in sight is covered; **Show the answer** or a tap on the card uncovers it (a tap on one covered word shows only that),
then the four answers are kept as in the flash cards. The pin chooses where to start: the card you are on, a branch or
the whole map. At the end: again in order, shuffled, or only the ones missed.

**Column view: move cards by dragging** (Lyndilsaid Extension) — with the four-arrows button on, drag a card. Held for a
moment over another card, the levels open there, so you can go anywhere in the map without letting go. The card under
the finger shows the places: a bar at an edge (next to it), left half child, right half a group with it; the mother the card would get is lit. It moves with its whole
branch, in one undo step; let go beside the cards and nothing changes. With the lasso, drag one picked card to move all.

**Column view tools** (Lyndilsaid Extension) — a card resized in the column view keeps its new size
(it no longer grows back to fit its text). **Column view: longest card** cuts cards longer than
the limit (taller ones in columns, wider ones top to bottom; the card you are on shows whole), and
cards at their real size that grow with their text get their right size even if the board saved a
tiny one, and **Column view: space after the cut** sets the room between a cut card
and its children's column. The **lasso** in the bottom-left corner picks cards (tap them or draw a
loop); a long press, right click or **⋯** opens the same menu as in the grid: cut, copy, paste next
to a card (as its sibling) or inside it (as its child), background, border, border thickness and
color, text size, font (handwriting, serif, sans-serif or monospace), text alignment (justified
too), delete. A cut card takes its whole branch along. After a drop on a map
with Auto layout, a card that grows with its text makes room again, so cards never overlap. Colored cards' borders are drawn in the full color, the same tone as their arrows (Obsidian fades them a little; setting **Borders in the full color**).

**New cards in a map** (Lyndilsaid Extension) — a card added from another one (child, sibling or
floating; with keys, the card menu, Column or Grid mode, or at the end of an arrow dragged into
empty space) takes its color, text size and font; new "grow sideways" cards stop at the maximum
width and wrap; a map arranged with Auto layout arranges itself again when a card is added and
once more when you finish writing it. With one card selected (also while writing in it) a filled
"+" beside it adds a child and an outlined "+" a sibling, and the toolbar shows arrows to its
parent, previous and next sibling and first child. New cards copy color, text size, font, style
attributes, border and alignment. **Fit text
(hard)** fits every card (or the selected ones) to its text; **Fit text (soft)** leaves alone
cards with pen strokes and cards resized by hand. Each of these can be turned off.

**Settings tabs** (Lyndilsaid Extension) — a bar of icons at the top of the settings (as in PDF++)
shows one part at a time: Start (tutorials and general settings), Extension, Grid & columns, Mind
map, Cards & drawing, More, All; the Grid & columns tab also lists the parts of its options. A
search looks through every tab. Option names never squeeze into a narrow column: controls wrap
below them.

**Right-click menu style** — text size, spacing, width, corners, icons, shadow and colors (light and
dark mode) of the menus of canvases, with a live preview; right-click and ⋮ menus everywhere when
Customize the bars applies them to the whole vault.

**Folding and customizing every bar** (Lyndilsaid Extension) — the last button of a bar folds it to the side of the
screen, and opens it again: the board's two bars and those of the infinite map, the table, one card at a time, the grids,
the columns, the 3D view, enhanced Markdown, grid pages, flash cards and the reader; each remembers it on this device.
In those views **Customize this bar** beside it turns buttons off and puts them in another order, for each view apart
(the board's bars: **Customize the bars**; the infinite paper: its own gear). Tools of one kind share a button there: a tap
opens a panel with each tool and its name, and their menus open from it (**Tools of one kind under one button**, on by
default). **Hold any tool** of a bar, a panel or a menu to read what it does: it does not run (**Hold a tool to read what
it does**, on by default). Part of the Customize the bars module.

**Emoji** — a bottom-bar button with every emoji (search in English and the plugin's language,
categories, recently used, skin tones; bundled, works offline): into the card you're editing at
the cursor, at the end of the selected card, or into a new card.

**Cards and edges** — flowchart and basic shapes on cards, border styles, start/center/end/justified and
top/middle/bottom text alignment, a font per card (handwriting, serif, sans-serif, monospace) (new cards can be centered automatically), a text size per card (12 to 70 px, or any size)
(also while editing and in the column view), cards that grow sideways or downwards as you type
or fit their text up to a maximum width (a fitted card keeps its width until its text changes; you choose the mode new cards start in; a shaped card
grows enough to keep its text inside the outline), new cards that snap to the grid, default and
minimum card sizes, backgrounds by hierarchy (each card's children share a background, each family
its own, neighbors never alike; a setting or a command), the look new cards and connectors start with (color, background, border, text size,
font, letter weight, alignment; connector color and thickness; colors picked from swatches you see, your own colors or any color; or **Make new cards like this one (look and size)** in a card's menu, which takes that card's look for every new card, from an empty spot, the bottom bar or the drawer, while cards made beside, inside or connected to another card still copy that card; **New cards: back to the board's look** undoes it; **Give these cards the look of new cards** gives that look to one, several or all selected cards), labels and line widths that keep their size at every zoom, a group made
straight from the bottom bar (click or drag) without selecting cards first, layers like in image editors (a Layers panel to create,
rename, reorder, hide, lock and delete them; new items go to the active layer; move the
selection to a layer or one layer up or down; present a canvas layer by layer), custom colors from CSS, card templates in the bottom bar, empty groups, card
content at any zoom level (always, below your own zoom, or per card), text that doesn't jump between reading and editing; edge line styles,
thickness and arrowheads, routing (curved, straight, right-angle, A\* around cards), floating edge ends, flip /
highlight / select connected edges, draggable bend points and labels.

**Drawing** — pen, fountain pen (the line swells with pressure and direction, like a nib), ballpoint
(an even, thin line), pencil (with the grain of the paper: pressing darkens it, tilting shades with its side; pencil strokes drawn before keep their look), marker and highlighter with pressure and tilt (perfect-freehand),
palm rejection (a resting palm never draws or moves the board under the pen, also between two words and with
Scribble on; a pinch right after writing still zooms), palm navigation and a drag button, the pen's eraser end, whole-stroke and partial eraser, lasso to
move / scale / delete / lock strokes, recent colors, smoothing (at 0 a stroke goes through every position the pen sent, written fast too, without the steps of the screen's pixels, so tiny writing keeps its size and shape and stays clean when zoomed into), a size slider with an exact
number box, and shape recognition (hold at the end of a stroke). The bottom bar stays in reach while you draw, and each undo takes back one stroke or one move. Every stroke is its own
drawing; resize a drawing's card and its strokes scale with it. Marks drawn on a card stick to it: they move, copy and delete with the card (in the infinite map and the columns also when most of the stroke runs past the card's edge). A card written on keeps its lines of text as they are, so words stay under their marks when borders or styles change; if they had already moved, **Text under the handwriting** in the card's menu makes its lines longer or shorter until they fit.
The drawing bar starts with **your pens** side by side (up to 16): one tap picks one up, a second tap on the pen in
use (or holding any pen) opens **its own panel** with all that belongs to it, in parts: pen type (pen, fountain pen,
ballpoint, pencil, marker, highlighter), color, size, stroke (pressure, smoothing, opacity), line (solid, dashed, dotted) and, on the Infinite paper, the width
when you zoom. What you change stays with that pen; **+** adds a copy of the pen in use. After the pens come the eraser
(tap it again for whole/partial and its size), the lasso and **Lines and arrows**; panels close when you tap
elsewhere. **More options** has the rest in three parts (strokes on the page, hand and fingers, this bar) and **Customize
the bar**, which picks the buttons it shows (also every pen type, the colors and the size slider) and their order.
The **ruler** button lays a ruler, a set square (30, 60 and 90 degrees) or a circle on the paper: a pen pressed by its edge
draws along it, with the line's length shown. One finger moves it, two turn it (stopping at every 15 degrees) and make it
longer; its own buttons do the same with the pen or the mouse. Its marks are centimeters at 100% and follow the zoom.
**Measure and resize**, with strokes picked by the lasso, tells their width, height and the length of their lines, and gives
them an exact size.
Drawings picked with cards (the board's lasso, the selection box): **Strokes: color and thickness** in the selection's toolbar
recolors their strokes or makes them thinner or thicker (×0.5 … ×2), in one undo step.
Strokes picked with the lasso can be put into a card (**Put into a card**: a new card made
around them, or the card under them) and taken out again; a card made for a drawing stretches
it when resized, and shows it in the column view and the table of contents.
With the Pages module, **Move to another page** sends lassoed strokes to a new page (linked from where they were) or
to a page there is; a link sign to them stays in their place.
Highlight words inside a card without editing it, or color their letters (swipe or tap with a pen
or the mouse; the highlight or color goes into the card's text, so it shows in every view and in
Markdown; **Neutral** writes Obsidian's own `==highlight==` in your theme's color). Both tools also
work in Markdown notes: the highlighter button in a note's header (the note shows its editing view
while the tool is on; Undo takes a mark back). Free lines and arrows whose ends stick to cards and that
keep the corners you draw; bend points keep the route's shape when cards move (square routes stay
square), drawn above the cards (or under them). Standalone shapes with
fill, outline, opacity and rotation. Sticky notes in any color (the last 10 custom colors are
kept) whose text shrinks to fit. Floating text without a card around it. Infinite
lines at any angle (turn them live with a slider from the selection toolbar) with their own
color and thickness. Non-destructive image crop.
Lock items in place. Smart groups (Ctrl/Cmd+G, like in other whiteboard apps): cards that
select and move as one with no frame around them; double-click (or double-tap with a finger or
pen) a card to work on it alone, copies form their own group.

**Mind maps** — Tab / Enter to add children and siblings (a sibling goes right after its card; a
new card sizes itself to its text the way the card it comes from does, Fit text included),
a child straight in a flowchart shape (process, terminal, decision or input/output) with a
modifier and an arrow key, or from the card menu (_Add child card as a shape_),
drag a card (or several picked cards, linked in their top-to-bottom order) onto another card's "Add as child" / "Add as sibling" targets to move it with its
branch (the view follows dropped note blocks to the middle of the screen), Alt+arrows to move
between cards, walk through a map with the arrow keys at your zoom (or with on-screen arrows on
touch screens) without making slides — Right into the children, Left to the parent, Up and Down
along the siblings, wherever the cards sit (groups with arrows are stops too). No keyboard needed:
tap the empty board around the card, or the small arrows beside it, to move that way. The column
view shows the same walk as columns, one page at a time: the parents on the left, the card and its
siblings in the middle, its children on the right; groups are cards whose children are what they
hold. Add children and siblings there (+ buttons, Tab, Enter), edit cards, highlight or color words
and write on cards shown at their exact board layout, resizing a card right there to make room
for handwriting. The same view also runs top to bottom (the root on top, each level a row below
it), and cards wider than the way down are cut where the next level starts. The table of contents
shows a card's children together as cells of a grid (arrows go into a cell's own grid, a back
button goes up): a simple grid of N cells per row, or a free arrangement where a cell dropped on
another one forms a colored cell group, and a cell dropped beside or below a cell of its own stacks
there without a group (short cells sit beside a tall one with no gap); a group dragged into another
one goes in whole, as a sub-group; drop guides show between cells, between a cell and a group's
border and beside sub-groups at any depth (between its own sub-group's outline and its first or last cell, a cell moves to that end of it), and a tap or a short slip never moves a cell (with sub-groups inside them, your own colors,
thickness, line and corners per group, and a lock against moving them by accident), saved with the canvas. The pen, highlighter and text
color work on the cells too, into the same ink and marks as on the board. Handwriting stays smooth on boards with thousands of strokes; the drawing
bar turns pen writing into text cards (the device's own handwriting recognition), cards can show
their text in a handwriting font or any font of the device (**All fonts…**: a searchable list of
the device's fonts, or a typed font name) at any weight from **Thin** (100) to **Black** (900).
**Import fonts…** (in that list, in the text settings and as a command) takes font files you downloaded
(.ttf, .otf, .woff, .woff2, or the .zip a font site gives you; on the iPad it opens the Files app) into a
fonts folder of the vault; every font file in that folder is loaded into Obsidian by itself, on every
device, so cards and anything in Obsidian that names a font can use it. And a drawing can be embedded in a note as a picture that follows
it when it changes. A canvas can also switch to fixed-size pages (A3, A4, A5, Letter, Legal or a
size of its own, portrait or landscape) that grow as you write and export to PDF, one page per sheet. Also
collapsible branches with child counts, and automatic layout that keeps the order the cards show
on the board (mind map in any direction,
collision-free radial that respects every card's size, balanced, layered flowchart, grid) as one
animated undo step (cards that size themselves to their text are measured first, fonts and CSS
classes included, so they don't overlap afterwards); groups move as rigid blocks (also when a dropped card re-arranges the map), a
group around the whole map grows to hold it, and every arrow gets the sides of its shortest path
that passes under no card and crosses no other arrow (or bends around the cards when none does).

![Moving a branch to a page, following the links, using the pages index and exporting to Markdown](https://raw.githubusercontent.com/kfirgumay2005-hash/Overpowered-Canvas/main/docs/media/pages.gif)

**Pages** — split a huge map into pages of the same canvas: _Move branch to a new page_ takes
everything below a card to a page of its own; the card stays in the map and it and the page's
first card link to each other. One page shows at a time in each tab (two tabs can show two pages),
a bar at the top shows where you are, and a pages index in the left sidebar lists them as a tree
(a page's icon folds the pages under it). Walking through the map crosses pages, Canvas → Markdown
writes pages as nested headings (nested bullets past the sixth level) or a note with pages, with
the links between a card and its page at the end of their lines, and a page can be brought back into the map (from its first card,
the card it comes from, the pages index or the command palette), or all of them at once (**Bring all pages back into the map**). Or move a branch to
another spot of the same page, linked the same way. Without the plugin the pages simply sit side
by side on the board.
**Add a card with the index of pages and subpages** puts a card that lists every page as a link
(subpages indented) and keeps it up to date when pages are made, renamed or brought back.

**Text pages** — a second view of the same canvas, for studying in text: each page reads as an
outline (a map's root is a heading, the rest nested bullets, every other map on the page gets its
own heading), one page at a time instead of one endless note. The bar, the pages index and the
links between pages work inside the view. Edit a card's text from there, or export a PDF with one
PDF page per page and working links. **A4 sheets** (the page-icon button, a command or a setting)
pours each page into sheets of A4 paper shown one at a time: pages and sub-pages are chapters and
sub-chapters, headings stay with their text, arrows, arrow keys or a sideways swipe turn the sheets.
A note with pages made from the canvas shows the same A4 sheets in reading view (the page icon in its
pages bar); its editor stays one long page. − / + beside the sheet counter (or a two-finger pinch, or Ctrl/Cmd +
scroll) zoom, and the middle button fits the sheet to the width. It doesn't replace Canvas → Markdown, which still writes a
standard note.

**Auto-link** — finds the titles and aliases of your notes and canvases mentioned in canvas cards
(and in notes, if you want) and turns them into real `[[links]]`, so the graph and the backlinks
show the connection, not just a link drawn on top of the text. The text you read stays the same
(`[[Title|what you wrote]]`). You see the list before anything is written, the last run can be
undone, and a setting links each card when you finish editing it.

**Vault integration** — canvases get properties, tags, aliases and outgoing links in Obsidian's
metadata cache; edges from frontmatter links; links and embeds to a single card
(`[[file.canvas#card-id]]`); search inside a canvas (Ctrl/Cmd+F); read-only options; an info
button that edits a canvas' properties (tags, aliases, `cssclasses`, which style the canvas view);
PNG or SVG export of the whole canvas or the selection, with a transparent background, privacy
mode or a watermark. Canvases and notes open again where you left them (a canvas on the same page,
place and zoom, a note at the same place), after following a link and coming back, after closing
the file and after restarting Obsidian; a link to a card or a heading still goes there. A canvas left in one of its views
(infinite paper, mind map, table, one card at a time, a grid, columns, 3D, flash cards, grid pages) opens in that view
again, on the same card and at the same place (**In the view you left**, on by default).

**Interaction and navigation** — a lasso that selects anything on the canvas (cards, groups,
edges, ink strokes) and stays on: press inside the selection to move it, press a card that is not
selected to pick it and move it at once (a loop drawn from empty space still selects), and once a pen has
been used, fingers move and zoom the board; on touch screens a selection moves right away,
without a long press; cut in one undo step and paste under the pointer, with Cut / Copy / Paste
buttons on tablets (what you copied stays ready after you paste it, until you copy something else, also after the app restarts); coloring several cards colors the edges between them, and a border thickness
given to everything selected goes to the selected edges too; **Resize together** makes several
selected cards and the room between them bigger or smaller (50%–200% or any size); presentations along edges or through frames
(click a slide's name to hide or show its frame), presentations by layers (each step reveals a layer, building up or
replacing the one before; base layers stay visible; per step the view stays, fits the layer or fits the whole canvas;
layers fade in and out; the order is set in a sequence editor or from the Layers panel and saved in the canvas; the layers
come back exactly as they were when it ends), slides and frames that reveal layers when a presentation reaches them, a
presenter's bar (‹ counter › ✕) for touch screens that folds down to the counter, portals into
other canvases, collapsible groups, focus mode, move a selection to a new canvas, custom style attributes from CSS snippets, a public events API, a minimap,
one navigation speed for everything (a ×1 chip on every bar, a slider in the settings: the wheel,
the trackpad, a pinch, two fingers and one finger on the empty board zoom and pan faster on the
board, in the grid and its panes, the infinite map, the column view and the reader; a separate
zoom speed can make pinches and zoom buttons faster than panning),
a frames panel to search, reorder and present the groups of a canvas, a line grid behind the
content (a line every N dots), an adjustable size for the selection toolbar, the controls bar and the bottom card bar (separately for computers
and phones; on phones and tablets they start a little smaller; on phones the card bar joins the controls bar), every canvas action (create cards,
select, delete, duplicate, group, nudge, zoom) as a command you can give a hotkey, and
thirty-six hands-on tutorials (at the top of the settings and in the canvas
controls). Each tutorial opens a temporary practice board with a coach panel: small tasks that
tick themselves off as you do them, a "Show me" button that does each task live on the board, and
highlights on the controls involved. The board (and any practice notes it uses) is deleted when the tutorial closes. At the top of the settings you choose the vault folder for the plugin's own files (note data and
tutorial practice boards); Apply moves the files already there. **Debug mode** (off by default) shows
an on-screen message for every press on a page-navigation control and every page change, for
checking problems on tablets and phones (its messages always go to the debug log too). **Diagnostics** (on by default, so every report is there without turning anything on) keeps a debug log of
the plugin's errors and input that you can copy or save to a note on any device (when copying is refused, it is saved to a note; it is also written to the note *Debug log.md* by itself and kept
across restarts), a **Pen check** (command *Pen check: measure my strokes*: write in a box and see your last stroke enlarged, with a dot at every position the tablet sent, how many a second, how far apart, and how far the line passes from them, ready to copy; each pen stroke drawn on a board leaves the same figures in the log), an optional on-screen touch panel (every pen and finger press, and whether a
gesture was taken for a pinch, a pan or a palm), a **Bars check** note (written by itself each time a canvas comes to the front: what could hide its bars; also the command *Check why the canvas bars do not show*), a **Debug log (freeze)** note written by itself when the app stops answering for more than a second and a half, slowness records in the debug log (each stall of the app with the view in front and the plugin's work that was running then, such as arranging a map, choosing connector sides or reading the paper's cards, with how long each took and on how many cards; any such work of 50 ms or more is logged too; the page's element count every 30 s, the paper's frame times per pinch, what the reader's highlighter picked and why, how long the drawer took to draw), and has a report of the canvas internals, the list of active patches and a
pan/zoom benchmark. The settings page has its own search box and collapsible sections, a plain-language
explanation under every setting, and every module and option also shows up in Obsidian's
settings search. The search box stays at the top with the tabs and suggests matching options; a
tap jumps to the option. Drag & drop has a tab of its own, sections are clearly separated, and the
tabs are taller on tablets. A double-click on the empty canvas creates a card at a speed you choose
(fast, regular, slow or your own); dragging never creates one.

**Data features** — board templates (your own, plus Kanban, SWOT, Retrospective, Weekly plan,
Mind map and Flowchart), kanban columns bound to a frontmatter property with two-way sync
(rules: [docs/KANBAN.md](docs/KANBAN.md)), and query groups that fill themselves with notes
matching tags, folders, properties or links. Drag a block from a note onto a canvas (hold a line
with the mouse or grab its handle; on a touch screen, tap the line and drag its handle): a bullet with its children, a heading with its section or a paragraph
becomes a card under the pointer, or a linked child or sibling of the card you drop it on;
inbox mode sends clicked blocks into a named group (or the drawer, when it is open). A block can
also go into another note open beside it (a line shows where; beside a bullet as a bullet), and
can leave its own note when dropped (setting). Blocks also drop into an open grid (where the
guides show, or into a card's frame) or onto a card of the column view (as its child or its
sibling, by the pill you drop on). A bullet
with bullets under it becomes one card, or a card for each bullet linked as in the outline
(setting **A dropped outline becomes**). The handle shows while a canvas is open
beside the note (a long press keeps selecting text, and notes on phones are left alone unless you
turn this on), and can be an emoji or an image of your own, cropped to a circle or a square.

**Canvas ⇄ Markdown** — copy a mind map (or any connected cards) as a Markdown outline; paste an
outline onto the board, insert a note, or convert a note card to get a laid-out mind map; and
switch a whole canvas to a normal Markdown note and back with one command. The note is a readable
outline (one section per map, groups as headings, links and block references untouched; automatic
header rules by number of children or by depth, where a named group around header cards becomes a
heading too, and a card's own choice can be handed back to the rules with **As the automatic rules
say**) and nothing else: positions, styles, edges and drawings are kept in a separate data file (or, if you
prefer, in a hidden section of the note). Edit the note by hand or with an
assistant, switch back, and cards keep their place and look while new lines become new cards
([docs/canvas-markdown-summary.md](docs/canvas-markdown-summary.md)).

**Languages and right-to-left** — the UI is available in English, Chinese (Mandarin), Japanese,
Hindi and Russian. A canvas can be right-to-left (globally or per canvas): mind maps grow to the left,
templates and frames run right to left, menus and panels mirror — or, in "text only" mode, only
the text turns right-to-left and the canvas UI stays as it is. Card text takes its direction per
paragraph (also while typing), so right-to-left and left-to-right text mix naturally; it can also be fixed per
card.

**Writing in notes** — in notes and canvas text cards, Tab writes a paragraph (first-line) indent
at the cursor instead of indenting the whole line (Shift+Tab removes it), made of em spaces so it looks the same in Live Preview, Source mode and
Reading mode and never becomes a code block; lists, tables and code keep their Tab (off until you
turn it on). Give one note its own font size with a `font-size` property or the Set / Increase /
Decrease / Reset commands; the size is identical in editing and reading, on desktop and mobile.

**Review flowchart** — learn flowcharts by heart. Put a chart in a group named `toreview` (or tag a
canvas `#toreview`; both names are settings), open the Review flowchart window from the side bar
and fill the chart in from memory, with its own shapes or as plain squares. Or choose **Answers:
Drag**: the texts of all the cards are shown mixed up below the chart, and each one is dragged
(mouse, finger or pen, or tap an answer and then a card) onto the card where it belongs. Submit
shows what was right next to the right answers, then Again / Hard / Good / Easy schedules the next review (FSRS).
Every chart shows how many reviews it had, the last one and when the next one is due; it can be
renamed and searched. A chart that changes starts over. The data is kept in a note in the plugin's
files folder, so sync plugins carry it between devices. A tutorial also explains what every
flowchart shape means.

**Large canvases** — below a zoom threshold, canvases with hundreds of cards switch to a
level-of-detail renderer: ~90 fps instead of ~9 fps on a 1,000-card stress canvas, with cards
still clickable ([docs/BENCHMARKS.md](docs/BENCHMARKS.md)).

## Keys inside a canvas

| Key                                   | Action                                                    |
| ------------------------------------- | --------------------------------------------------------- |
| P                                     | Drawing mode on/off (Esc leaves it)                       |
| L                                     | Lasso on/off (Esc leaves it)                              |
| (none: tap) | Infinite paper: the **microphone** on the bar records, a second tap stops; tap its sign to listen; lasso handwriting, then **Hear what was said while writing this** |
| (none: tap) | Drawing: circle with the lasso for its menu; then tap an empty spot and **Paste** |
| (none: tap / draw) | Reader (PDF): the **read words** button reads a picture, a table, a page or a scanned book; select a word read wrong to correct it. With the arrows on, the **numbered list** keeps the children in the order of their arrows |
| (none: tap) | Reader: the **notebook** button for study books and PDF to Markdown; in a study book tap a paragraph for its buttons |
| (none: tap) | Layers panel: the **three dots** on a layer open its menu, as a right-click does |
| (none: press / tap) | Drawing: **Ruler** on the bar, then press the pen by its edge to draw along it; one finger moves it, two turn and stretch it, its buttons do the same |
| Hold a tool (finger, pen or mouse)    | Every bar and menu: what the tool does, without running it |
| H                                     | Highlight words in cards on/off (Esc leaves it)           |
| ← / →, Page Up / Page Down            | Text pages as A4 sheets: previous / next sheet            |
| Ctrl/Cmd + scroll                     | A4 sheets: zoom (also − / + under the sheet, or a pinch)  |
| Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z, Esc    | Enhanced Markdown: undo / redo (also on its bar); Esc keeps a block's edit |
| Ctrl/Cmd+A                            | Enhanced Markdown: select the whole note (touch: the list with check marks on the bar) |
| Enter / Shift+Enter, Backspace / Delete, arrows, Tab | Enhanced Markdown, while a block is open: next line or item / line break, join with the line above / below, go on into the next block, item in / out |
| Space / Enter, 1–4, ← / →, Page Up / Page Down, Esc | Flash cards: show the answer (at a deck's end, Enter does it again in order), answer Again / Hard / Good / Easy, previous / next card, previous / next deck, close (all are buttons too: **Show the answer**, the answers, the arrows and × on the bar) |
| (none: drag / tap) | Grid pages (icon beside the canvas: the whole map; card menu: from one card): drag a cell's round button to place its card's grid (tap: beside its mother), + adds children as a grid, drag cards and groups between grids, onto a card = below it (group sign = a group, card elsewhere = same cell when that is on), with **Double line** on a stroke across or down divides the grid, with **Split into sheets** on a stroke over the map draws a cut (drag: move it, tap: delete it, Esc: cancel), the lasso picks grids or cards to size together, a grid's corner sizes it, on the whole map a tap on a title goes to the mother grid and a tap on a connector to the child grid and back, the pen writes on cells and on the page, Page Up / Page Down or the arrows at the bottom turn the page, drag a grid's title to move it (to the next sheet past the edge), pinch or Ctrl + wheel zooms, Esc or × closes |
| Arrows, + / −, Backspace, Home, Enter, Esc | 3D view: turn, zoom, up a level, whole map, show the card on the board, close (touch: drag turns, pinch zooms, two fingers move, tap flies to a card, second tap shows it on the board; buttons for finding your way, arrows under the card) |
| Shift+drag | 3D view, with the hand on: turn instead of move (touch: the turn and tilt buttons) |
| Drag, Shift+drag, wheel | 3D view, table as buildings: move over it, turn it, zoom where the pointer is (touch: drag, twist with two fingers, two fingers up or down to tilt, pinch; tap a building to go to its card) |
| Arrows, Space / Page Down, Page Up, R, Esc | 3D view, while presenting: the card on that side, next, previous, from another side, end (touch: the bar at the foot) |
| ← / →, ↑ / ↓, Backspace, Home, Enter, Esc | 3D view, rooms: turn, walk forward / back, back to the room above, middle of the room, show the card on the board, close (touch: drag turns, pinch walks, tap walks up to a card or goes through a door, hold then drag moves a card; buttons on the bar) |
| (none: pinch / tap) | Enhanced Markdown: an **indented table** part is read by zooming in; its menu has rows, grids, grid and list, right or down |
| (none: pinch / tap) | Enhanced Markdown: a **zoom grid** part's sub-grids open by zooming in (pinch), the grid button on a box, or **Show every sub-grid here** in the part's menu |
| (none: tap) | Enhanced Markdown: **Tables and diagrams** on the bar = this note's look of converted parts; drag sideways on a part past the edge to slide it |
| (none: tap) | Column view: the sign in the top right corner shows the children as a grid, and back (turn it on with the grid button at the bottom left) |
| (none: tap) | Column view, cards with their grid attached: the small grid beside a card shows its children as a grid, and back in a line |
| (none: drag / tap) | Column view, a grid: drag cards and groups as in the grid view; its title goes to the mother card, a tap on the grid back to it; one finger beside the cards moves, two zoom |
| Space / Enter, 1–4 | Column view, flash cards on: show the card and go on, answer Again / Hard / Good / Easy (all are buttons too) |
| (none: drag) | Column view: with the four-arrows button on, drag a card onto another (child or next to it); hold it over a card to open the levels there |
| (none: tap) | Column view: the button with a divided page at the bottom left lists the ways to show the levels (in a line, the last as a grid…) |
| (none: hold) | Enhanced Markdown: hold a box of a table or map and drag it onto another entry or column to move its line |
| (none: tap) | Enhanced Markdown: the pen's **colors** under the bar (**+** keeps a new one); **Font** on the bar or in a line's tools |
| (none: draw / tap) | Enhanced Markdown: **Word marker** = draw across words to mark them, tap a mark for its menu; lasso marks to change them together |
| (none: tap) | Enhanced Markdown: **Annotate** on the bar or in a line's tools; the yellow sign opens an annotation; **General index** and **Text presets** (open book) on the bar; **One paragraph** under Convert these lines (hold a word: select text, tap a sentence: its line); **This line alone** in a line's tools |
| (none: tap / drag) | Reader (PDF): the **pin** on a window keeps it in every PDF; the button at the top of the list of windows opens one saved in another PDF; an arrow's sign goes to the other book |
| (none: tap) | Reader (PDF): a view in the **list of windows** takes its turn in the panel; **plus** keeps what it shows as a new view; **layers** allows several panels. The **window** button of any other view's bar, or the ribbon, shows the same windows there |
| (none: tap / drag) | Panels on any view: in the list of windows the **bookmark** saves what the tab shows; the **folder** makes a folder; a row's grip moves it, its **…** names it or moves it; the arrow on a panel opens it in a tab |
| (none: draw / tap) | Any view: the **arrow** button beside the window button, then draw from a card to an underlined sentence or a card in a panel (finger: tap one, then the other) |
| (none: tap / drag) | Enhanced Markdown: a window's top bar moves it, its corner resizes it; **Justify** on the bar; an arrow at a column's end goes to the next column; **Line or break before this** in a line's tools |
| Shift+↓ / Shift+↑ (none: lasso + tap) | Enhanced Markdown: at an open block's last / first line, take the next block into the editor (select across blocks); without keys, **Edit these lines together** |
| Hold + drag, mouse drag, Shift + click; Ctrl/Cmd+C / X / B, Delete, Enter, typing, Esc | Enhanced Markdown: select text across blocks; copy / cut / bold, delete, edit, replace, clear (touch: two handles and the bar's buttons) |
| (none: tap) | Enhanced Markdown: **To another page, with all that is under it** in a line's tools (then the link after the line, and the sign at the end of the page's title to go back); **Color around the pages** on the bar; **i** beside a menu's title |
| (none: tap) | Enhanced Markdown: **Where it is in the map** in a line's tools; **Pages side by side** on the bar (3 side by side) |
| Esc, wheel, (none: tap / pinch) | Enhanced Markdown: tap a picture to open it alone; pinch, wheel or + / − zoom without limit; double tap fits; ×, Esc or a tap beside it closes |
| ← ↑ → ↓                               | Infinite mind map: move along the branches (also on-screen arrows while zooming) |
| Page Up / Page Down                   | Infinite mind map: back / into saved views (also the arrows' corner buttons) |
| Page Up / Page Down, arrows, Esc      | Infinite mind map, one card at a time: previous / next card, the card on that side, the whole map again (touch: the corner buttons, the bar) |
| M                                     | Minimap on/off                                            |
| ×1 chip on the side bar               | Navigation speed (also the commands Navigate faster / slower) |
| Ctrl/Cmd+F                            | Search the canvas                                         |
| Ctrl/Cmd+G / Ctrl/Cmd+Shift+G         | Smart group / ungroup (nothing to group: graph view)      |
| Tab                                   | Mind map: add a child (on a sticky note: the next sticky) |
| Enter                                 | Mind map: add a sibling                                   |
| Alt+Arrows                            | Move between connected cards                              |
| Ctrl/Cmd+Arrows                       | Add a card (or sticky) in that direction                  |
| Ctrl/Cmd+Shift+Arrows                 | Add a child in that direction                             |
| Shift+Arrows                          | Add a child in that direction as input/output             |
| Alt+Shift+Arrows                      | … as a process (rectangle)                                |
| Ctrl/Cmd+Alt+Arrows                   | … as a terminal (rounded)                                 |
| Ctrl/Cmd+Alt+Shift+Arrows             | … as a decision (diamond)                                 |
| → / Space / PageDown, ← / PageUp, Esc | Presentations (slides, frames, layer by layer)            |
| Arrows, + / −, Home, Esc              | Walking through a map: child, parent, siblings; zoom      |

Backups have no keys: on a tablet or phone use the file's ⋮ menu (**Back up this file now**,
**Restore this file from a backup…**, **Put cards back on their pages from a backup…**) or the command palette.
Highlighting in a note has no key: the highlighter button in the note's header (Esc or the button
again turns it off). A4 sheets without keys: the arrows under the sheet, or swipe it sideways; zoom with − / + or a two-finger pinch.
The drawer has no keys: the archive icon of the side ribbon or **Show or hide the drawer** opens
it; with a finger or the pen, hold an entry a moment, then drag; the pick button (list with
checks) picks several; a tap on an entry makes it the insertion point (tap it again for the end); sections, notes, capture and a new drawer are buttons under its title.
The infinite mind map has no keys you need: the ∞ button of the side bar opens it, and **One card at a time** has a
button of its own there; tap a card to
fly to it, pinch to zoom, drag the empty space to move, double-tap to edit, hold a card for its menu
or hold and drag it to move its branch (the pen drags at once), tap the **+** beside a tapped card
to add a child or a sibling, tap the **−** on a tapped card's edge to fold its branch (the number to unfold it), tap **branch sizes** or **split** in the bar for the sizes and the spreading, **Back** in the bar returns to the last place (+ / −, Backspace for Back
and Esc work with a keyboard).
The indented table has no keys you need: the table button under ∞ opens it, and its bar has a button for every option (also to turn it downward) and every edit of the card you tap; the small sign on a family's heading shows it as a grid and back; hold a cell to drag it.
Schema mode has no keys you need: drag cards onto the indicators, drag or tap the schema bar's symbols, tap a symbol and use its handles and ⋯ button; Esc puts a pen away (or tap it again).

**Make new cards like this one (look and size)** has no key: it is in the card's menu (long-press on touch) and in the command palette.
The infinite paper has no keys you need: the board-with-∞ button of the side bar opens it; the pen draws, one finger moves, two fingers pinch to zoom (Ctrl + wheel and the bar's buttons with a mouse); Esc closes it when the pen is off (with a card selected, Esc deselects it and Delete / Backspace deletes it; on a touch screen the trash button above the selection does the same). A held finger (or a right click) on a card opens the board's full card menu; the canvas's own bars work over the paper. Frames and groups need no keys: drag a card onto another and lift it on **Child**, **Sibling**, **Group with this** or one of the bars along its sides (right beside it, in its group); tap the round button beside a card, or a frame's band, to collapse or expand. Pages in the paper have no keys either: tap a link card to follow it, hold a finger on the paper for **Link to a new page here** and the **index card**, and turn sheets with the bar's arrows (right click with a mouse opens the same menu).
The home screen has no keys you need: the house button of the side ribbon or a new tab opens it; tap a tile to open it, hold it a moment and let go for its menu (rename, move, delete, color, favorites), hold and drag it onto a folder to move it; tap a preset to open it, hold it for its menu; **Select several** in the bar replaces Ctrl/Cmd+click and the mouse lasso; Ctrl/Cmd+X / C / V, Delete and Esc work with a keyboard.
The reader has no keys you need: the library icon of the side ribbon or **Open the library** opens
it; select words with a finger or the pen, then tap a color; hold a highlight a moment, then drag;
pinch to zoom a PDF (Ctrl + wheel with a mouse); with the highlighter, the area or the lasso on, the
pen draws, one finger scrolls (or draws too, in the settings) and two fingers scroll; EPUB pages turn with a swipe or a tap on a side (the
wheel with a mouse); the page bar's slider jumps through the pages, and the curved arrow undoes the last highlight
(or the last arrows). Arrows between highlights have no key: the arrows button, then the pen (the mouse on a computer)
from a highlight to another; one finger scrolls; the eraser button next to it, or a tap on an arrow, removes them;
with a finger, hold a highlight or a drawer entry and let it go on another highlight; cards go from a map to a panel (and back) by dragging them, with the pen, a finger or the mouse; small squares
are made and continued with the pen too, and a tap (pen or finger) or a hold shows their words. Notes between the lines have no key: the note button, then a tap on the words; the tick (or `Esc` while typing) closes a note. Words inside pictures and scans have no key either: the read words button, then draw round the part or tap it. The arrow box is a button of the bar: the pen and the mouse drag an arrow out at once, a finger after a hold or across the list. A window on the page is drawn with the pen or the mouse, or opened with a tap of a finger; its list is the button beside it. A PDF's flowing text has a button too, and a pinch makes its letters larger or smaller. The underliner is a button
of the bar, like the highlighter. A
new grid frame has no key either: drag a cell onto a **New frame** box with a finger, the pen or
the mouse. A background has no key: the paint bucket above a selected card, or the lasso menu of
the grid or the columns. The column view's lasso: its button in the bottom-left corner, then long
press a picked card or tap ⋯.
Named groups have no keys: name a group with the icon beside its handle in the table of contents,
tap the name to edit it, hold it to take it out; **Convert to named groups** is in the command
palette and the tab's ⋮ menu.
Adding a child or a sibling without keys: the "+" beside a selected card. Moving to the parent, a
sibling or the first child without keys: the arrows in the toolbar above a selected card. Undo
in the grid without keys: its Undo and Redo buttons. The grid's cascade view has no key: the columns
button in the grid's bottom bar. The zoom grid has no key: its button on the board's side bar or the
command, and the options button (sliders) in its bottom bar; going into a card's sub-grid is a tap on the card or a pinch (or Ctrl/Cmd + wheel), back up a tap on the box's title. Its sub-grid modes have no key: the options button on its bar, the grid button on a card, the show-all button. Grid panes have no key: the panes button in the grid's bottom bar, and a finger
drag on the line between panes (the infinite map's panes: the panes button in its bar; the column view's panes: the panes button with its tools, bottom left). The reader's reading mode
without keys: its full screen button, again to leave. The grid's lasso menu: long press a picked
card, or its ⋯ button (right click with a mouse). Moving the picks without keys: drag one of them. **Fit text (hard)** / **Fit text (soft)** are in the command palette and the card menu.

These are the defaults. Every key can be changed, switched off or given a second key in the
**Shortcuts** window (the **?** button of a canvas' side bar, the command palette, or the top of the
plugin settings): search by action or key, record a new key, conflicts with other shortcuts and
Obsidian hotkeys are pointed out, and the plugin's command hotkeys can be edited there too (they
stay in Obsidian's own Hotkeys).

The bottom bar, the side bar and the popup over a selection are yours to arrange: take off any
button, drag buttons into the order you like, and add a button for any command, from this plugin, the app or other plugins (_Customize
the bars_). Images (JPG, PNG…) get a popup of their own, arranged separately from the one over cards.
The right-click menu and the ⋮ menu are there too: switch off the items you don't use, in canvases
only or (one switch per menu) everywhere in Obsidian.

Every toolbar action is also in the command palette ("Selection: …"), so you can assign your
own hotkeys to any of them.

## Install

The plugin is not in the community catalog. Download `main.js`, `manifest.json` and
`styles.css` from the [latest release](https://github.com/kfirgumay2005-hash/Overpowered-Canvas/releases/latest)
(or install it with [BRAT](https://github.com/TfTHacker/obsidian42-brat)). To build from source:

```sh
npm install
npm run build        # type-check + bundle → main.js, styles.css
```

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/overpoweredcanvas-lyndilsaid-extension/`
and enable _Overpowered Canvas Lyndilsaid Extension_ under _Settings → Community plugins_. Requires Obsidian 1.14 or
newer; works on desktop and mobile.

If Advanced Canvas or Canvas MindMap is installed, the plugin offers to switch off its own
overlapping modules. Existing Advanced Canvas data in your files is left untouched.

## Data format

Everything is stored inside the canvas file under a namespaced `x-opc` key on the root, nodes
and edges ([docs/SCHEMA.md](docs/SCHEMA.md)). Shapes, stickies, lines and drawings are ordinary
`text` nodes, colors use the standard `color` field, and unknown properties are always
preserved — so files stay valid JSON Canvas 1.0 and open in vanilla Obsidian and other apps.
The schema is versioned, with tested migrations.

## Development

| Command          |                                        |
| ---------------- | -------------------------------------- |
| `npm run dev`    | Rebuild on change                      |
| `npm run build`  | Type-check and production build        |
| `npm test`       | Unit tests (vitest) for all pure logic |
| `npm run stress` | Generate the 1,000-card stress canvas  |

Docs: [DEV](docs/DEV.md) (architecture and module API) · [INTERNALS](docs/INTERNALS.md) (the
Obsidian canvas internals the plugin relies on) · [SCHEMA](docs/SCHEMA.md) · [EVENTS](docs/EVENTS.md)
(public events for other plugins) · [TESTING](docs/TESTING.md) (manual test steps per phase) ·
[BENCHMARKS](docs/BENCHMARKS.md) · [KANBAN](docs/KANBAN.md).

## Third-party code

Bundled, unmodified: [elkjs](https://github.com/kieler/elkjs) (EPL-2.0),
[monkey-around](https://github.com/pjeby/monkey-around) (ISC) and
[perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT) and the script of
[tesseract.js-core](https://github.com/naptha/tesseract.js-core) (Apache-2.0; its engine and language data are fetched once). See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
