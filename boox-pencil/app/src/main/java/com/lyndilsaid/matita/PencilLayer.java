package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Process;
import android.os.SystemClock;
import android.util.Log;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Our own pencil over the sheet: a clear layer that holds only the strokes the page has not shown
 * yet. Each stroke is black or nothing and has the paper's grain from its first point on, so the
 * page can show the very same picture (draw), here or elsewhere on the sheet, and then the layer is
 * cleared with nothing to see. All drawing is on a thread of its own.
 */
final class PencilLayer extends SurfaceView implements SurfaceHolder.Callback {
	/** 0: the Boox's own pencil; 1: DirectPage; 2: FrontPage. */
	static final int NONE = 0, DIRECT = 1, FRONT = 2;
	private static final String[] NAMES = { "", "Diretta", "Nuovo" };
	/** Pieces closer together than this go as one: more in one screen frame only burden the system. */
	private static final long PACE_MS = 5;
	private static final long STALL_MS = 80;
	private static final int KEPT = 24;
	private static final int LARGEST = 6_000_000;

	/** A finished stroke as it was drawn: its black points in a box. */
	private static final class Done {
		float x0, y0, x1, y1;
		StrokeMask.Cut ink;
	}

	/** The line is drawn this much ahead of the pen (ms), about what the screen needs to show it. */
	private static final float AHEAD_MS = 12;
	/** Never further than this, in pixels. */
	private static final float AHEAD_MOST = 40;

	private final HandlerThread thread = new HandlerThread("pencil", Process.THREAD_PRIORITY_URGENT_DISPLAY);
	private final Handler page;
	private final float pxPerMm;
	final FeedLog log = new FeedLog();
	private final Paper paper = new Paper(0.5f, 1);

	// Only on the pencil's thread.
	private PencilEngine engine;
	/** Draws only what lies ahead of the pen. */
	private PencilEngine scout;
	private StrokeMask stroke;
	/** Points shown ahead of the pen and not reached yet, as y * width + x. */
	private int[] guess = new int[0];
	private int guesses;
	private long guessedAll, guessedRight;
	/** All the ink the layer holds. */
	private Area inked = new Area();
	/** The last points: when (ms), where, pressure. */
	private final float[][] trail = new float[3][];
	private long strokeAt;
	private Bitmap map;
	private int[] pixels = new int[0];
	private int[] was = new int[0];
	private Front front;
	private int way;
	private Area owed = new Area();
	private long owedSince, wrote;
	private boolean owedLast;
	private String late = "";
	private boolean drawing;
	private Area strokeArea = new Area();
	private float firstX, firstY, lastX, lastY;
	private int color = Color.BLACK;
	private boolean even;
	private Rect[] out = {};

	private final Object lock = new Object();
	private ArrayList<float[]> waiting = new ArrayList<>();
	private boolean working;
	private final ArrayDeque<Done> done = new ArrayDeque<>();
	private int live, again;
	private final InkLog.Times times = new InkLog.Times();

	private volatile PencilSettings pencil = new PencilSettings();
	private volatile String error = "";
	/** Strokes begun since the start. */
	volatile int strokes;

	PencilLayer(Context context) {
		super(context);
		pxPerMm = Math.max(3, getResources().getDisplayMetrics().xdpi / 25.4f);
		thread.start();
		page = new Handler(thread.getLooper());
		setZOrderOnTop(true);
		getHolder().setFormat(PixelFormat.TRANSLUCENT);
		getHolder().addCallback(this);
		setVisibility(GONE);
	}

	private PencilSettings sized(float width) {
		PencilSettings s = new PencilSettings();
		s.sizeMm = width / pxPerMm;
		return s;
	}

	/** Ready for the pen: which way, how wide (pixels), and the bars that lie over the sheet. */
	void arm(int way, float width, String color, boolean even, List<Rect> bars) {
		pencil = sized(width);
		Rect[] out = bars.toArray(new Rect[0]);
		int c;
		try {
			// The near-black of the default pen is black on paper.
			c = "#1e1e1e".equalsIgnoreCase(color) ? Color.BLACK : Color.parseColor(color);
		} catch (RuntimeException e) {
			c = Color.BLACK;
		}
		int ink = c;
		log.use(NAMES[way]);
		if (getVisibility() != VISIBLE) setVisibility(VISIBLE);
		page.post(() -> {
			this.color = ink;
			this.even = even;
			this.out = out;
			choose(way);
		});
	}

