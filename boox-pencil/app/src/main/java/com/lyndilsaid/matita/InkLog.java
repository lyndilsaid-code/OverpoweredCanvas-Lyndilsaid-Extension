package com.lyndilsaid.matita;

import android.os.SystemClock;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Locale;

/** What happened since the app started, for the report the person shares: the last events and the times measured. */
final class InkLog {
	private static final int KEEP = 600;
	private final long start = SystemClock.uptimeMillis();
	private final ArrayDeque<String> lines = new ArrayDeque<>();

	synchronized void add(String text) {
		if (lines.size() >= KEEP) lines.removeFirst();
		lines.add(String.format(Locale.ROOT, "%9.3f  %s", (SystemClock.uptimeMillis() - start) / 1000.0, text));
	}

	synchronized String events() {
		return String.join("\n", lines);
	}

	/** Times in ms: how many, the least, middle, 95 of 100 and most. */
	static final class Times {
		private final int[] last = new int[4000];
		private int count;
		private int most;
		private int least = Integer.MAX_VALUE;

		void add(long ms) {
			int v = (int) Math.max(0, Math.min(60000, ms));
			last[count++ % last.length] = v;
			most = Math.max(most, v);
			least = Math.min(least, v);
		}

		int count() {
			return count;
		}

		int share(double part) {
			int n = Math.min(count, last.length);
			if (n == 0) return 0;
			int[] sorted = Arrays.copyOf(last, n);
			Arrays.sort(sorted);
			return sorted[(int) Math.min(n - 1, Math.floor(part * n))];
		}

		@Override
		public String toString() {
			if (count == 0) return "nessuna misura";
			return "minimo " + least + ", tipico " + share(0.5) + ", 95% entro " + share(0.95) + ", massimo " + most + " ms (" + count + " misure)";
		}
	}
}
