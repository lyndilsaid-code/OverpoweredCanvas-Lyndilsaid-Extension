package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebView;

import com.onyx.android.sdk.api.device.epd.EpdController;
import com.onyx.android.sdk.api.device.epd.UpdateMode;
import com.onyx.android.sdk.data.note.TouchPoint;
import com.onyx.android.sdk.pen.RawInputCallback;
import com.onyx.android.sdk.pen.TouchHelper;
import com.onyx.android.sdk.pen.data.TouchPointList;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The Boox's fast ink over the page. The firmware draws the pen on the panel at once; the page gets
 * the same pen through Android and saves the stroke. The firmware's ink stays on the panel until the
 * page is shown again for another reason (a button, a sheet that moves). Each of those is seen as a
 * refresh, so they are kept to what needs them: never for a hand that rests, a pen that taps a bar,
 * or a change that can wait until the pen rests.
 *
 * While the fast ink is on, the panel does not show what changes on the page under it. So a stroke
 * the firmware does not draw must stop it at once, or the stroke would show nowhere. Everything
 * here runs on the main thread. A call that fails on some model is noted and the page goes on alone.
 */
final class PaperInk {
	/** The sheet has not moved for this long: it rests. */
	private static final long REST_MS = 500;
	/** A touch on the sheet this soon after the pen is the hand that holds it. */
	private static final long HAND_MS = 500;
	/** A bar that went away gives its place back to the pen only after a rest this long. */
	private static final long CALM_MS = 1500;
	/** The firmware's stroke gave no sign for this long: it is over. */
	private static final long LOST_MS = 1200;
	/** The firmware reports a stroke well within this. */
	private static final long MISSED_MS = 120;
	/** The panel tidies up what is left of old ink: nothing of the firmware may start before it is over. */
	private static final long TIDY_MS = 350;
	private static final long FULL_MS = 1100;
	/**
	 * Time for the page to reach the panel before the firmware takes it again. Sooner, the panel never
	 * shows what a button did, and the button seems dead (measured by others on black and white models).
	 */
	private static final long SHOW_MS = 300;
	/** The sheet stopped: its last picture reaches the panel before the firmware takes it. */
	private static final long SETTLE_MS = 180;
	/** Nobody touches the tablet for this long: the panel may be cleaned without disturbing. */
	private static final long IDLE_MS = 4000;
	/** The pen over a bar for this long is about to tap it. */
	private static final long AIM_MS = 60;
	/**
	 * How the panel is driven. Calm: only the views' own handwriting mode, as other note apps do; nothing
	 * that holds for the whole tablet. Turbo: until 0.18, the panel's animation state with its speed-up at
	 * the most; going in and out of it may flash, and he heard noises from the tablet.
	 */
	static final int PANEL_CALM = 0, PANEL_TURBO = 1;
	/** When the panel cleans itself: never, when nobody touches it, or after each move as until 0.16. */
	static final int CLEAN_NEVER = 0, CLEAN_IDLE = 1, CLEAN_MOVES = 2;

	private final Context context;
	/** The page draws the strokes it left to the firmware. */
	private final Runnable showPage;
	private final View over;
	private final View page;
	private final Handler main = new Handler(Looper.getMainLooper());
	private final boolean boox;
	/** Told to be a Boox, for the checks on an emulator. */
	private final boolean pretending;
	/** 1: the SDK's usual reader, as in the pencil test; 2: only the firmware's; 0: no fast ink. */
	private volatile int way;
	/** Our own pencil, drawn by the app over the page; null where Android is too old. */
	private final PencilLayer layer;
	private volatile int pencilWay;
	/** `on` is our pencil's, and the firmware is off. */
	private boolean ownOn;
	/** The stroke under the pen is our pencil's. */
	private boolean ownStroke;
	/** The firmware's reader is open, though it may rest. */
	private boolean session;
	private int cleaning;
	private volatile int panel;
	/** What the app asked of the panel, for the report. */
	private int askedClean, askedFull, askedFast, askedPage;
	/** Something may have left a shadow on the panel. */
	private boolean stained;
	private long aimedAt;
	private int yields, resumed;
	private int ownStrokes;
	private TouchHelper helper;
	private JSONObject state;
	private boolean on;
	/** On, and not held back for the moment. */
	private volatile boolean live;
	private boolean asleep;
	private long tidyUntil;
	private int tidied, tidiedFull;
	private boolean home = true;
	/** The sheet moves. */
	private boolean moving;
	private long movedAt = -100000;
	/** What the firmware was opened with, and its pen now. */
	private List<Rect> openArea = new ArrayList<>();
	private List<Rect> openOut = new ArrayList<>();
	private int openWay = -1;
	private String openPen = "";
	/** A touch gesture kept from the page: a hand. */
	private boolean dropped;
	private int hand;
	private final HandGuard guard;
	final PencilDraw pencil;
	/** The pen's press is on the sheet, not on a bar. */
	private boolean onSheet;
	/** Android took this stroke away from the page; the firmware's points finish it. */
	private boolean cut;
	private long cutDownAt;
	private float lastX, lastY;
	private boolean reading;
	/** All the pen's presses, on bars too. */
	private int presses;
	private int taps, hands, handsWriting, cuts, saved;
	private int shownForMove, shownForBars, shownForMissed;
	private long lastPen = -100000;
	private boolean penDown;
	private boolean fast;
	private float maxPressure = 4096;
	private String error = "";
	final InkLog log = new InkLog();
	private final StrokeLog strokes = new StrokeLog(SystemClock.uptimeMillis(), log::add, log::time);
	private final Runnable strokeOver = strokes::finish;
	/** Age of the pen's positions when they reach the app; from the press to the firmware's word; halts under a moving pen. */
	private final InkLog.Times late = new InkLog.Times();
	private final InkLog.Times answer = new InkLog.Times();
	private final InkLog.Times halts = new InkLog.Times();
	private long penDownAt;
	private long lastMove;
	private int shown;
	private int byPage;
	private int quick;
	/** Pen presses the page got from Android, and strokes the firmware read. */
	private int seen;
	private int pressesAtStart;
	private int raw;
	private long rawAt;
	private int replayed;
	private int missed;
	private int missedInRow;
	private int opened;
	private boolean replaying;
	private final List<float[]> stroke = new ArrayList<>();

