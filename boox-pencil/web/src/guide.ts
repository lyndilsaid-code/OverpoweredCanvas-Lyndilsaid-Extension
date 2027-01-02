/**
 * "Where things are": every tool of the app with its button, its name as the button says it and what it does.
 * The app has no tutorials of its own, and its newest tools were hard to find. Keep it up to date with each round.
 */
import { Modal, setIcon, type App } from "obsidian";
import { italian, say } from "./texts";

type Row = readonly [icon: string, name: string, en: string, it: string];
type Part = { en: string; it: string; rows: readonly Row[] };

export const GUIDE: readonly Part[] = [
	{
		en: "Bar at the bottom of the sheet (hold a button to read its name)",
		it: "Barra in basso nel foglio (tieni premuto un pulsante per leggere il nome)",
		rows: [
			["workflow", "Mind map by hand", "Rectangles drawn around writing become cards, arrows drawn between them become connectors.", "I rettangoli disegnati attorno alla scrittura diventano carte, le frecce tracciate fra loro diventano connettori."],
			["message-circle-plus", "Sticky note", "Tap it, then the sheet: a small note opens with paper to write on and a page for typed or dictated text.", "Toccalo, poi tocca il foglio: si apre una nota con carta su cui scrivere e una parte per il testo scritto o dettato."],
			["mic", "Record sound", "Records while you write. Then lasso some words and choose Listen to hear what was said at that moment.", "Registra mentre scrivi. Poi prendi delle parole con il lazo e scegli Listen per sentire che cosa si diceva in quel momento."],
			["text-search", "Search the notes", "Finds words in handwriting and typed text, and tags.", "Cerca le parole nella scrittura a mano e nel testo, e i tag."],
			["waypoints", "Graph of notes", "The notes and the links between them, flat or in 3D.", "Le note e i collegamenti fra loro, in piano o in 3D."],
		],
	},
	{
		en: "Buttons on the right of the sheet",
		it: "Pulsanti a destra del foglio",
		rows: [
			["layers", "Layers", "Write on separate layers, hide or lock one.", "Scrivi su livelli separati, nascondine uno o bloccalo."],
			["bookmark", "Bookmarks", "Bookmarks (place and zoom) and the contents of the note.", "I segnalibri (con posizione e zoom) e l'indice della nota."],
		],
	},
	{
		en: "With the lasso: circle some handwriting and a menu opens beside it",
		it: "Con il lazo: cerchia della scrittura e accanto si apre un menu",
		rows: [
			["scissors", "Cut, Copy, Duplicate, Delete", "To paste, tap an empty spot with the lasso still on and press Paste: also on another page or sheet.", "Per incollare, con il lazo ancora attivo tocca un punto vuoto e premi Paste: anche in un'altra pagina o in un altro foglio."],
			["sparkles", "Convert", "Handwriting made neat, or turned into typed words, a formula or a table. It can be undone.", "Scrittura resa più ordinata, oppure trasformata in testo, formula o tabella. Si può annullare."],
			["map-pin", "Copy link", "A link to that part: hold a finger where it should go and choose to paste it.", "Un collegamento a quella parte: tieni premuto il dito dove lo vuoi e scegli di incollarlo."],
			["file-output", "To a page", "Moves that part to another page or a new one inside the note.", "Sposta quella parte in un'altra pagina della nota, o in una nuova."],
			["more-horizontal", "More", "A note on those words, tags, contents, size, card, lock, and what the words say (for the search).", "Nota su quelle parole, tag, indice, misure, carta, blocco, e che cosa dicono le parole (per la ricerca)."],
		],
	},
	{
		en: "Hold a finger on an empty spot of the sheet",
		it: "Tieni premuto il dito su un punto vuoto del foglio",
		rows: [["map-pin", "Copy a link to this place", "Keeps the place and the zoom. Hold elsewhere and choose Paste the link here. Move the sign and the place moves with it.", "Salva posizione e zoom. Tieni premuto altrove e scegli Paste the link here. Se sposti il simbolo, il punto di arrivo si sposta con lui."]],
	},
	{
		en: "Pen bar",
		it: "Barra delle penne",
		rows: [
			["ruler", "Ruler", "Ruler, set square or circle to draw along.", "Righello, squadra o cerchio lungo cui disegnare."],
			["sliders-horizontal", "More options", "Pens, thickness, opacity, dashes.", "Penne, spessore, opacità, tratteggio."],
		],
	},
	{
		en: "Books: the PDF reader",
		it: "Libri: il lettore di PDF",
		rows: [
			["wrap-text", "Text that fits the screen (reflow)", "The PDF's words in lines that fit the screen.", "Il testo del PDF in righe adatte allo schermo."],
			["message-square-plus", "Note between the lines", "Tap it, then a word: a note opens there and the text makes room.", "Toccalo, poi tocca una parola: lì si apre una nota e il testo fa spazio."],
			["notebook-tabs", "Study books", "A book of your own made of pieces of several PDFs; also turns a PDF into Markdown. The PDFs stay as they are.", "Un libro tuo fatto di pezzi di più PDF; trasforma anche un PDF in Markdown. I PDF restano come sono."],
			["plus", "Add from a PDF", "In a study book: opens a PDF beside it, tap the paragraphs to take.", "In un libro di studio: apre un PDF accanto, tocca i paragrafi da prendere."],
		],
	},
	{
		en: "This page",
		it: "Questa pagina",
		rows: [["notebook-pen", "", "Opens a .note file exported by the Boox's notes app, with every stroke still a stroke.", "Importa una nota del Boox: apre un file .note esportato dall'app Note del Boox, e ogni tratto resta un tratto."]],
	},
];

export function openGuide(app: App): void {
	const modal = new Modal(app);
	modal.titleEl.setText(say("guide"));
	modal.modalEl.addClass("app-guide");
	for (const part of GUIDE) {
		modal.contentEl.createEl("h3", { text: italian ? part.it : part.en });
		for (const [icon, name, en, it] of part.rows) {
			const row = modal.contentEl.createDiv({ cls: "app-guide-row" });
			setIcon(row.createSpan({ cls: "app-guide-icon" }), icon);
			const words = row.createDiv();
			if (name) words.createEl("strong", { text: name });
			words.createDiv({ text: italian ? it : en });
		}
	}
	modal.open();
}