	/** Another tool, or no sheet: the layer goes away. */
	void away() {
		if (getVisibility() != GONE) setVisibility(GONE);
	}

	private void choose(int next) {
		if (way == next && front != null) return;
		if (front != null) front.close();
		front = null;
		way = next;
		if (engine == null || !getHolder().getSurface().isValid()) return;
		try {
			front = next == DIRECT ? new DirectPage(this, direct, true) : new FrontPage(this, (penTime, sent, last) -> {
				long now = SystemClock.uptimeMillis();
				wrote(now - penTime, now - sent, last);
			}, () -> page.post(this::pay));
			owed.add(0, 0, engine.width, engine.height);
			pay();
		} catch (RuntimeException | LinkageError e) {
			Log.w(PaperActivity.TAG, "pencil layer", e);
			error = e.getClass().getSimpleName() + " " + e.getMessage();
		}
	}

	private void wrote(long lag, long cost, boolean last) {
		log.add(last, lag, cost);
		if (lag >= STALL_MS) log.stall("tratto in ritardo di " + lag + " ms: " + late + ", scrittura " + cost + " ms");
	}

	private final DirectPage.Log direct = new DirectPage.Log() {
		@Override
		public void written(long lag, long cost, boolean last) {
			wrote(lag, cost, last);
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

	// ---- the surface

	@Override
	public void surfaceCreated(SurfaceHolder holder) {}

	@Override
	public void surfaceChanged(SurfaceHolder holder, int format, int w, int h) {
		page.post(() -> {
			if (!holder.getSurface().isValid()) return;
			// A layer with nothing of its own may not be shown at all, nor what lies on it.
			try {
				Canvas c = holder.lockCanvas();
				if (c != null) {
					c.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR);
					holder.unlockCanvasAndPost(c);
				}
			} catch (RuntimeException e) {
				Log.w(PaperActivity.TAG, "clear layer", e);
			}
			if (engine == null || engine.width != w || engine.height != h) {
				engine = new PencilEngine(w, h, pxPerMm, paper);
				scout = new PencilEngine(w, h, pxPerMm, paper);
				stroke = new StrokeMask(w, h);
				guesses = 0;
				inked = new Area();
				map = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
				drawing = false;
			}
			if (front != null) {
				front.surface(true);
				owed.add(0, 0, w, h);
				pay();
			} else if (way != NONE) choose(way);
		});
	}

	@Override
	public void surfaceDestroyed(SurfaceHolder holder) {
		page.post(() -> {
			if (front instanceof DirectPage) front.surface(false);
			else if (front != null) {
				front.close();
				front = null;
			}
		});
	}

	// ---- the pen

	/** A pen event on its way to the page. */
	void pen(MotionEvent e) {
		int action = e.getActionMasked();
		if (action == MotionEvent.ACTION_DOWN) {
			strokes++;
			add(e, 0, -1);
		} else if (action == MotionEvent.ACTION_MOVE) {
			for (int h = 0; h < e.getHistorySize(); h++) add(e, 1, h);
			add(e, 1, -1);
		} else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) add(e, 2, -1);
		else return;
		synchronized (lock) {
			if (working) return;
			working = true;
		}
		long queued = SystemClock.uptimeMillis();
		page.post(() -> work(queued));
	}

	private void add(MotionEvent e, int phase, int h) {
		boolean now = h < 0;
		float[] p = { phase, now ? e.getX() : e.getHistoricalX(h), now ? e.getY() : e.getHistoricalY(h),
				Math.min(1, now ? e.getPressure() : e.getHistoricalPressure(h)),
				now ? e.getAxisValue(MotionEvent.AXIS_TILT) : e.getHistoricalAxisValue(MotionEvent.AXIS_TILT, h),
				// Android's orientation is 0 pointing up; the pencil's is 0 pointing right.
				(now ? e.getOrientation() : e.getHistoricalOrientation(h)) - (float) Math.PI / 2,
				SystemClock.uptimeMillis() - (now ? e.getEventTime() : e.getHistoricalEventTime(h)) };
		synchronized (lock) {
			waiting.add(p);
		}
	}

