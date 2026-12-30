package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Process;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * The page. All drawing happens on one thread of its own, fed with pen points; when drawing falls
 * behind, the waiting points are drawn together, so the lag never builds up.
 */
final class PageView extends SurfaceView implements SurfaceHolder.Callback, OnyxInk.Listener {
	/** We draw the live stroke ourselves: what is under the pen is the final stroke. */
	static final int OURS = 0;
	/** The Boox draws the live stroke; the saved one is drawn with Onyx's charcoal. */
	static final int BOOX = 1;
	/** The Boox draws the live stroke; the saved one is our pencil. */
	static final int MIXED = 2;

	/** A post needs this long to reach the panel before the firmware may draw again. */
	private static final long SETTLE_MS = 500;
	/** After this rest the page takes the place of the fast ink (they are the same picture). */
	private static final long REST_MS = 700;
	/** Screen K: how often our page may follow the tip during a stroke. */
	private static final long FOLLOW_MS = 70;

	private final HandlerThread thread = new HandlerThread("page", Process.THREAD_PRIORITY_URGENT_DISPLAY);
	private final Handler page;
	private final Handler main = new Handler();
	private final OnyxInk onyx;
	private final float pxPerMm;

	// Only on the page thread.
	private PencilEngine engine;
	private Bitmap ours;
	private Bitmap charcoal;
	private Canvas charcoalCanvas;
	private int[] pixels = new int[0];
	private int[] before = new int[0];
	private final List<Stroke> strokes = new ArrayList<>();
	private Stroke current;
	private boolean currentLive;
	/** What the firmware's layer shows of this stroke and the page does not yet. */
	private Area onLayer = new Area();
	private final Runs runs = new Runs();
	private boolean collect;
	private long followed;
	private final Runnable reveal = this::reveal;
	private final FeedLog log = new FeedLog();
	private Paper paper = new Paper(0.5f, 1);
	private boolean mono = true;

	private final Object lock = new Object();
	private final ArrayList<float[]> waiting = new ArrayList<>();

	private volatile PencilSettings pencil = new PencilSettings();
	private volatile int mode = OURS;
	private volatile int screen = -1;
	private int opening;
	private boolean stylusSeen;
	private int activePointer = -1;

	// For Info.
	volatile float maxTilt;
	volatile float maxPressure;
	volatile int points;
	volatile int strokesFromBoox;
	private final long[][] times = new long[4][256];
	private final int[] timeCount = new int[4];

	PageView(Context context, boolean boox) {
		super(context);
		pxPerMm = Math.max(3, getResources().getDisplayMetrics().xdpi / 25.4f);
		thread.start();
		page = new Handler(thread.getLooper());
		onyx = boox ? new OnyxInk(context, this, this) : null;
		getHolder().addCallback(this);
	}

	boolean isBoox() {
		return onyx != null;
	}

	OnyxInk onyx() {
		return onyx;
	}

	float pxPerMm() {
		return pxPerMm;
	}

	int mode() {
		return mode;
	}

	void setPencil(PencilSettings s) {
		pencil = s.copy();
	}

	void setPaper(Paper p, boolean mono) {
		page.post(() -> {
			paper = p;
			this.mono = mono;
			if (engine == null) return;
			engine.setPaper(p);
			engine.setMono(mono);
			paint(0, 0, engine.width, engine.height);
			show(null);
		});
	}

	void setMode(int mode, int screen) {
		if (this.mode != mode || this.screen != screen) {
			forgetTimes();
			log.use(mode == OURS && screen < Texts.SCREENS.length ? Texts.SCREENS[screen] : Texts.MODES[mode]);
		}
		this.mode = mode;
		this.screen = screen;
		if (onyx == null) return;
		pause();
		onyx.setScreen(mode == OURS ? screen : 0);
		if (needsPen() && getWidth() > 0) {
			int turn = ++opening;
			showThen(() -> {
				// Something else came in between: a pause, or another mode.
				if (turn != opening || !isAttachedToWindow()) return;
				if (this.mode == OURS) onyx.setFast(OnyxInk.isFast(this.screen));
				if (this.mode == OURS && OnyxInk.isFed(this.screen)) onyx.startFeed(this.screen);
				boolean tip = this.mode != OURS || OnyxInk.isFollow(this.screen);
				if (tip || OnyxInk.isDirect(this.screen)) onyx.open(liveWidth(), tip);
			});
		} else {
			page.post(() -> show(null));
		}
	}