	PaperInk(Context context, View over, View page, PencilLayer layer, boolean force, Runnable showPage) {
		this.showPage = showPage;
		this.context = context;
		this.over = over;
		this.page = page;
		this.layer = layer;
		pencilWay = layer == null ? PencilLayer.NONE : context.getSharedPreferences("ink", 0).getInt("pencil", PencilLayer.DIRECT);
		pretending = force && !OnyxInk.isBoox();
		boox = force || OnyxInk.isBoox();
		hand = context.getSharedPreferences("ink", 0).getInt("hand", HandGuard.AUTO);
		cleaning = context.getSharedPreferences("ink", 0).getInt("cleaning", CLEAN_NEVER);
		panel = PANEL_CALM;
		guard = boox ? new HandGuard(context, log) : null;
		// Pretending to be a Boox (the emulator) is not enough for Onyx's own code.
		pencil = new PencilDraw(context, OnyxInk.isBoox(), log);
		way = boox ? context.getSharedPreferences("ink", 0).getInt("method", 1) : 0;
		if (!boox) return;
		guard("sdk", () -> OnyxInk.startSdk(context));
		guard("pressure", () -> {
			float max = EpdController.getMaxTouchPressure();
			if (max > 1) maxPressure = max;
		});
		log.add("avvio, metodo " + way);
		page.post(this::quietScreen);
	}

	/**
	 * Runs this once the page has really drawn what it was told so far. Without waiting, the fast ink
	 * went away before the page showed the same strokes, and they blinked.
	 */
	private void shown(long most, Runnable then) {
		boolean[] done = new boolean[1];
		Runnable once = () -> {
			if (done[0]) return;
			done[0] = true;
			then.run();
		};
		main.postDelayed(once, most);
		if (page instanceof WebView) guard("shown", () -> ((WebView) page).postVisualStateCallback(1, new WebView.VisualStateCallback() {
			@Override
			public void onComplete(long id) {
				main.postDelayed(once, 20);
			}
		}));
	}

	/**
	 * Takes away what the fast ink and the fast screen left behind: with the panel's flashless way, or
	 * with one full refresh. The firmware stays off meanwhile: armed at once, it kept the panel to
	 * itself and the refresh was only partial (0.11).
	 */
	private void tidy(boolean full) {
		stained = false;
		tidyUntil = SystemClock.uptimeMillis() + (full ? FULL_MS : TIDY_MS) + 300;
		live = false;
		if (full) tidiedFull++;
		else tidied++;
		shown(300, () -> {
			// The pen came first, or the app went away.
			if (tidyUntil == 0) return;
			off();
			setFast(false);
			long rest = full ? FULL_MS : TIDY_MS;
			tidyUntil = Math.min(tidyUntil, SystemClock.uptimeMillis() + rest);
			guard("tidy", () -> {
				// (Not REGAL: on dark parts it flashes, and it may refresh the whole panel for a small change.)
				UpdateMode mode = full ? UpdateMode.GC : UpdateMode.GU;
				if (full) askedFull++;
				else askedClean++;
				log.add(full ? "schermo: refresh completo" : "schermo: pulizia senza lampo");
				EpdController.enablePost(page, 1);
				EpdController.setViewDefaultUpdateMode(page, mode);
				EpdController.setViewDefaultUpdateMode(over, mode);
				if (full) EpdController.repaintEveryThing(mode);
				else EpdController.invalidate(page, mode);
				page.invalidate();
			});
			main.removeCallbacks(tidyOver);
			main.postDelayed(tidyOver, rest);
		});
	}

	/** The sheet moved with its view alone in a fast mode. */
	private boolean movedCalm;

	private final Runnable tidyOver = this::tidyOver;

	private void tidyOver() {
		tidyUntil = 0;
		// It moves again: the next stop puts things back.
		if (moving) return;
		quietScreen();
		if (movedCalm) {
			// Moving drops the greys: the sheet at rest is shown once more, in the pen's own mode.
			movedCalm = false;
			askedPage++;
			page.invalidate();
		}
		apply();
	}

	/** The page's own changes come without the slow, flashing full refresh. */
	private void quietScreen() {
		guard("screen", () -> {
			if (home) {
				// The list of sheets is an ordinary page.
				EpdController.resetViewUpdateMode(page);
				EpdController.resetViewUpdateMode(over);
				if (page.getRootView() != page) EpdController.resetViewUpdateMode(page.getRootView());
				EpdController.enablePost(page, 1);
				return;
			}
			EpdController.setViewDefaultUpdateMode(page, UpdateMode.HAND_WRITING_REPAINT_MODE);
			EpdController.setViewDefaultUpdateMode(over, UpdateMode.HAND_WRITING_REPAINT_MODE);
			// Our pencil's layer has a surface of its own: it may follow the window's mode, not the view's.
			if (layer != null) EpdController.setViewDefaultUpdateMode(layer, UpdateMode.HAND_WRITING_REPAINT_MODE);
			if (page.getRootView() != page) EpdController.setViewDefaultUpdateMode(page.getRootView(), UpdateMode.HAND_WRITING_REPAINT_MODE);
			EpdController.enablePost(page, 1);
		});
	}

	boolean works() {
		return boox;
	}

	boolean drawing() {
		return live;
	}

	int method() {
		return way;
	}

	int pencilWay() {
		return boox ? pencilWay : PencilLayer.NONE;
	}

	void setPencilWay(int next) {
		if (!boox || layer == null || next == pencilWay) return;
		context.getSharedPreferences("ink", 0).edit().putInt("pencil", next).apply();
		log.add("matita: modo " + pencilWay + " -> " + next);
		pencilWay = next;
		off();
		apply();
	}

	/** A saved stroke as it was drawn live, for the page. Not on the main thread. */
	String draw(String json) {
		return pencilWay() != PencilLayer.NONE && json.contains("\"pen\":\"pencil\"") ? layer.draw(json) : pencil.draw(json);
	}