	private void work(long queued) {
		ArrayList<float[]> batch;
		synchronized (lock) {
			batch = waiting;
			waiting = new ArrayList<>();
			working = false;
		}
		long start = SystemClock.uptimeMillis();
		if (engine != null && !batch.isEmpty()) {
			boolean last = false;
			Area dirty = new Area();
			for (float[] q : batch) {
				if (q[0] == 0) {
					// The pen's lift may have been lost.
					if (drawing) finish(dirty);
					begin(q);
				}
				if (!drawing) continue;
				if (q[0] == 2) {
					finish(dirty);
					last = true;
					continue;
				}
				if (q[0] == 1 && Math.hypot(q[1] - lastX, q[2] - lastY) < 0.4) continue;
				lastX = q[1];
				lastY = q[2];
				trail[0] = trail[1];
				trail[1] = trail[2];
				trail[2] = new float[] { start - strokeAt - q[6], q[1], q[2], q[3] };
				paint(engine.add(q[1], q[2], even ? 0.5f : q[3], q[4], q[5]), dirty);
			}
			if (drawing) {
				unguess(dirty);
				ahead(batch.get(batch.size() - 1), dirty);
			}
			if (!dirty.isEmpty()) {
				long since = queued - (long) batch.get(0)[6];
				if (owedSince == 0) owedSince = since;
				owedLast |= last;
				late = "consegna della penna " + (long) batch.get(0)[6] + " ms, attesa " + (start - queued) + " ms, disegno " + (SystemClock.uptimeMillis() - start) + " ms, punti insieme " + batch.size();
				owed.add(dirty);
				pay();
			}
		}
		synchronized (lock) {
			lock.notifyAll();
		}
	}

	private void begin(float[] q) {
		drawing = true;
		strokeArea = new Area();
		stroke.clear();
		strokeAt = SystemClock.uptimeMillis();
		trail[0] = trail[1] = trail[2] = null;
		firstX = lastX = q[1];
		firstY = lastY = q[2];
		engine.anchor(Math.round(firstX), Math.round(firstY));
		engine.begin(pencil);
	}

	private void finish(Area dirty) {
		drawing = false;
		paint(engine.end(), dirty);
		unguess(dirty);
		StrokeMask.Cut ink = stroke.take();
		if (ink != null) {
			Done d = new Done();
			d.x0 = firstX;
			d.y0 = firstY;
			d.x1 = lastX;
			d.y1 = lastY;
			d.ink = ink;
			synchronized (lock) {
				done.addLast(d);
				if (done.size() > KEPT) done.removeFirst();
			}
		}
		engine.clear(strokeArea);
	}

	/**
	 * The screen shows a piece some ms after the pen made it, and a fast pen is far by then. So the
	 * line goes on a little in the same direction; the next points confirm it, or take it away. Not
	 * when the pen turns, slows down or is about to lift.
	 */
	private void ahead(float[] q, Area dirty) {
		float[] a = trail[0], b = trail[1], c = trail[2];
		if (a == null) return;
		float[] to = Ahead.point(a, b, c, AHEAD_MS, AHEAD_MOST);
		if (to == null) return;
		float press = even ? 0.5f : c[3];
		scout.anchor(Math.round(firstX), Math.round(firstY));
		scout.begin(pencil);
		Area at = new Area();
		at.add(scout.add((b[1] + c[1]) / 2, (b[2] + c[2]) / 2, press, q[4], q[5]));
		at.add(scout.add(c[1], c[2], press, q[4], q[5]));
		at.add(scout.add(to[0], to[1], press, q[4], q[5]));
		at.add(scout.end());
		if (at.isEmpty()) return;
		int w = at.right - at.left, h = at.bottom - at.top;
		room(w * h);
		scout.render(at.left, at.top, at.right, at.bottom, pixels);
		scout.clear(at);
		map.getPixels(was, 0, w, at.left, at.top, w, h);
		if (guess.length < w * h) guess = new int[w * h];
		for (int y = 0, i = 0; y < h; y++) {
			for (int x = 0; x < w; x++, i++) {
				if (pixels[i] != PencilEngine.INK || was[i] != 0 || barred(at.left + x, at.top + y)) continue;
				was[i] = color;
				guess[guesses++] = (at.top + y) * engine.width + at.left + x;
				dirty.add(at.left + x, at.top + y, at.left + x + 1, at.top + y + 1);
			}
		}
		if (guesses == 0) return;
		guessedAll += guesses;
		inked.add(at);
		map.setPixels(was, 0, w, at.left, at.top, w, h);
	}

	/** Takes back what was shown ahead and the pen did not draw. */
	private void unguess(Area dirty) {
		for (int i = 0; i < guesses; i++) {
			int x = guess[i] % engine.width, y = guess[i] / engine.width;
			if (stroke.has(x, y)) {
				guessedRight++;
				continue;
			}
			map.setPixel(x, y, Color.TRANSPARENT);
			dirty.add(x, y, x + 1, y + 1);
		}
		guesses = 0;
	}