	/** Buttons and panels need the panel to refresh normally: the firmware lets go of it. */
	void pause() {
		opening++;
		if (onyx == null) return;
		if (test != 0) endTest(false);
		onyx.close();
		onyx.setFast(false);
		if (!onyx.isFeeding()) return;
		onyx.endFeed();
		page.post(reveal);
	}

	void resume() {
		if (onyx != null && needsPen() && !onyx.isOpen() && !onyx.isFeeding()) setMode(mode, screen);
	}

	/** The mode asks more of the Boox than showing what we draw. */
	private boolean needsPen() {
		return mode != OURS || OnyxInk.isFast(screen) || OnyxInk.isDirect(screen) || OnyxInk.isFed(screen);
	}

	/** Our own stroke, with the pen read directly. */
	private boolean direct() {
		return onyx != null && mode == OURS && onyx.isOpen();
	}

	boolean isTesting() {
		return test != 0;
	}

	private float liveWidth() {
		return Math.max(1.5f, pencil.sizeMm * pxPerMm);
	}

	private void showThen(Runnable then) {
		page.post(() -> {
			show(null);
			main.postDelayed(then, SETTLE_MS);
		});
	}

	void undo() {
		page.post(() -> {
			if (engine == null || current != null || strokes.isEmpty()) return;
			strokes.remove(strokes.size() - 1);
			redrawAll();
			show(null);
		});
	}

	void clear() {
		page.post(() -> {
			if (engine == null || current != null) return;
			strokes.clear();
			redrawAll();
			show(null);
		});
	}

	interface Redrawn {
		void done(int different);
	}

	/** Draws every stroke again from its points and counts the pixels that changed. */
	void redraw(Redrawn done) {
		page.post(() -> {
			if (engine == null || current != null) return;
			int n = engine.width * engine.height;
			int[] before = new int[n];
			ours.getPixels(before, 0, engine.width, 0, 0, engine.width, engine.height);
			redrawAll();
			int[] after = new int[n];
			ours.getPixels(after, 0, engine.width, 0, 0, engine.width, engine.height);
			int different = 0;
			for (int i = 0; i < n; i++) if (before[i] != after[i]) different++;
			int result = different;
			show(null);
			main.post(() -> done.done(result));
		});
	}

	/**
	 * Middle times in ms: 0 = the pen report reaches the app, 1 = it waits for its turn, 2 = drawing,
	 * 3 = handing the page to the screen. The panel comes on top.
	 */
	synchronized long time(int part) {
		int n = Math.min(timeCount[part], times[part].length);
		if (n == 0) return -1;
		long[] sorted = Arrays.copyOf(times[part], n);
		Arrays.sort(sorted);
		return sorted[n / 2];
	}

	/** The times are those of the mode and screen in use. */
	private synchronized void forgetTimes() {
		Arrays.fill(timeCount, 0);
	}

	private synchronized void note(int part, long ms) {
		times[part][timeCount[part]++ % times[part].length] = ms;
	}

	void release() {
		pause();
		thread.quitSafely();
	}

	// ---- the surface

	@Override
	public void surfaceCreated(SurfaceHolder holder) {}

	@Override
	public void surfaceChanged(SurfaceHolder holder, int format, int w, int h) {
		page.post(() -> {
			if (engine == null || engine.width != w || engine.height != h) {
				engine = new PencilEngine(w, h, pxPerMm, paper);
				engine.setMono(mono);
				ours = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
				charcoal = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
				charcoalCanvas = new Canvas(charcoal);
				current = null;
				redrawAll();
			}
			show(null);
		});
		main.post(this::onReady);
	}

	private Runnable ready;

	void whenReady(Runnable r) {
		ready = r;
	}