	/** Does our pencil draw with what the page asks for now? */
	private boolean own() {
		return pencilWay() != PencilLayer.NONE && state != null && "pencil".equals(state.optString("pen"));
	}

	/** The page draws the strokes our layer holds, then the layer gives way. Never with a stroke the page lacks. */
	private void handOver() {
		main.removeCallbacks(handOverLater);
		if (!ownOn) return;
		if (penDown) {
			main.postDelayed(handOverLater, 80);
			return;
		}
		int had = layer.strokes;
		showPage.run();
		shown(400, () -> {
			if (!ownOn) return;
			if (penDown || layer.strokes != had) {
				main.removeCallbacks(handOverLater);
				main.postDelayed(handOverLater, 80);
				return;
			}
			layer.clear();
		});
	}

	private final Runnable handOverLater = this::handOver;

	/** Another way of doing the fast ink; kept for the next start only when the person chose it. */
	void setMethod(int next, boolean chosen) {
		if (!boox) return;
		if (chosen) context.getSharedPreferences("ink", 0).edit().putInt("method", next).apply();
		if (next == way) return;
		log.add("metodo " + way + " -> " + next + (chosen ? ", scelto a mano" : ", perché il Boox non disegnava"));
		off();
		guard("way", () -> {
			if (helper != null) helper.closeRawDrawing();
			helper = null;
			session = false;
		});
		way = next;
		missedInRow = 0;
		apply();
	}

	/** Why the page, and not the firmware, draws now. */
	private String why() {
		if (!boox) return "non è un Boox";
		if (way == 0) return "inchiostro veloce spento";
		if (state == null || !state.optBoolean("on")) return "la pagina non lo chiede: " + (state == null ? "avvio" : state.optString("why", "?"));
		if (moving) return "il foglio si muoveva";
		if (asleep) return "app in pausa";
		return "in attesa di ripartire";
	}

	/** What was measured, what it probably means, and the last events. */
	String report() {
		StringBuilder b = new StringBuilder();
		b.append("Dispositivo: ").append(android.os.Build.MODEL).append(", Android ").append(android.os.Build.VERSION.RELEASE).append(", ").append(android.os.Build.DISPLAY);
		b.append("\nMetodo in uso: ").append(way == 0 ? "spento (disegna la pagina)" : way == 1 ? "1 (Boox, lettore completo)" : "2 (Boox, solo firmware)").append(live ? ", acceso ora" : ", non acceso ora: " + why());
		b.append("\n\nTRATTI\nPenna appoggiata sul foglio: ").append(seen).append("\nDisegnati dal Boox: ").append(raw).append("\nDisegnati dalla pagina: ").append(byPage + missed).append(" (di cui non presi dal Boox: ").append(missed).append(")\nRicevuti solo dal Boox: ").append(replayed).append("\nTocchi della penna su pulsanti o con altri strumenti: ").append(taps);
		if (layer != null) b.append("\n\nLA NOSTRA MATITA\nTratti: ").append(ownStrokes).append('\n').append(layer.report());
		b.append("\n\nASPETTO DEI TRATTI SALVATI\n").append(pencil.report());
		b.append("\n\nMANO\nImpostazione: ").append(hand == HandGuard.AUTO ? "automatica" : hand == HandGuard.PEN_ONLY ? "sul foglio solo la penna" : "le dita sempre attive");
		b.append("\nTocchi della mano ignorati: ").append(hands).append(" (di cui mentre la penna scriveva: ").append(handsWriting).append(")");
		b.append("\nTratti interrotti da Android: ").append(cuts).append(", completati con i punti del Boox: ").append(saved);
		if (guard != null) b.append("\nSchermo reso sordo alle dita: ").append(guard.closed).append(" volte, tempo ").append(guard.times).append(guard.failed() ? ", NON RIUSCITO" : "");
		b.append("\n\nTEMPI\nRisposta del Boox alla penna: ").append(answer);
		b.append("\nRitardo delle posizioni della penna: ").append(late);
		b.append("\nArresti mentre la penna si muove: ").append(halts);
		b.append("\n\nCOMANDI ALLO SCHERMO\nModo: ").append(panel == PANEL_CALM ? "tranquillo" : "turbo").append("\nModo del Boox per questa app: ").append(boxMode()).append("\nRefresh completi: ").append(askedFull).append(", pulizie: ").append(askedClean).append(", entrate e uscite dal turbo: ").append(askedFast).append(", foglio rimostrato dopo uno spostamento: ").append(askedPage).append(", fermo senza rimostrarlo: ").append(rests);
		b.append("\n\nSCHERMO\nInchiostro veloce acceso: ").append(opened).append(" volte (di cui per una barra comparsa o sparita: ").append(shownForBars).append(")\nPagina mostrata dopo un pulsante: ").append(shown).append("\nPagina mostrata per un tratto non preso: ").append(shownForMissed).append("\nPagina mostrata perché il foglio si muoveva: ").append(shownForMove).append("\nPassaggi a schermo rapido e ritorno: ").append(quick).append("\nInchiostro ripreso senza riaprirlo: ").append(resumed).append(", schermo lasciato ai pulsanti: ").append(yields).append("\nPulizia da sola: ").append(cleaning == CLEAN_NEVER ? "mai" : cleaning == CLEAN_IDLE ? "quando non tocchi lo schermo" : "dopo ogni spostamento").append("\nPulizie dello schermo: leggere ").append(tidied).append(", complete ").append(tidiedFull);
		b.append("\n\nPOSSIBILI CAUSE");
		int causes = b.length();
		if (boox && way > 0 && seen - ownStrokes > 3 && raw == 0) b.append("\n- Il Boox non ha disegnato nessun tratto: li disegna la pagina, più lenta.");
		if (boox && way == 0) b.append("\n- L'inchiostro veloce è spento.");
		if (raw > 0 && missed * 10 > raw) b.append("\n- Il Boox salta più di un tratto su dieci: quelli compaiono in ritardo.");
		if (raw > 0 && byPage * 5 > raw) b.append("\n- Molti tratti iniziano mentre l'inchiostro veloce è spento: vedi il motivo negli eventi.");
		if (late.count() > 0 && late.share(0.95) > 25) b.append("\n- Le posizioni della penna arrivano tardi all'app: il tablet o la pagina sono occupati.");
		if (halts.count() > 0 && halts.share(0.99) > 40) b.append("\n- Le posizioni della penna si fermano mentre scrivi: tratto a scatti.");
		if (cuts > 0) b.append("\n- La mano ha interrotto dei tratti: prova \"Sul foglio solo la penna\".");
		if (!error.isEmpty()) b.append("\n- Errori del Boox: ").append(error);
		if (b.length() == causes) b.append("\n- Nessuna trovata in queste misure.");
		return b.append("\n\n").append(strokes.report()).toString();
	}