	private void room(int n) {
		if (pixels.length >= n) return;
		pixels = new int[n];
		was = new int[n];
	}

	/** Adds the stroke's black points of this area to the layer; dirty grows by what really changed. */
	private void paint(Area a, Area dirty) {
		if (a.isEmpty()) return;
		strokeArea.add(a);
		int w = a.right - a.left;
		int h = a.bottom - a.top;
		room(w * h);
		engine.render(a.left, a.top, a.right, a.bottom, pixels);
		map.getPixels(was, 0, w, a.left, a.top, w, h);
		int l = w, t = h, r = -1, b = -1;
		for (int y = 0, i = 0; y < h; y++) {
			for (int x = 0; x < w; x++, i++) {
				if (pixels[i] != PencilEngine.INK) continue;
				stroke.set(a.left + x, a.top + y);
				if (was[i] == color || barred(a.left + x, a.top + y)) continue;
				was[i] = color;
				if (x < l) l = x;
				if (x > r) r = x;
				if (y < t) t = y;
				b = y;
			}
		}
		if (r < 0) return;
		map.setPixels(was, 0, w, a.left, a.top, w, h);
		dirty.add(a.left + l, a.top + t, a.left + r + 1, a.top + b + 1);
		inked.add(a);
	}

	private boolean barred(int x, int y) {
		for (Rect o : out) if (o.contains(x, y)) return true;
		return false;
	}

	private final Runnable payLater = this::pay;

	private void pay() {
		page.removeCallbacks(payLater);
		if (front == null || map == null || owed.isEmpty()) return;
		long now = SystemClock.uptimeMillis();
		if (!front.takes()) {
			if (getHolder().getSurface().isValid()) page.postDelayed(payLater, 30);
			return;
		}
		if (!owedLast && now - wrote < PACE_MS) {
			page.postDelayed(payLater, PACE_MS - (now - wrote));
			return;
		}
		Rect area = new Rect(owed.left, owed.top, owed.right, owed.bottom);
		owed = new Area();
		if (area.intersect(0, 0, engine.width, engine.height)) front.write(map, area, owedSince, owedLast);
		wrote = SystemClock.uptimeMillis();
		owedSince = 0;
		owedLast = false;
	}

	/** The pen is near: a speck is written again, so nothing has to wake up when it touches. */
	void warm(float x, float y) {
		page.post(() -> {
			if (front == null || engine == null || drawing || !owed.isEmpty() || SystemClock.uptimeMillis() - wrote < 40) return;
			owed.add(Math.max(0, (int) x - 2), Math.max(0, (int) y - 2), Math.min(engine.width, (int) x + 2), Math.min(engine.height, (int) y + 2));
			pay();
		});
	}

	/**
	 * The page shows these strokes now. A stroke under the pen stays. Only the part with ink is sent
	 * again: the whole layer made the panel show the whole sheet once more, which was seen as a refresh.
	 */
	void clear() {
		page.post(() -> {
			if (map == null || inked.isEmpty()) return;
			Area old = inked;
			inked = new Area();
			guesses = 0;
			map.eraseColor(Color.TRANSPARENT);
			if (drawing) {
				Area a = strokeArea;
				strokeArea = new Area();
				paint(a, new Area());
			}
			owed.add(old);
			pay();
		});
	}

	// ---- the same stroke for the page

	/** As PencilDraw.draw: what was drawn live when the stroke is still known, or the stroke again from its points. */
	String draw(String json) {
		long t0 = System.nanoTime();
		try {
			JSONObject o = new JSONObject(json);
			JSONArray pts = o.getJSONArray("pts");
			int n = pts.length() / 3;
			if (n == 0) return "";
			float ax = (float) pts.getDouble(0), ay = (float) pts.getDouble(1);
			float bx = (float) pts.getDouble(n * 3 - 3), by = (float) pts.getDouble(n * 3 - 2);
			Done d = find(ax, ay, bx, by);
			if (d != null) {
				live++;
				return said(d.ink, 0, 0);
			}
			again++;
			String s = fresh(o, pts, n);
			times.add((System.nanoTime() - t0) / 1_000_000);
			return s;
		} catch (org.json.JSONException | RuntimeException e) {
			Log.w(PaperActivity.TAG, "own pencil", e);
			error = e.getClass().getSimpleName() + " " + e.getMessage();
			return "";
		}
	}

