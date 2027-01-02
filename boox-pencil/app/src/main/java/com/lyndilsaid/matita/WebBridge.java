package com.lyndilsaid.matita;

import android.webkit.JavascriptInterface;

/** What the page may ask of Android (`window.Native`, see web/src/files.ts and ink-bridge.ts). Called off the main thread. */
final class WebBridge {
	private final PaperActivity activity;
	private final NoteFiles files;
	private final PaperInk ink;
	private final InkReader reader;

	WebBridge(PaperActivity activity, NoteFiles files, PaperInk ink, InkReader reader) {
		this.activity = activity;
		this.files = files;
		this.ink = ink;
		this.reader = reader;
	}

	@JavascriptInterface
	public void ready() {
		activity.runOnUiThread(activity::onReady);
	}

	@JavascriptInterface
	public String version() {
		return "0.29";
	}

	/** Reading handwriting: the answers come through `window.appHost.inkRead`. */
	@JavascriptInterface
	public void readerReady(String id, String lang) {
		activity.runOnUiThread(() -> reader.ready(id, lang));
	}

	@JavascriptInterface
	public void readerPrepare(String id, String lang) {
		activity.runOnUiThread(() -> reader.prepare(id, lang));
	}

	@JavascriptInterface
	public void readerRead(String id, String lang, String line, String before) {
		activity.runOnUiThread(() -> reader.read(id, lang, line, before));
	}

	@JavascriptInterface
	public String list() {
		return files.list();
	}

	@JavascriptInterface
	public String read(String id) {
		return files.read(id);
	}

	@JavascriptInterface
	public boolean write(String id, String text) {
		return files.write(id, text);
	}

	@JavascriptInterface
	public boolean writeBytes(String id, String base64) {
		return files.writeBytes(id, base64);
	}

	@JavascriptInterface
	public void pickBooks(String folder) {
		activity.runOnUiThread(() -> activity.pickBooks(folder));
	}

	@JavascriptInterface
	public void remove(String id) {
		files.remove(id);
	}

	@JavascriptInterface
	public void pick() {
		activity.runOnUiThread(activity::pick);
	}

	@JavascriptInterface
	public void saveAs(String name, String text) {
		activity.runOnUiThread(() -> activity.saveAs(name, text));
	}

	@JavascriptInterface
	public String readLink(String uri) {
		String text = files.readLink(android.net.Uri.parse(uri));
		return text == null ? "" : text;
	}

	@JavascriptInterface
	public boolean writeLink(String uri, String text) {
		return files.writeLink(android.net.Uri.parse(uri), text);
	}

	@JavascriptInterface
	public void share(String name, String base64, String mime) {
		files.share(activity, name, base64, mime);
	}

	@JavascriptInterface
	public boolean fastInk() {
		return ink.works();
	}

	@JavascriptInterface
	public void ink(String state) {
		activity.runOnUiThread(() -> ink.set(state));
	}

	@JavascriptInterface
	public boolean drawing() {
		return ink.drawing();
	}

	@JavascriptInterface
	public String report() {
		return ink.report();
	}

	/** The last events, one a line. */
	@JavascriptInterface
	public String events() {
		return ink.log.events();
	}

	/** Something the page saw, for the same list. */
	@JavascriptInterface
	public void note(String text) {
		ink.log.add(text);
	}

	/** The pencil: 0 = the Boox's, 1 and 2 = ours, two ways to put it on the screen. */
	@JavascriptInterface
	public int pencilWay() {
		return ink.pencilWay();
	}

	@JavascriptInterface
	public void setPencilWay(int way) {
		activity.runOnUiThread(() -> ink.setPencilWay(way));
	}

	@JavascriptInterface
	public int method() {
		return ink.method();
	}

	@JavascriptInterface
	public void setMethod(int way) {
		activity.runOnUiThread(() -> ink.setMethod(way, true));
	}

	/** The pencil test, where our own grain is tried under the pen. */
	@JavascriptInterface
	public void rested() {
		activity.runOnUiThread(ink::rested);
	}

	@JavascriptInterface
	public void openTest() {
		activity.runOnUiThread(() -> activity.startActivity(new android.content.Intent(activity, MainActivity.class)));
	}

	/** A saved stroke drawn with Onyx's own pen (PencilDraw). */
	@JavascriptInterface
	public String pencil(String stroke) {
		return ink.draw(stroke);
	}

	/** The sheet moves. */
	@JavascriptInterface
	public void moved() {
		activity.runOnUiThread(ink::moved);
	}

	/** One full refresh. */
	@JavascriptInterface
	public void clean() {
		activity.runOnUiThread(ink::clean);
	}

	/** What the sheet does with touches: HandGuard's numbers. */
	@JavascriptInterface
	public int hand() {
		return ink.hand();
	}

	@JavascriptInterface
	public void setHand(int next) {
		activity.runOnUiThread(() -> ink.setHand(next));
	}

	@JavascriptInterface
	public void awake(boolean on) {
		activity.runOnUiThread(() -> activity.awake(on));
	}

	/** How the panel is driven: PaperInk's numbers. */
	@JavascriptInterface
	public int panel() {
		return ink.panel();
	}

	@JavascriptInterface
	public void setPanel(int next) {
		activity.runOnUiThread(() -> ink.setPanel(next));
	}

	/** When the panel cleans itself: PaperInk's numbers. */
	@JavascriptInterface
	public int cleaning() {
		return ink.cleaning();
	}

	@JavascriptInterface
	public void setCleaning(int next) {
		activity.runOnUiThread(() -> ink.setCleaning(next));
	}

	@JavascriptInterface
	public void refresh() {
		activity.runOnUiThread(ink::refresh);
	}
}