	/** What the page asks for (ink-bridge.ts). */
	void set(String json) {
		if (!boox) return;
		try {
			state = new JSONObject(json);
		} catch (org.json.JSONException e) {
			state = null;
		}
		boolean atHome = state == null || state.optBoolean("home");
		if (atHome != home) {
			home = atHome;
			// Another page altogether: nothing of the last one may stay on the panel.
			if (home && layer != null) layer.away();
			if (home) tidy(false);
			else if (tidyUntil == 0) quietScreen();
		}
		apply();
	}

	private boolean wanted() {
		return (way > 0 || own()) && state != null && state.optBoolean("on") && !asleep && !moving;
	}

	/** Never while the pen writes: the firmware would lose the stroke it is on. */
	private final Runnable applyLater = this::apply;

	private void apply() {
		main.removeCallbacks(applyLater);
		if (penDown) {
			main.postDelayed(applyLater, 60);
			return;
		}
		if (!wanted()) {
			live = false;
			if (on) shown(200, () -> {
				if (!wanted()) off();
			});
			deafen();
			return;
		}
		long wait = tidyUntil - SystemClock.uptimeMillis();
		if (wait > 0) {
			main.postDelayed(applyLater, wait + 10);
			return;
		}
		List<Rect> area = new ArrayList<>();
		List<Rect> out = new ArrayList<>();
		try {
			area.add(rect(state.getJSONArray("area")));
			JSONArray bars = state.optJSONArray("out");
			for (int i = 0; bars != null && i < bars.length(); i++) out.add(rect(bars.getJSONArray(i)));
		} catch (org.json.JSONException e) {
			off();
			return;
		}
		// The SDK ignores an empty list, and would keep the one before.
		if (out.isEmpty()) out.add(new Rect(0, 0, 1, 1));
		if (on && ownOn && !own()) {
			// Another pen: the page draws the pencil's strokes before the layer goes.
			live = false;
			showPage.run();
			shown(300, () -> {
				if (ownOn && !own()) off();
				apply();
			});
			return;
		}
		if (on && !ownOn && own()) off();
		if (own()) {
			layer.arm(pencilWay, (float) state.optDouble("width", 3), state.optString("color"), state.optBoolean("even"), out);
			if (!on) {
				opened++;
				log.add("matita nostra pronta, modo " + pencilWay + ": " + state);
			}
			on = ownOn = live = true;
			setFast(true);
			openArea = area;
			openOut = out;
			deafen();
			return;
		}
		// (The pencil's layer stays, empty: taking it away and bringing it back showed the whole sheet again at each change of pen.)
		// The firmware needs the panel in its ordinary state.
		setFast(false);
		String pen = state.optString("pen") + "|" + state.optString("color") + "|" + state.optDouble("width", 3);
		boolean open = on && openWay == way && area.equals(openArea);
		if (open && out.equals(openOut)) {
			// Another pen or width: no need to stop, which would show the page.
			if (!pen.equals(openPen)) guard("pen", this::setPen);
			openPen = pen;
			if (!live) {
				main.removeCallbacks(again);
				main.postDelayed(again, SHOW_MS);
			}
			return;
		}
		if (open && within(out, openOut) && SystemClock.uptimeMillis() - lastPen < CALM_MS) {
			// A bar went away while writing: its place can wait.
			if (!pen.equals(openPen)) guard("pen", this::setPen);
			openPen = pen;
			main.postDelayed(applyLater, CALM_MS);
			return;
		}
		if (!on && session && openWay == way && area.equals(openArea) && out.equals(openOut)) {
			// It only rested (a menu, a sheet that moved): nothing to open again.
			guard("rest", () -> {
				setPen();
				helper.setRawDrawingEnabled(true);
				helper.setRawDrawingRenderEnabled(true);
				helper.setPenUpRefreshEnabled(false);
				on = live = true;
				openPen = pen;
				resumed++;
				log.add("inchiostro veloce ripreso");
			});
			deafen();
			return;
		}
		if (open) shownForBars++;
		String cause = !on ? "" : open ? ", è cambiata una barra" : ", è cambiata l'area";
		guard("on", () -> {
			if (helper == null) helper = way == 2 ? TouchHelper.create(over, TouchHelper.FEATURE_SF_TOUCH_RENDER, callback) : TouchHelper.create(over, callback);
			helper.setRawDrawingEnabled(false);
			helper.closeRawDrawing();
			helper.setStrokeWidth((float) state.optDouble("width", 3));
			helper.setLimitRect(area).setExcludeRect(out).openRawDrawing();
			// Opening sets the pen back to the ready-made one.
			setPen();
			helper.setRawDrawingEnabled(true);
			helper.setRawDrawingRenderEnabled(true);
			// After enabling, as in the pencil test, where nothing changed when the pen lifted.
			helper.setPenUpRefreshEnabled(false);
			EpdController.enablePost(over, 1);
			on = true;
			live = true;
			session = true;
			openArea = area;
			openOut = out;
			openWay = way;
			openPen = pen;
			opened++;
			log.add("inchiostro veloce acceso" + cause + ": " + state);
		});
		deafen();
	}

	private void setPen() {
		helper.setStrokeStyle(style(state.optString("pen")));
		helper.setStrokeColor(color(state.optString("color")));
		helper.setStrokeWidth((float) state.optDouble("width", 3));
	}