	private Done find(float ax, float ay, float bx, float by) {
		synchronized (lock) {
			// The page may ask a moment before the last points are drawn.
			if (working) {
				try {
					lock.wait(60);
				} catch (InterruptedException e) {
					Thread.currentThread().interrupt();
				}
			}
			for (Iterator<Done> i = done.descendingIterator(); i.hasNext(); ) {
				Done d = i.next();
				if (Math.hypot(d.x0 - ax, d.y0 - ay) < 4 && Math.hypot(d.x1 - bx, d.y1 - by) < 4) return d;
			}
			return null;
		}
	}

	private String fresh(JSONObject o, JSONArray pts, int n) throws org.json.JSONException {
		JSONArray tilt = o.optJSONArray("tilt");
		float width = (float) o.getDouble("width");
		float l = Float.MAX_VALUE, t = Float.MAX_VALUE, r = -Float.MAX_VALUE, b = -Float.MAX_VALUE;
		float[][] s = new float[n][];
		float flat = 0;
		for (int i = 0; i < n; i++) {
			double tx = Math.tan(Math.toRadians(tilt == null ? 0 : tilt.optDouble(i * 2, 0)));
			double ty = Math.tan(Math.toRadians(tilt == null ? 0 : tilt.optDouble(i * 2 + 1, 0)));
			float[] p = { (float) pts.getDouble(i * 3), (float) pts.getDouble(i * 3 + 1), (float) pts.getDouble(i * 3 + 2), (float) Math.atan(Math.hypot(tx, ty)), (float) Math.atan2(ty, tx) };
			s[i] = p;
			flat = Math.max(flat, p[3]);
			l = Math.min(l, p[0]);
			t = Math.min(t, p[1]);
			r = Math.max(r, p[0]);
			b = Math.max(b, p[1]);
		}
		// A pencil on its side reaches far past its width.
		float pad = width + 4 + (flat > 0.44f ? width * 8 : 0);
		int left = (int) Math.floor(l - pad), top = (int) Math.floor(t - pad);
		int w = (int) Math.ceil(r + pad) - left, h = (int) Math.ceil(b + pad) - top;
		if ((long) w * h > LARGEST) return "";
		PencilEngine e = new PencilEngine(w, h, pxPerMm, paper);
		e.anchor(Math.round(s[0][0]) - left, Math.round(s[0][1]) - top);
		e.begin(sized(width));
		float px = 0, py = 0;
		for (int i = 0; i < n; i++) {
			if (i > 0 && Math.hypot(s[i][0] - px, s[i][1] - py) < 0.4) continue;
			px = s[i][0];
			py = s[i][1];
			e.add(px - left, py - top, s[i][2], s[i][3], s[i][4]);
		}
		e.end();
		int[] row = new int[w];
		StrokeMask ink = new StrokeMask(w, h);
		for (int y = 0; y < h; y++) {
			e.render(0, y, w, y + 1, row);
			for (int x = 0; x < w; x++) if (row[x] == PencilEngine.INK) ink.set(x, y);
		}
		return said(ink.take(), left, top);
	}

	/** For the page (onyx-pencil.ts): box;points, one bit each (the 1 after the box says so). */
	private static String said(StrokeMask.Cut c, int left, int top) {
		if (c == null) return "";
		return (left + c.left) + "," + (top + c.top) + "," + c.width + "," + c.height + ",1;" + android.util.Base64.encodeToString(c.bits, android.util.Base64.NO_WRAP);
	}

	String report() {
		Front f = front;
		return "Modo: " + (way == NONE ? "matita del Boox" : NAMES[way]) + "\nTratti mostrati dal foglio identici a quelli dal vivo: " + live + ", ridisegnati dai punti salvati: " + again
				+ "\nPunti disegnati in anticipo: " + guessedAll + (guessedAll == 0 ? "" : ", giusti " + guessedRight * 100 / guessedAll + "%") + "\nTempo per ridisegnarne uno: " + times + (f instanceof DirectPage ? "\nPagina diretta: " + ((DirectPage) f).about() : "") + (error.isEmpty() ? "" : "\nErrore: " + error) + log.text();
	}

	void release() {
		page.post(() -> {
			if (front != null) front.close();
			front = null;
		});
		thread.quitSafely();
	}

	static boolean works() {
		return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
	}
}
