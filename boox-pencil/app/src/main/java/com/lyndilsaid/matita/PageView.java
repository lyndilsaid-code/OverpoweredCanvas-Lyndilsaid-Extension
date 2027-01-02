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
	/** The page on the buffer in view; null = the ordinary way. */
	private Front front;
	private int frontWay = -1;
	/** The last thing written to the front page, for the warm-up. */
	private long wrote;
	/** Changed, and not yet on the front page. */
	private Area owed = new Area();
	private long owedSince;
	private boolean owedLast;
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
		page.post(this::chooseWay);
		if (onyx == null) {
			page.post(() -> show(null));
			return;
		}
		pause();
		onyx.setScreen(mode == OURS ? screen : 0);
		if (needsPen() && getWidth() > 0) {
			int turn = ++opening;
			showThen(() -> {
				// Something else came in between: a pause, or another mode.
				if (turn != opening || !isAttachedToWindow()) return;
				if (this.mode == OURS) onyx.setFast(this.screen);
				else onyx.open(liveWidth(), true);
			});
		} else {
			page.post(() -> show(null));
		}
	}

	/** Buttons and panels need the panel to refresh normally: the firmware lets go of it. */
	void pause() {
		opening++;
		if (onyx == null) return;
		onyx.close();
		onyx.setFast(-1);
		onyx.windowAsUsual();
	}

	void resume() {
		if (onyx != null && screen >= 0 && !onyx.isOpen()) setMode(mode, screen);
	}

	/** The mode asks more of the Boox than showing what we draw. */
	private boolean needsPen() {
		return mode != OURS || OnyxInk.isFast(screen);
	}

	/** On the page thread: the front page only for our own pencil, and only where it is asked for. */
	private void chooseWay() {
		int wanted = mode == OURS && screen >= 0 && OnyxInk.isFront(screen) ? screen : -1;
		if (wanted == frontWay) return;
		if (front != null) front.close();
		front = null;
		frontWay = wanted;
		if (wanted < 0) return;
		try {
			front = OnyxInk.isDirect(wanted) ? new DirectPage(this, direct, false) : new FrontPage(this, this::noteFront, () -> page.post(this::payOwed));
		} catch (RuntimeException | LinkageError e) {
			android.util.Log.w("Matita", "front page", e);
			frontError = e.getClass().getSimpleName() + " " + e.getMessage();
		}
	}

	private final DirectPage.Log direct = new DirectPage.Log() {
		@Override
		public void written(long lag, long cost, boolean last) {
			note(3, cost);
			log.add(last, lag, cost);
			if (lag >= STALL_MS) log.stall("tratto in ritardo di " + lag + " ms: " + late + ", scrittura " + cost + " ms");
		}

		@Override
		public void steps(long[] micros) {
			log.steps(micros);
		}

		@Override
		public void taken(long lag) {
			log.taken(lag);
			if (lag >= STALL_MS) log.stall("schermo in ritardo: preso in carico dopo " + lag + " ms");
		}
	};

	/** The pen is near: a speck of the page is written again, so nothing has to wake up when it touches. */
	@Override
	public boolean onHoverEvent(MotionEvent e) {
		if (e.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS && e.getActionMasked() != MotionEvent.ACTION_HOVER_EXIT) {
			int x = (int) e.getX();
			int y = (int) e.getY();
			page.post(() -> warm(x, y));
		}
		return super.onHoverEvent(e);
	}

	private void warm(int x, int y) {
		long now = SystemClock.uptimeMillis();
		if (front == null || engine == null || current != null || now - wrote < 40 || !owed.isEmpty()) return;
		owed.add(Math.max(0, x - 2), Math.max(0, y - 2), Math.min(engine.width, x + 2), Math.min(engine.height, y + 2));
		payOwed();
	}

	volatile String frontError = "";

	private static final long STALL_MS = 80;
	/** Where the time of the last points went, for the log. */
	private String late = "";

	private void noteFront(long penTime, long sent, boolean last) {
		long now = SystemClock.uptimeMillis();
		note(3, now - sent);
		log.add(last, now - penTime, now - sent);
	}

	/** Writes what the front page still misses, as soon as it can take it. */
	private void payOwed() {
		if (front == null || ours == null || owed.isEmpty()) return;
		if (!front.takes()) {
			// (A free place calls; this is for a surface that is not there yet.)
			page.removeCallbacks(payLater);
			if (!getHolder().getSurface().isValid()) return;
			page.postDelayed(payLater, 60);
			return;
		}
		Rect area = new Rect(owed.left, owed.top, owed.right, owed.bottom);
		owed = new Area();
		if (area.intersect(0, 0, engine.width, engine.height)) front.write(ours, area, owedSince, owedLast);
		wrote = SystemClock.uptimeMillis();
		owedSince = 0;
		owedLast = false;
	}

	private final Runnable payLater = this::payOwed;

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
		page.post(() -> {
			if (front != null) front.close();
			front = null;
		});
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
			if (front != null) front.surface(true);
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
		page.post(() -> {
			if (front != null) front.surface(false);
		});
		pause();
	}

	// ---- the pen

	/** Android's pen or finger: every device in mode 1. */
	@Override
	public boolean onTouchEvent(MotionEvent e) {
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

	/** The Boox's own pen reader: modes 2 and 3. */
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

	String log() {
		Front f = front;
		return log.text() + (f instanceof DirectPage ? "Pagina diretta: " + ((DirectPage) f).about() + '\n' : "");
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
				show = true;
			}
		}
		if (dirty.isEmpty()) return;
		long drawn = SystemClock.uptimeMillis();
		if (currentLive && front != null) {
			note(0, (long) batch.get(0)[6]);
			note(1, start - queued);
			note(2, drawn - start);
			if (owedSince == 0) owedSince = queued - (long) batch.get(0)[6];
			owedLast |= show;
			late = "consegna della penna " + (long) batch.get(0)[6] + " ms, attesa " + (start - queued) + " ms, disegno " + (drawn - start) + " ms, punti insieme " + batch.size();
			owed.add(dirty);
			payOwed();
			return;
		}
		// With the firmware's ink on top, ours waits underneath until the panel shows the page.
		if (!show && !currentLive) return;
		show(new Rect(dirty.left, dirty.top, dirty.right, dirty.bottom));
		if (currentLive) {
			long end = SystemClock.uptimeMillis();
			note(0, (long) batch.get(0)[6]);
			note(1, start - queued);
			note(2, drawn - start);
			note(3, end - drawn);
			log.add(show, (long) batch.get(0)[6] + end - queued, end - drawn);
		}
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
		if (front != null && ours != null) {
			// The front page covers the surface below, and holds all of the page.
			if (area == null) owed.add(0, 0, engine.width, engine.height);
			else owed.add(area.left, area.top, area.right, area.bottom);
			payOwed();
			if (area != null) return;
		}
		if (ours == null || !getHolder().getSurface().isValid()) return;
		Canvas c;
		try {
			c = area == null ? getHolder().lockCanvas() : getHolder().lockCanvas(area);
		} catch (IllegalArgumentException | IllegalStateException e) {
			return;
		}
		if (c == null) return;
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