	/** Each part lies in one of the others. */
	private static boolean within(List<Rect> parts, List<Rect> others) {
		for (Rect p : parts) {
			boolean in = false;
			for (Rect o : others) in |= o.contains(p);
			if (!in) return false;
		}
		return true;
	}

	/** On the sheet as the page last told it, not on what lies over it. */
	private boolean sheetAt(float x, float y) {
		if (state == null || !state.optBoolean("on") || openArea.isEmpty()) return false;
		for (Rect o : openOut) if (o.contains((int) x, (int) y)) return false;
		return openArea.get(0).contains((int) x, (int) y);
	}

	// ---- the hand

	int hand() {
		return hand;
	}

	void setHand(int next) {
		if (!boox || next == hand) return;
		hand = next;
		context.getSharedPreferences("ink", 0).edit().putInt("hand", next).apply();
		log.add("mano: impostazione " + next);
		deafen();
	}

	private final Runnable penRests = this::deafen;

	/** The touch panel hears nothing over the sheet while the pen is in use, or always. */
	private void deafen() {
		if (guard == null) return;
		main.removeCallbacks(penRests);
		long rested = SystemClock.uptimeMillis() - lastPen;
		boolean writing = penDown || rested < HandGuard.REST;
		boolean want = !asleep && state != null && state.optBoolean("on") && !openArea.isEmpty()
				&& (hand == HandGuard.PEN_ONLY || hand == HandGuard.AUTO && writing && !moving);
		if (!want) {
			guard.deaf(null, null);
			return;
		}
		int[] at = new int[2];
		page.getLocationOnScreen(at);
		Rect area = new Rect(openArea.get(0));
		area.offset(at[0], at[1]);
		Rect[] out = new Rect[openOut.size()];
		for (int i = 0; i < out.length; i++) {
			out[i] = new Rect(openOut.get(i));
			out[i].offset(at[0], at[1]);
		}
		guard.deaf(area, out);
		if (hand == HandGuard.AUTO) main.postDelayed(penRests, penDown ? HandGuard.REST : HandGuard.REST - rested + 10);
	}

	private long deafenedAt = -100000;

	/** At the pen's first sign, not at each of its many. */
	private void deafenSoon() {
		long now = SystemClock.uptimeMillis();
		if (now - deafenedAt < 300) return;
		deafenedAt = now;
		deafen();
	}

	/** Is this touch the writing hand? Then the page never hears of its gesture. */
	private boolean isHand(MotionEvent e, long now) {
		if (penDown) return true;
		if (!sheetAt(e.getX(), e.getY())) return false;
		if (hand == HandGuard.PEN_ONLY) return true;
		return hand == HandGuard.AUTO && (now - lastPen < HAND_MS || guard.justOpened(now) && now - lastPen < 3000);
	}

	// ---- the sheet moves

	/** The page moves the sheet (a finger, a button): it must be seen, and fast. */
	void moved() {
		if (!boox || asleep || penDown && onSheet) return;
		movedAt = SystemClock.uptimeMillis();
		main.removeCallbacks(stopped);
		main.postDelayed(stopped, REST_MS);
		if (moving) return;
		moving = true;
		if (on) shownForMove++;
		live = false;
		shown(120, () -> {
			if (!moving) return;
			off();
			setFast(true);
			calmMove();
		});
	}

	/** The sheet's own view follows the finger; the rest of the panel keeps its state. */
	private void calmMove() {
		if (panel != PANEL_CALM || movedCalm) return;
		movedCalm = true;
		guard("calm move", () -> EpdController.setViewDefaultUpdateMode(page, UpdateMode.ANIMATION_QUALITY));
	}

	int panel() {
		return panel;
	}

	/** Turbo is only a short test: it drives the whole panel, so it ends by itself and is never kept. */
	private static final long TURBO_MS = 2 * 60_000;
	private final Runnable calmAgain = () -> setPanel(PANEL_CALM);

	void setPanel(int next) {
		if (!boox || next == panel) return;
		setFast(false);
		panel = next;
		main.removeCallbacks(calmAgain);
		if (next != PANEL_CALM) main.postDelayed(calmAgain, TURBO_MS);
		log.add("schermo: impostazione " + (next == PANEL_CALM ? "tranquillo" : "turbo"));
	}

	/**
	 * The sheet came to rest and is about to be drawn sharp (the page says so first). That one picture
	 * is shown in the pen's own mode, greys included; before, the whole sheet was shown once more
	 * later, which was seen as a refresh after every move.
	 */
	void rested() {
		if (!moving || asleep) return;
		if (cleaning == CLEAN_MOVES || panel != PANEL_CALM) return;
		main.removeCallbacks(stopped);
		moving = false;
		movedCalm = false;
		rests++;
		strokes.moved(SystemClock.uptimeMillis());
		stain();
		quietScreen();
		tidyUntil = SystemClock.uptimeMillis() + SETTLE_MS;
		main.removeCallbacks(tidyOver);
		main.postDelayed(tidyOver, SETTLE_MS);
	}

	private int rests;

	private final Runnable stopped = this::stopped;

	private void stopped() {
		main.removeCallbacks(stopped);
		if (!moving) return;
		moving = false;
		strokes.moved(SystemClock.uptimeMillis());
		stain();
		if (cleaning == CLEAN_MOVES) {
			tidy(false);
			return;
		}
		if (!own()) setFast(false);
		// No refresh of its own: the sheet's last picture shows, then the pen is ready again.
		tidyUntil = SystemClock.uptimeMillis() + SETTLE_MS;
		main.removeCallbacks(tidyOver);
		main.postDelayed(tidyOver, SETTLE_MS);
	}

	/** The tablet's own refresh mode for this app (E Ink Center): it wins over what the app asks. */
	private String boxMode() {
		if (!OnyxInk.isBoox()) return "non è un Boox";
		try {
			return String.valueOf(EpdController.getAppScopeRefreshMode());
		} catch (Throwable e) {
			return "non si legge";
		}
	}

