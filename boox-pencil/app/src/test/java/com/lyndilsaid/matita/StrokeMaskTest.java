package com.lyndilsaid.matita;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Random;

import org.junit.Test;

public class StrokeMaskTest {
	@Test
	public void keepsEveryPointAndStartsEmptyAgain() {
		StrokeMask m = new StrokeMask(301, 211);
		Random r = new Random(4);
		for (int round = 0; round < 5; round++) {
			boolean[][] want = new boolean[211][301];
			for (int i = 0; i < 400; i++) {
				int x = 20 + r.nextInt(250), y = 30 + r.nextInt(150);
				want[y][x] = true;
				m.set(x, y);
			}
			StrokeMask.Cut c = m.take();
			for (int y = 0; y < 211; y++) for (int x = 0; x < 301; x++) {
				boolean in = x >= c.left && y >= c.top && x < c.left + c.width && y < c.top + c.height;
				assertEquals(want[y][x], in && c.has(x, y));
				assertFalse(m.has(x, y));
			}
			assertNull(m.take());
		}
	}

	@Test
	public void goesAheadOnlyWhenSure() {
		float[] a = { 0, 100, 100, 0.5f }, b = { 5, 110, 100, 0.5f }, c = { 10, 120, 100, 0.5f };
		float[] to = Ahead.point(a, b, c, 12, 40);
		assertNotNull(to);
		assertEquals(144, to[0], 0.01);
		assertEquals(100, to[1], 0.01);
		assertTrue(Ahead.point(a, b, c, 100, 40)[0] <= 160.01f);
		// Turning, braking, lifting, hardly moving.
		assertNull(Ahead.point(a, b, new float[] { 10, 117, 107, 0.5f }, 12, 40));
		assertNull(Ahead.point(a, b, new float[] { 10, 114, 100, 0.5f }, 12, 40));
		assertNull(Ahead.point(a, b, new float[] { 10, 120, 100, 0.3f }, 12, 40));
		assertNull(Ahead.point(a, new float[] { 5, 100.3f, 100, 0.5f }, new float[] { 10, 100.6f, 100, 0.5f }, 12, 40));
	}
}
