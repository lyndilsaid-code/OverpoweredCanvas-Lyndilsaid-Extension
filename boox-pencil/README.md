# Boox app

One APK, two apps:

- **Foglio infinito** (`PaperActivity`): a WebView that runs the plugin's own modules (drawing, Infinite
  paper, Pages, paper, lasso) on a small stand-in for Obsidian, `web/`. The notes are the same
  `.canvas` files; what the app does not show is kept and written back. `PaperInk` lets the Boox's
  firmware draw the live stroke over the page; the page draws and saves the real one. `NoteFiles`
  keeps the app's notes and reads and writes a note of the vault picked with Android's file chooser.
  Build the page with `npm ci` here and in `web/`, then `node web/build.mjs`; check it with
  `node web/check.mjs` (`NOTE=<a real .canvas>` also sends that note there and back).
- **Matita di prova** (`MainActivity`): the pencil test below.

What each side lacks (tools must stay the same on both):

| | Plugin | App |
| --- | --- | --- |
| Pens, papers, page formats, linked pages, infinite zoom | yes | yes, same code |
| Notes on handwriting, sticky notes, links and graph of notes, words in handwriting | yes (finds the words) | yes (also reads the handwriting) |
| Reader and library (PDF, EPUB), floating panels | yes | yes, same code; books are copies in the app |
| Mind map, grids, 3D, enhanced Markdown | yes | no (kept in the file) |
| Pictures and PDFs of the vault | yes | no (kept in the file) |
| Pencil with grain | yes | yes, same code (the live stroke is the firmware's charcoal) |
| Log to share with the pen's delays | Diagnostics → Debug log | Diagnosi, or the menu of a sheet |

**The log** (Diagnosi, or a sheet's menu): `InkLog` keeps the events with the time of day, `StrokeLog` one line
for each stroke (who drew it, delays, in which moment) and counts the slow ones by moment. It can't see when the
ink shows on the panel.

**0.9: the page is not drawn while the pen writes.** The Boox's ink stays on the panel and the sheet holds back its own
picture (`slowScreen.hold`, `ink-bridge.ts`) until a button, a move, a missed stroke or another tool needs it: a page
frame at every pen-up was seen as a refresh.

**0.21: books and panels.** The reader module runs as it is: `web/src/obsidian.ts` gives it folders, leaves with states and the
plugin's floating panels; `web/src/side.ts` is the split (a book, the library or another sheet beside or under the sheet). Books are
copied into the app's folder by Android (`NoteFiles.copyBook`); the page gets its own files as bytes from `https://app.files/<id>`,
which `PaperActivity` answers itself (nothing goes to the network). Highlights are the plugin's `<book>.highlights.json`: shared
from the panel's bar, and taken in when one is opened with the app. PDF.js is loaded with the first PDF. The fast ink follows the
sheet the pen is over (`Workspace.activeLeaf`); two boards on one file follow each other (`BoardView`, the vault's `modify`).

**0.16: our own pencil live on the sheets.** `PencilLayer` is a clear surface over the WebView holding only the strokes the
page has not drawn yet; the grain starts at each stroke's first point (`PencilEngine.anchor`), so the page shows the very same
points (`PencilLayer.draw`, through `onyx-pencil.ts`) wherever the sheet goes, and then the layer is cleared (`PaperInk.handOver`).
The direct page keeps its memory open on real 64-bit ARM and sends the written lines out of the cache itself; an emulator
cannot check that part. The emulator's checks run in parts (`check-on-emulator.sh test|sheets|own-1|own-2|read|book`).

**0.14: our own pencil, live, in "Matita di prova".** Drawing a piece takes 1 ms; `lockCanvas` waited about 45 ms for a free
buffer. `Front` is the whole page on a buffer that stays on screen. `FrontPage` ("Nuovo") writes it with the graphics chip
(androidx.graphics, about 15 ms a piece on a Note Air 2), `DirectPage` + `cpp/direct_page.cpp` ("Diretta") with the processor.
Of several pieces in one screen frame only the last one's damage area counts, so each names the unanswered ones again.

Going back over a line darkens it without lifting the pen too (`PencilEngine`: a point left behind for
more than a tip and a half starts a new pass). The direct page measures two kinds of memory when it
opens and keeps the quicker one; the log has the steps of each write and every wait over 80 ms.

**0.12: the panel is tidied up with the firmware off.** After a move (flashless, REGAL), on "Pulisci lo schermo" and when a
sheet is closed (one full GC) `PaperInk.tidy` closes the raw drawing first and arms it again only when the panel is done:
armed at once, the refresh stayed partial. The fast ink goes only after the page has drawn the same strokes
(`postVisualStateCallback`).
A pen's saved samples are made denser before Onyx's pen draws them (`Samples.dense`): it evens out sample by sample, and small
waves of the handwriting went flat after a zoom. A picture that still leaves its samples is dropped (`Samples.astray`) and the
plugin's pen draws the stroke.

**0.10: no more app-fed ink.** On a Note Air 2 `EpdController.moveTo(view, …)` starts each line from a wrong place (it loses y),
one command costs about 0.7 ms, `drawScreenHandWritingBitmap` is refused, and a session with posts held off (`enablePost` 0)
hung the tablet until a forced restart. All of it was taken out: do not bring it back without a release by timer.

**0.8: saved strokes look as the live ones.** On the Note Air 2 the SDK's pencil never drew the saved stroke:
its classes failed to load, most likely for want of `ResManager.init` (now in `OnyxInk.startSdk`, before any other call). Now
`PencilDraw` draws the pencil, the fountain pen and the ballpoint, in black only like the firmware's ink; the
marker is still the plugin's. The log says which pens failed, with every cause.

**0.7 (removed in 0.10): our own grain in the firmware's fast ink (pencil test, screens H to K).** The firmware also takes
commands from an app (`moveTo`/`lineTo` in `EpdController`, used by the SDK's own `AppTouchRender`), with the
app's frames held back (`enablePost(view, 0)`). `Runs.java` cuts the pixels our pencil just blackened into
one-pixel lines, so the live stroke has our grain and is the same picture as the page (`RunsTest`).
H = pen session drawing, I = session only started, J = the same pixels as small pictures, K = the firmware
draws the tip and our page follows every 70 ms. Never run on a Boox by us: `FeedLog` writes what each cost and
the log lists the commands the tablet really has. The page takes over 0.7 s after the pen rests.

**0.6: nothing changes at pen-up, fewer refreshes, the hand.**
- *Pencil.* The firmware draws it live with Onyx's pencil; `PencilDraw.java` draws the saved stroke with the
  same one (`NeoCharcoalPenV2Wrapper`), from the firmware's own points when the stroke was just written, and
  `web/src/onyx-pencil.ts` shows that picture (`inkHost.paintPencil`). The file keeps only the points: in Obsidian
  the plugin's pencil draws them. If the first drawing closes the app, it is not tried again.
- *Refreshes.* The page is shown only when the page says the sheet really moves (`slowScreen.onMove`), not for any
  finger; a new pen or width no longer closes the fast ink; a bar that goes away waits until the pen rests; a pen
  that taps a bar no longer counts as a missed stroke; no full refresh after a move, only "Clean the screen".
- *Hand.* `HandGuard.java` makes the touch panel deaf over the sheet while the pen is in use (setting: automatic,
  only the pen, fingers always). If Android still takes a stroke away, the firmware's points finish it.
- Notes are written by a thread of their own, not under the pen.

# Pencil test

A small Android app with one page and one pencil. It answers one question: on a Boox, can a grainy
pencil follow the pen without a visible delay and without changing when the pen lifts? Written for a Note Air 2 (Android 11, black
and white); the minimum is Android 9.

- **Mode 1, ours:** the app draws the live stroke, black points only. The stroke under the pen is the
  final one, by construction (`PencilEngineTest`). "Schermo A-G" picks how it gets to the panel:
  A-D are refresh modes; E adds the panel's fastest state; F also reads the pen directly, past
  Android; G also hands the stroke to the firmware's own ink layer. Info says whether G was taken.
- **Mode 2, Boox:** the firmware draws the live stroke, Onyx's own charcoal the saved one.
- **Mode 3, mixed:** the firmware draws the live stroke, our pencil the saved one.

In modes 2 and 3 the firmware's ink stays until a button or panel shows the page. Other Android
devices only have mode 1.

The pencil works like those of Procreate ("Texturized" grain) and Krita ("Height" texture): the grain
belongs to the paper and stays still, pressure decides how deep the graphite goes into it.
`PencilEngine`, `Paper`, `Stroke` and `PencilSettings` have no Android in them.

Built by `.github/workflows/boox-pencil.yml`; the APK is the run's `foglio-infinito-<version>.apk`, not zipped. Onyx's code only
runs on a real Boox. The app keeps nothing: closing it loses the drawing.

Every build is signed with one test key, kept in the workflow's cache (`pencil-debug-key`). GitHub
drops a cache that nobody used for a week: the build log then says `NEW KEY`, and the app has to be
uninstalled first, which deletes its sheets. Tell the owner to send them to Obsidian before.