	private void onReady() {
		if (ready != null) ready.run();
	}

	@Override
	public void surfaceDestroyed(SurfaceHolder holder) {
		pause();
	}

	// ---- the pen

	/** Android's pen or finger: every device in mode 1. */
	@Override
	public boolean onTouchEvent(MotionEvent e) {
		if (test != 0) {
			if (test == TO_SEE && e.getActionMasked() == MotionEvent.ACTION_UP) endTest(true);
			return true;
		}
		if (onyx != null && (mode != OURS || onyx.isOpen())) return true;
		int action = e.getActionMasked();
		int index = e.getActionIndex();
		boolean stylus = e.getToolType(index) == MotionEvent.TOOL_TYPE_STYLUS;
		if (stylus) stylusSeen = true;
		if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
			if (activePointer >= 0) return true;
			// On a Boox, and wherever a pen was used, fingers and the palm never draw.
			if (!stylus && (stylusSeen || OnyxInk.isBoox())) return true;
			activePointer = e.getPointerId(index);
			requestUnbufferedDispatch(e);
			sendPoint(e, 0, index, -1);
			return true;
		}
		int i = e.findPointerIndex(activePointer);
		if (activePointer < 0 || i < 0) return true;
		if (action == MotionEvent.ACTION_MOVE) {
			for (int h = 0; h < e.getHistorySize(); h++) sendPoint(e, 1, i, h);
			sendPoint(e, 1, i, -1);
		} else if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_UP
				|| (action == MotionEvent.ACTION_POINTER_UP && index == i)) {
			sendPoint(e, 2, i, -1);
			activePointer = -1;
		}
		return true;
	}

	private void sendPoint(MotionEvent e, int phase, int i, int h) {
		boolean now = h < 0;
		float x = now ? e.getX(i) : e.getHistoricalX(i, h);
		float y = now ? e.getY(i) : e.getHistoricalY(i, h);
		float p = now ? e.getPressure(i) : e.getHistoricalPressure(i, h);
		float tilt = now ? e.getAxisValue(MotionEvent.AXIS_TILT, i) : e.getHistoricalAxisValue(MotionEvent.AXIS_TILT, i, h);
		float turn = now ? e.getOrientation(i) : e.getHistoricalOrientation(i, h);
		if (e.getToolType(i) != MotionEvent.TOOL_TYPE_STYLUS) {
			p = 0.5f;
			tilt = 0;
		}
		// Android's orientation is 0 pointing up; ours is 0 pointing right.
		float azimuth = turn - (float) Math.PI / 2;
		long time = now ? e.getEventTime() : e.getHistoricalEventTime(h);
		queue(phase, x, y, Math.min(1, p), tilt, azimuth, time);
	}

	/** The Boox's own pen reader: modes 2 and 3, and mode 1 when it reads the pen directly. */
	@Override
	public void onPen(int phase, float x, float y, float pressure, float tilt, float azimuth) {
		if (phase == 0) strokesFromBoox++;
		queue(phase, x, y, pressure, tilt, azimuth, SystemClock.uptimeMillis());
	}

	private void queue(int phase, float x, float y, float pressure, float tilt, float azimuth, long time) {
		points++;
		if (tilt > maxTilt) maxTilt = tilt;
		if (pressure > maxPressure) maxPressure = pressure;
		boolean first;
		synchronized (lock) {
			first = waiting.isEmpty();
			waiting.add(new float[] { phase, x, y, pressure, tilt, azimuth, SystemClock.uptimeMillis() - time });
		}
		if (first) {
			long queued = SystemClock.uptimeMillis();
			page.post(() -> drawWaiting(queued));
		}
	}

	/** Our stroke goes to the firmware's fast ink, the page follows when the pen rests. */
	private boolean fed() {
		return onyx != null && mode == OURS && OnyxInk.isFed(screen) && onyx.isFeeding();
	}

	/** Shows the page where only the fast ink showed the stroke until now. */
	private void reveal() {
		page.removeCallbacks(reveal);
		if (onLayer.isEmpty() || current != null) return;
		Rect area = new Rect(onLayer.left, onLayer.top, onLayer.right, onLayer.bottom);
		onLayer = new Area();
		onyx.letGo();
		show(area);
		onyx.repaint(area);
	}

	String log() {
		return log.text() + (onyx == null || onyx.dropped == 0 ? "" : "Comandi saltati perché il Boox era lento: " + onyx.dropped + "\n");
	}

	private void drawWaiting(long queued) {
		ArrayList<float[]> batch;
		synchronized (lock) {
			batch = new ArrayList<>(waiting);
			waiting.clear();
		}
		if (engine == null || batch.isEmpty()) return;
		long start = SystemClock.uptimeMillis();
		Area dirty = new Area();
		boolean show = false;
		boolean fed = fed();
		if (fed) {
			page.removeCallbacks(reveal);
			onyx.hold(screen);
			runs.clear();
			collect = true;
		}
		for (float[] q : batch) {
			int phase = (int) q[0];
			if (phase == 0 || current == null) {
				// A pen-up may be lost: a new press ends what was still open.
				if (current != null) finish(dirty);
				if (phase == 2) continue;
				int m = onyx == null ? OURS : mode;
				current = new Stroke(pencil, m == BOOX);
				currentLive = m == OURS;
				if (!current.onyx) engine.begin(current.settings);
			}
			// The pen-up report often has no pressure: it only ends the stroke.
			if (phase != 2) {
				int n = current.size();
				boolean moved = n == 0 || Math.hypot(q[1] - current.get(n - 1, 0), q[2] - current.get(n - 1, 1)) >= 0.4;
				if (moved) {
					current.add(q[1], q[2], q[3], q[4], q[5]);
					if (!current.onyx) {
						// Piece by piece: one box around a long slanted line would be mostly empty paper.
						Area piece = engine.add(q[1], q[2], q[3], q[4], q[5]);
						dirty.add(paint(piece));
					}
				}
			} else {
				finish(dirty);
				if (!fed) {
					dirty.add(onLayer);
					onLayer = new Area();
				}
				show = true;
			}
		}
		collect = false;
		if (fed) {
			feed(batch, dirty, queued, start, show);
			return;
		}
		if (dirty.isEmpty()) return;
		long drawn = SystemClock.uptimeMillis();
		// With the firmware's ink on top, ours waits underneath until the panel shows the page.
		Rect area = new Rect(dirty.left, dirty.top, dirty.right, dirty.bottom);
		// On the firmware's layer the page itself is only needed once the pen lifts.
		boolean layered = !show && currentLive && direct() && (OnyxInk.isLayer(screen) ? layer(area) : waitsToFollow());
		if (!layered && !onLayer.isEmpty()) {
			dirty.add(onLayer);
			onLayer = new Area();
			area.union(dirty.left, dirty.top, dirty.right, dirty.bottom);
		}
		if (layered) onLayer.add(dirty);
		else if (show || currentLive) show(area);
		if (currentLive) {
			long end = SystemClock.uptimeMillis();
			if (!direct()) note(0, (long) batch.get(0)[6]);
			note(1, start - queued);
			note(2, drawn - start);
			note(3, end - drawn);
			log.add(show, 0, 0, (long) batch.get(0)[6] + end - queued, end - drawn, true);
		}
	}

	/** Screen K shows our page at a steady pace, not at every report. */
	private boolean waitsToFollow() {
		if (!OnyxInk.isFollow(screen)) return false;
		long now = SystemClock.uptimeMillis();
		if (now - followed < FOLLOW_MS) return true;
		followed = now;
		return false;
	}

	private void feed(ArrayList<float[]> batch, Area dirty, long queued, long start, boolean up) {
		long drawn = SystemClock.uptimeMillis();
		boolean taken = true;
		for (float[] q : batch) onyx.feedPoint(screen, (int) q[0], q[1], q[2], q[3]);
		if (!dirty.isEmpty() && OnyxInk.isPieces(screen)) {
			Rect area = new Rect(dirty.left, dirty.top, dirty.right, dirty.bottom);
			show(area);
			onyx.showPiece(area);
		}
		if (!dirty.isEmpty()) {
			taken = onyx.feed(screen, runs, ours, new Rect(dirty.left, dirty.top, dirty.right, dirty.bottom));
			onLayer.add(dirty);
		}
		if (up) {
			onyx.penUp();
			page.postDelayed(reveal, REST_MS);
		}
		long end = SystemClock.uptimeMillis();
		note(0, (long) batch.get(0)[6]);
		note(1, start - queued);
		note(2, drawn - start);
		note(3, end - drawn);
		log.add(up, runs.count, batch.size(), (long) batch.get(0)[6] + end - queued, end - drawn, taken);
	}

	// ---- the automatic test

	private volatile int test;
	private volatile Runnable tested;
	private static final int RUNNING = 1;
	private static final int TO_SEE = 2;

	/** Draws the same strokes in numbered boxes, each in another way; `then` once the person taps after it. */
	void autoTest(Runnable then) {
		pause();
		onyx.setScreen(0);
		tested = then;
		test = RUNNING;
		page.post(() -> {
			page.removeCallbacks(reveal);
			if (engine == null) {
				test = 0;
				return;
			}
			if (current != null) finish(new Area());
			engine.clear();
			charcoal.eraseColor(Color.TRANSPARENT);
			paint(0, 0, engine.width, engine.height);
			int boxes = Texts.SCREENS.length - OnyxInk.BOXES + 1;
			Canvas c = new Canvas(ours);
			android.graphics.Paint ink = new android.graphics.Paint();
			ink.setTextSize(engine.width / 28f);
			for (int i = 0; i < boxes; i++) {
				Rect r = box(i);
				ink.setStyle(android.graphics.Paint.Style.STROKE);
				ink.setStrokeWidth(2);
				c.drawRect(r, ink);
				ink.setStyle(android.graphics.Paint.Style.FILL);
				c.drawText(i == 0 ? "1 (modello)" : "" + (i + 1), r.left + 10, r.top + ink.getTextSize(), ink);
			}
			sample(0, box(0));
			show(null);
			page.postDelayed(() -> testBox(1), 1200);
		});
	}

	private Rect box(int i) {
		int w = engine.width / 2;
		int h = engine.height / 4;
		return new Rect(i % 2 * w + 8, i / 2 * h + 8, (i % 2 + 1) * w - 8, (i / 2 + 1) * h - 8);
	}

	private void testBox(int i) {
		if (test != RUNNING) return;
		int way = OnyxInk.BOXES + i - 1;
		if (way >= Texts.SCREENS.length) {
			// The last ink stays on the panel until a tap: letting go now could wipe it.
			test = TO_SEE;
			return;
		}
		log.use(Texts.SCREENS[way]);
		onyx.startFeed(way);
		sample(way, box(i));
		page.postDelayed(() -> testBox(i + 1), 500);
	}

	/** Two strokes at a pen's pace: one upright and ever harder, one tilted. way 0: only on the page. */
	private void sample(int way, Rect r) {
		for (int k = 0; k < 2; k++) {
			engine.begin(pencil);
			int steps = 45;
			for (int i = 0; i <= steps + 1; i++) {
				if (way > 0 && test != RUNNING) break;
				boolean up = i > steps;
				float u = Math.min(1, i / (float) steps);
				float x = r.left + r.width() * (0.08f + 0.84f * u);
				float y = r.top + r.height() * (k == 0 ? 0.45f : 0.75f) + (float) Math.sin(u * 9) * r.height() * 0.09f;
				float p = 0.15f + 0.75f * u;
				long start = SystemClock.uptimeMillis();
				runs.clear();
				collect = way > 0;
				Area dirty = paint(up ? engine.end() : engine.add(x, y, p, k == 0 ? 0 : 1f, 1.2f));
				collect = false;
				if (way == 0) continue;
				long drawn = SystemClock.uptimeMillis();
				boolean taken = true;
				onyx.feedPoint(way, up ? 2 : i == 0 ? 0 : 1, x, y, p);
				if (!dirty.isEmpty()) {
					Rect area = new Rect(dirty.left, dirty.top, dirty.right, dirty.bottom);
					if (OnyxInk.isPieces(way)) {
						show(area);
						onyx.showPiece(area);
					} else taken = onyx.feed(way, runs, ours, area);
				}
				if (up) onyx.penUp();
				long end = SystemClock.uptimeMillis();
				log.add(up, runs.count, 1, end - start, end - drawn, taken);
				if (end - start < 14) SystemClock.sleep(14 - (end - start));
			}
		}
	}

	/** Back to the page and its own strokes. */
	private void endTest(boolean told) {
		Runnable then = tested;
		test = 0;
		tested = null;
		if (onyx.isFeeding()) onyx.endFeed();
		page.post(() -> {
			if (engine == null) return;
			onLayer = new Area();
			redrawAll();
			show(null);
		});
		if (told && then != null) then.run();
	}

	private void finish(Area dirty) {
		if (current.onyx) {
			onyx.drawCharcoal(charcoalCanvas, current, Math.max(1.5f, current.settings.sizeMm * pxPerMm));
			dirty.add(0, 0, engine.width, engine.height);
		} else {
			Area last = engine.end();
			paint(last);
			dirty.add(last);
		}
		if (current.size() > 0) strokes.add(current);
		current = null;
	}

	private void redrawAll() {
		engine.clear();
		charcoal.eraseColor(Color.TRANSPARENT);
		for (Stroke s : strokes) {
			if (s.onyx) onyx.drawCharcoal(charcoalCanvas, s, Math.max(1.5f, s.settings.sizeMm * pxPerMm));
			else engine.draw(s);
		}
		paint(0, 0, engine.width, engine.height);
	}

	/**
	 * Paints an area and returns the smaller one where a pixel really changed. The panel makes an
	 * update wait for an earlier one it overlaps, so along a stroke the areas must not overlap.
	 */
	private Area paint(Area a) {
		Area changed = new Area();
		if (a.isEmpty()) return changed;
		int w = a.right - a.left;
		int h = a.bottom - a.top;
		if (before.length < w * h) before = new int[w * h];
		ours.getPixels(before, 0, w, a.left, a.top, w, h);
		paint(a.left, a.top, a.right, a.bottom);
		if (collect) runs.add(before, pixels, w, h, a.left, a.top);
		int l = w;
		int r = -1;
		int t = h;
		int b = -1;
		for (int y = 0, i = 0; y < h; y++) {
			for (int x = 0; x < w; x++, i++) {
				if (before[i] == pixels[i]) continue;
				if (x < l) l = x;
				if (x > r) r = x;
				if (y < t) t = y;
				b = y;
			}
		}
		if (r >= 0) changed.add(a.left + l, a.top + t, a.left + r + 1, a.top + b + 1);
		return changed;
	}

	/** Gives an area to the firmware's own layer; false when this Boox does not take it. */
	private boolean layer(Rect area) {
		return onyx.drawOnLayer(Bitmap.createBitmap(ours, area.left, area.top, area.width(), area.height()), area.left, area.top);
	}

	/** Copies an area of the pencil's page into its picture. */
	private void paint(int l, int t, int r, int b) {
		int w = r - l;
		int h = b - t;
		if (pixels.length < w * h) pixels = new int[w * h];
		engine.render(l, t, r, b, pixels);
		ours.setPixels(pixels, 0, w, l, t, w, h);
	}

	/** Puts the page, or an area of it, on the screen. */
	private void show(Rect area) {
		if (ours == null || !getHolder().getSurface().isValid()) return;
		Canvas c;
		try {
			c = area == null ? getHolder().lockCanvas() : getHolder().lockCanvas(area);
		} catch (IllegalArgumentException | IllegalStateException e) {
			return;
		}
		if (c == null) return;
		if (direct()) onyx.letThrough();
		try {
			c.drawBitmap(ours, 0, 0, null);
			c.drawBitmap(charcoal, 0, 0, null);
		} finally {
			getHolder().unlockCanvasAndPost(c);
		}
	}

	String device() {
		return Build.MANUFACTURER + " " + Build.MODEL + ", Android " + Build.VERSION.RELEASE;
	}
}