	int cleaning() {
		return cleaning;
	}

	void setCleaning(int next) {
		if (!boox || next == cleaning) return;
		cleaning = next;
		context.getSharedPreferences("ink", 0).edit().putInt("cleaning", next).apply();
		log.add("pulizia da sola: impostazione " + next);
	}

	private void stain() {
		stained = true;
		idleSoon();
	}

	/** Somebody is at work: the clean-up waits for a longer rest. */
	private void idleSoon() {
		if (!stained || cleaning != CLEAN_IDLE) return;
		main.removeCallbacks(idle);
		main.postDelayed(idle, IDLE_MS);
	}

	private final Runnable idle = () -> {
		if (!stained || asleep || home || moving || penDown || tidyUntil > 0 || cleaning != CLEAN_IDLE) return;
		log.add("pulizia leggera: nessuno tocca lo schermo");
		tidy(false);
	};

	/** One full refresh, asked for by the person: it takes away what is left of old ink. */
	void clean() {
		if (!boox) return;
		log.add("pulizia dello schermo chiesta a mano");
		main.removeCallbacks(again);
		tidy(true);
	}

	private void off() {
		live = false;
		if (!on) return;
		on = false;
		if (ownOn) {
			ownOn = false;
			ownStroke = false;
			layer.clear();
			return;
		}
		log.add("inchiostro veloce spento" + (moving ? ": il foglio si muove" : asleep ? ": app in pausa" : ""));
		guard("off", () -> {
			helper.setRawDrawingEnabled(false);
			// Opening it again is slow and shows: on the same sheet it only rests.
			if (home || asleep) {
				helper.closeRawDrawing();
				session = false;
			}
			// A button just had the page shown, and nothing was written since: once is enough.
			if (shownAt > penDownAt && SystemClock.uptimeMillis() - shownAt < 1500) return;
			over.invalidate();
			page.invalidate();
		});
	}

	/** When the whole page was last shown again after a button. */
	private long shownAt;

	/**
	 * The pen or a finger is on a bar: the firmware lets the panel go now, not after the button did its
	 * work, so the button shows at once that it was pressed.
	 */
	private void giveWay() {
		if (!on || ownOn || tidyUntil > 0 || moving) return;
		main.removeCallbacks(again);
		main.postDelayed(again, SHOW_MS * 2);
		if (!live) return;
		live = false;
		yields++;
		showPage.run();
		shown(120, () -> {
			if (!on || live || ownOn) return;
			guard("give way", () -> helper.setRawDrawingEnabled(false));
		});
	}

	private static int style(String pen) {
		switch (pen) {
			case "pencil":
				return TouchHelper.STROKE_STYLE_CHARCOAL_V2;
			case "ballpoint":
				return TouchHelper.STROKE_STYLE_PENCIL;
			case "marker":
				return TouchHelper.STROKE_STYLE_MARKER;
			default:
				return TouchHelper.STROKE_STYLE_FOUNTAIN;
		}
	}

	private static int color(String c) {
		try {
			return Color.parseColor(c);
		} catch (RuntimeException e) {
			return Color.BLACK;
		}
	}

	private static Rect rect(JSONArray a) throws org.json.JSONException {
		return new Rect(a.getInt(0), a.getInt(1), a.getInt(2), a.getInt(3));
	}

	/** Shows the page as it is now, and goes on with the fast ink after. */
	void refresh() {
		// (A refresh of the panel under way shows the page anyway.)
		if (!on || tidyUntil > 0) return;
		main.removeCallbacks(refreshLater);
		if (penDown && onSheet) {
			// Not under a stroke: once the pen lifts.
			main.postDelayed(refreshLater, 80);
			return;
		}
		shown++;
		strokes.button(SystemClock.uptimeMillis());
		if (ownOn) {
			handOver();
			return;
		}
		log.add("pagina mostrata dopo un pulsante");
		stain();
		live = false;
		main.removeCallbacks(again);
		shown(300, () -> {
			if (!on || live) return;
			guard("show", () -> helper.setRawDrawingEnabled(false));
			page.invalidate();
			shownAt = SystemClock.uptimeMillis();
			main.removeCallbacks(again);
			main.postDelayed(again, SHOW_MS);
		});
	}

	private final Runnable refreshLater = this::refresh;
	private final Runnable again = this::goOn;

	/** Never under a pen that writes: the firmware does not draw a stroke begun before. */
	private void goOn() {
		main.removeCallbacks(again);
		if (!on || live) return;
		if (penDown || aimedAt > 0) {
			main.postDelayed(again, 60);
			return;
		}
		guard("again", () -> {
			helper.setRawDrawingEnabled(true);
			helper.setRawDrawingRenderEnabled(true);
			helper.setPenUpRefreshEnabled(false);
			live = true;
		});
	}

	private static boolean isPen(MotionEvent e) {
		int type = e.getToolType(0);
		return type == MotionEvent.TOOL_TYPE_STYLUS || type == MotionEvent.TOOL_TYPE_ERASER;
	}

	/** The pen comes near: the fast ink is ready before it touches. */
	void onHover(MotionEvent e) {
		if (!boox || !isPen(e)) return;
		lastPen = SystemClock.uptimeMillis();
		idleSoon();
		if (e.getActionMasked() == MotionEvent.ACTION_HOVER_EXIT || !barAt(e.getX(), e.getY())) aimedAt = 0;
		else if (aimedAt == 0) aimedAt = lastPen;
		else if (lastPen - aimedAt > AIM_MS) giveWay();
		if (tidyUntil > 0 && tidyUntil - lastPen < FULL_MS / 2 && e.getActionMasked() != MotionEvent.ACTION_HOVER_EXIT) {
			// Nearly over, and the pen is here: it comes first.
			main.removeCallbacks(tidyOver);
			tidyOver.run();
		}
		if (moving) {
			if (e.getActionMasked() != MotionEvent.ACTION_HOVER_EXIT && lastPen - movedAt > 250) stopped();
		} else deafenSoon();
		if (ownOn && live && e.getActionMasked() != MotionEvent.ACTION_HOVER_EXIT && sheetAt(e.getX(), e.getY())) {
			setFast(true);
			layer.warm(e.getX(), e.getY());
		}
	}

