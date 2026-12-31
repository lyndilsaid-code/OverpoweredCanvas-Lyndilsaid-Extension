# Taken out, and how to put it back

Functions the owner chose to take out (ticked in the cleanup list of 30 December 2026). Nothing here is lost:
the last complete version with all of them is the release tag given on each card. More will follow; add a
card here for each, in the same change that takes it out.

**Putting one back:** read its files at the tag (`git show 0.214.0:<path>`), bring back the lines listed, and
adapt them to what changed since. Take the texts of all five locales, the tutorial steps, the README part and
the checks with it. What the function saved in canvases is never deleted, so its cards come back as they were.

## PDF annotation (module `pdf-annotation`)

- **What it did:** pinned a PDF card to one page, shown as a still page with locked proportions, and inserted a
  whole PDF as one pinned card per page, to write and draw around the pages.
- **Last in:** 0.214.0 (commit `4727bae`). **Out since:** 0.215.0.
- **Files:** `src/modules/pdf-annotation/` (index.ts, styles.css); its lines in `src/modules/registry.ts` and
  `src/styles.css`; the event `pdf-inserted` in `src/core/events.ts`; `practicePdf` in `src/tutorials/board.ts`;
  the tutorial `pdf` (section 18) in `src/tutorials/catalog.ts`.
- **Texts:** `pdfAnnotation.*`, `tut.pdf.*`.
- **Data left alone:** `x-opc.pdf.pinned` on file cards, still in the schema and the validator. Without the
  module such a card shows Obsidian's own PDF viewer, opened at the same page (`#page=N`).

## 3D view: Columns (mode `columns`)

- **What it did:** the column view in space: levels side by side or one below the other, the way to the current
  card in front, long columns in several rows one behind the other.
- **Last in:** 0.214.0. **Out since:** 0.215.0.
- **Files:** `src/modules/space-3d/columns.ts` and its test; `RowMarks` in `nav.ts`; `groupOf` in
  `model-grid.ts`; in `view.ts` everything that names `columns`, `rowOf`, `marks` (`placeMarks`, `splitter`,
  `standBefore`, `beside`, the plane in `slide`); in `options.ts` and `index.ts` `columnsDown`, `columnsSplit`, `perRow`.
- **Texts:** `space.toColumns`, `space.mode.columns`, `space.columns*`, `tut.sp.columns.*`.
- **Checks:** `space-columns`, `space-columns-faces`, `space-columns-rows`.

## 3D view: Grid from above (mode `model`)

- **What it did:** the grid as a model on a table: cards with children as rooms with low walls, whose lid lifts as
  you come near; groups as raised quarters, sub-groups as courtyards.
- **Last in:** 0.214.0. **Out since:** 0.215.0.
- **Files:** `layoutModel`, `modelShapes`, `lifted`, `stands`, `roomsOf` in `src/modules/space-3d/model.ts` and
  `model.test.ts` (the types stay: the table as buildings uses them); in `view.ts` `lids`, `share`, `overCard`, `modelHues`.
- **Texts:** `space.toModel`, `space.mode.model`, `tut.sp.model.*`.
- **Check:** `space-model`.

## 3D view: Branches through rooms (mode `house`)

- **What it did:** each card with children in the middle of a room, its branches leaving through windows into the
  rooms of its children.
- **Last in:** 0.214.0. **Out since:** 0.215.0.
- **Files:** `layoutHouse`, `lattice`, `windowsOf`, `houseWalls`, `cutWall`, `before`, `seats` in
  `src/modules/space-3d/house.ts` and `house.test.ts` (the types stay); in `view.ts` their uses in `relayout`,
  `buildWalls`, `sortRooms`, `focusOn`.
- **Texts:** `space.toHouse`, `space.mode.house`, `tut.sp.house.*`. **Check:** part of `space-present`.

## 3D view: A tower in every room (mode `towers`)

- **What it did:** in the middle of each room a tower with a different card on each face, the children's rooms
  behind the wall their card looks at.
- **Last in:** 0.214.0. **Out since:** 0.215.0.
- **Files:** `layoutTowers` and `palace` in `src/modules/space-3d/towers.ts` (the rest stays: the citadel uses it).
- **Texts:** `space.toTowers`, `space.mode.towers`, `tut.sp.towers.*`. **Checks:** parts of `space-present` and `space-nav`.

A 3D mode that is gone, saved as the last one used, opens as the map in space.

## Column view: Grids kept small (way `small` of `columnWays`)

- **What it did:** the grids one came through stayed where they were, drawn at half their size, while going deeper.
- **Last in:** 0.221.0. **Out since:** 0.222.0 (31 Dec, the owner was not convinced by it).
- **Files:** `gridScale` and `"small"` in `COLUMN_WAYS` of `src/modules/presentation/column-grid.ts`, `scale` in
  `columns.ts`, `.opc-columns-grid.is-small` in `styles.css`.
- **Texts:** `presentation.columns.way.small`, `presentation.columns.way.small.desc`. **Check:** part of `view-columns-ways`.

A saved `small` opens as **In a line**.