	/** Every touch on its way to the page; true: the page must not get it. */
	boolean onTouch(MotionEvent e) {
		int action = e.getActionMasked();
		long now = SystemClock.uptimeMillis();
		if (pretending && !isPen(e) && e.isFromSource(InputDevice.SOURCE_STYLUS)) {
			// The emulator's pen does not say that it is one.
			float[] at = { e.getX(), e.getY(), 0.5f, 0, 0 };
			MotionEvent pen = event(e.getDownTime(), e.getEventTime(), action, at);
			page.dispatchTouchEvent(pen);
			pen.recycle();
			return true;
		}
		idleSoon();
		if (action == MotionEvent.ACTION_DOWN && boox && barAt(e.getX(), e.getY())) giveWay();
		if (isPen(e)) {
			lastPen = now;
			if (!replaying && cut) {
				if (action != MotionEvent.ACTION_DOWN) return true;
				finishCut(null);
			}
			if (!replaying && action == MotionEvent.ACTION_CANCEL && penDown && onSheet && live) {
				cuts++;
				log.add("Android ha interrotto il tratto" + (reading ? ": lo completa il Boox" : ""));
				if (reading) {
					cut = true;
					main.postDelayed(lost, LOST_MS);
					return true;
				}
			}
			if (action != MotionEvent.ACTION_CANCEL) {
				lastX = e.getX();
				lastY = e.getY();
			}
			if (!replaying && action == MotionEvent.ACTION_MOVE) {
				late.add(now - e.getEventTime());
				int halt = strokes.position(now, e.getEventTime());
				if (lastMove > 0) halts.add(halt);
				if (halt > StrokeLog.HALT) log.add("arresto di " + halt + " ms durante un tratto");
				lastMove = now;
			}
			if (action == MotionEvent.ACTION_DOWN) {
				cutDownAt = e.getDownTime();
				if (!replaying) {
					presses++;
					if (moving) stopped();
					// A stroke too wide for the firmware is still one on the sheet.
					onSheet = sheetAt(e.getX(), e.getY()) || state != null && state.optBoolean("wide");
				}
				penStarts();
				deafenSoon();
				if (!replaying && !onSheet) {
					// A button, or a tool that is no pen: nothing for the firmware to draw.
					strokes.finish();
					taps++;
				} else if (!replaying) {
					seen++;
					penDownAt = now;
					lastMove = 0;
					if (!live) byPage++;
					strokes.press(now, live ? null : why());
					if (ownOn && live) startOwn(e);
					else if (live) main.postDelayed(() -> checkDrawn(now), MISSED_MS);
				}
			}
			if (ownStroke) layer.pen(e);
			if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
				penEnds();
				// The page dropped the stroke: it must go from the layer too.
				if (ownStroke && action == MotionEvent.ACTION_CANCEL) handOver();
				ownStroke = false;
			}
			return false;
		}
		if (!boox) return false;
		if (action == MotionEvent.ACTION_DOWN) {
			dropped = isHand(e, now);
			if (dropped) {
				hands++;
				if (penDown) handsWriting++;
			}
			log.add("dito " + (dropped ? "ignorato (mano)" : "passato alla pagina") + ", grande " + Math.round(e.getTouchMajor()) + " px, " + (penDown ? "penna appoggiata" : "penna usata " + Math.min(99999, now - lastPen) + " ms fa"));
		}
		return dropped;
	}

	private void startOwn(MotionEvent e) {
		int rubs = MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_SECONDARY;
		if (e.getToolType(0) == MotionEvent.TOOL_TYPE_ERASER || (e.getButtonState() & rubs) != 0) {
			// Rubbing out happens on the page: it must be seen.
			showPage.run();
			stain();
			shown(150, layer::clear);
			return;
		}
		ownStroke = true;
		ownStrokes++;
		strokes.own();
		setFast(true);
		page.requestUnbufferedDispatch(e);
	}

	// ---- a stroke Android took away

	private final Runnable lost = () -> finishCut(null);

	/** The firmware's points go to the page in place of Android's. */
	private void feed(int action, float[] p) {
		MotionEvent e = event(cutDownAt, SystemClock.uptimeMillis(), action, p);
		replaying = true;
		page.dispatchTouchEvent(e);
		replaying = false;
		e.recycle();
	}

	private void finishCut(float[] last) {
		main.removeCallbacks(lost);
		if (!cut) return;
		cut = false;
		if (last != null) saved++;
		feed(MotionEvent.ACTION_UP, last != null ? last : new float[] { lastX, lastY, 0.5f, 0, 0 });
	}

	/** The page got a pen press: did the firmware too? If not the page must show the stroke itself. */
	private void checkDrawn(long at) {
		if (!live || Math.abs(rawAt - at) < 400) {
			missedInRow = 0;
			return;
		}
		missed++;
		strokes.missed();
		missedInRow++;
		shownForMissed++;
		live = false;
		showPage.run();
		guard("missed", () -> helper.setRawDrawingEnabled(false));
		page.invalidate();
		main.removeCallbacks(again);
		main.postDelayed(again, SHOW_MS);
		if (missedInRow >= 4) main.postDelayed(() -> {
			if (!penDown) setMethod(way == 1 ? 2 : 0, false);
		}, 700);
	}

	private void penStarts() {
		main.removeCallbacks(strokeOver);
		penDown = true;
	}

	private void penEnds() {
		// The other reader, and the check for a missed stroke, may still have a word on it.
		main.removeCallbacks(strokeOver);
		main.postDelayed(strokeOver, MISSED_MS + 60);
		penDown = false;
	}

	/**
	 * The panel's fastest state: while the sheet moves, and as long as our own pencil is in hand.
	 * Going in and out is what the eye sees as a refresh, so menus and buttons stay in it (they are
	 * black on white), and leaving it asks for no repaint: that comes later, when nobody is at work.
	 */
	private void setFast(boolean want) {
		if (want && panel == PANEL_CALM || fast == want) return;
		askedFast++;
		fast = want;
		if (want) quick++;
		else stain();
		log.add(want ? "schermo rapido" : "schermo normale");
		if (!OnyxInk.isBoox()) return;
		guard("scheme", () -> EpdController.setDisplayScheme(want ? EpdController.SCHEME_SCRIBBLE : EpdController.SCHEME_NORMAL));
		guard("turbo", () -> EpdController.setEpdTurbo(want ? 100 : 0));
		guard("fast " + want, () -> {
			if (want) EpdController.applyTransientUpdate(UpdateMode.ANIMATION_X);
			else EpdController.clearTransientUpdate(false);
		});
	}

	/** One of the bars over the sheet, as the page last told. */
	private boolean barAt(float x, float y) {
		if (!on) return false;
		for (Rect o : openOut) if (o.width() > 1 && o.contains((int) x, (int) y)) return true;
		return false;
	}

	void sleep(boolean yes) {
		if (asleep == yes) return;
		asleep = yes;
		if (yes) {
			finishCut(null);
			penDown = false;
			moving = false;
			movedCalm = false;
			tidyUntil = 0;
			main.removeCallbacksAndMessages(null);
			setFast(false);
			panel = PANEL_CALM;
			off();
			deafen();
		} else if (boox) {
			quietScreen();
			apply();
		}
	}

	void close() {
		main.removeCallbacksAndMessages(null);
		penDown = false;
		setFast(false);
		off();
		if (layer != null) layer.release();
		if (guard != null) guard.close();
	}

	private void add(TouchPoint p) {
		if (p != null) stroke.add(new float[] { p.x, p.y, Math.min(1, p.pressure / maxPressure), p.tiltX, p.tiltY, p.timestamp % 10_000_000 });
	}

	/**
	 * On some models the firmware keeps the pen for itself while it draws. When the page got no
	 * press for a stroke the firmware read, the stroke is handed to it as if Android had sent it.
	 */
	private void replayIfUnseen(List<float[]> points, int before) {
		if (presses != before || points.size() < 2) return;
		replayed++;
		replaying = true;
		long t0 = SystemClock.uptimeMillis() - points.size() * 4L;
		for (int i = 0; i < points.size(); i++) {
			int action = i == 0 ? MotionEvent.ACTION_DOWN : i == points.size() - 1 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
			MotionEvent e = event(t0, t0 + i * 4L, action, points.get(i));
			page.dispatchTouchEvent(e);
			e.recycle();
		}
		replaying = false;
	}

	private static MotionEvent event(long down, long when, int action, float[] p) {
		MotionEvent.PointerProperties who = new MotionEvent.PointerProperties();
		who.id = 0;
		who.toolType = MotionEvent.TOOL_TYPE_STYLUS;
		MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
		at.x = p[0];
		at.y = p[1];
		at.pressure = p[2];
		at.size = 0.01f;
		double tx = Math.tan(Math.toRadians(p[3]));
		double ty = Math.tan(Math.toRadians(p[4]));
		at.setAxisValue(MotionEvent.AXIS_TILT, (float) Math.atan(Math.hypot(tx, ty)));
		at.orientation = (float) Math.atan2(tx, -ty);
		return MotionEvent.obtain(down, when, action, 1, new MotionEvent.PointerProperties[] { who }, new MotionEvent.PointerCoords[] { at }, 0, 0, 1, 1, 0, 0, InputDevice.SOURCE_STYLUS, 0);
	}

	/** From the SDK's own thread: everything is passed to the main one, in order. */
	private final RawInputCallback callback = new RawInputCallback() {
		@Override
		public void onBeginRawDrawing(boolean shortcut, TouchPoint p) {
			pencil.expect();
			TouchPoint copy = p == null ? null : new TouchPoint(p);
			main.post(() -> {
				raw++;
				rawAt = SystemClock.uptimeMillis();
				strokes.firmware(rawAt);
				if (penDown && rawAt - penDownAt < 1000) answer.add(rawAt - penDownAt);
				stroke.clear();
				reading = true;
				pressesAtStart = penDown ? presses - 1 : presses;
				penStarts();
				add(copy);
			});
		}

		@Override
		public void onRawDrawingTouchPointMoveReceived(TouchPoint p) {
			TouchPoint copy = p == null ? null : new TouchPoint(p);
			main.post(() -> {
				add(copy);
				if (!cut || stroke.isEmpty()) return;
				lastPen = SystemClock.uptimeMillis();
				main.removeCallbacks(lost);
				main.postDelayed(lost, LOST_MS);
				feed(MotionEvent.ACTION_MOVE, stroke.get(stroke.size() - 1));
			});
		}

		@Override
		public void onEndRawDrawing(boolean outside, TouchPoint p) {
			TouchPoint copy = p == null ? null : new TouchPoint(p);
			main.post(() -> {
				add(copy);
				reading = false;
				List<float[]> points = new ArrayList<>(stroke);
				pencil.read(points);
				if (cut) finishCut(points.isEmpty() ? null : points.get(points.size() - 1));
				penEnds();
				int before = pressesAtStart;
				// Android's own events may still be on their way.
				main.postDelayed(() -> replayIfUnseen(points, before), 80);
			});
		}

		@Override
		public void onRawDrawingTouchPointListReceived(TouchPointList list) {}

		@Override
		public void onBeginRawErasing(boolean shortcut, TouchPoint p) {}

		@Override
		public void onEndRawErasing(boolean outside, TouchPoint p) {}

		@Override
		public void onRawErasingTouchPointMoveReceived(TouchPoint p) {}

		@Override
		public void onRawErasingTouchPointListReceived(TouchPointList list) {}
	};

	private interface Call {
		void run() throws Throwable;
	}

	private void guard(String what, Call call) {
		try {
			call.run();
		} catch (Throwable t) {
			Log.w(PaperActivity.TAG, what, t);
			String line = what + ": " + t.getClass().getSimpleName() + " " + t.getMessage();
			log.add("errore " + line);
			if (!error.contains(line) && error.length() < 400) error += line + "; ";
		}
	}
}
