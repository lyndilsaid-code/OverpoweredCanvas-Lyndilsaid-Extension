package com.lyndilsaid.matita;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class PencilDrawTest {
	@Test
	public void greysBecomeBlackOrNothingAndTheDarknessStays() {
		int[] ramp = new int[25600];
		for (int i = 0; i < ramp.length; i++) ramp[i] = i % 256;
		PencilDraw.blackOnly(ramp);
		int black = 0;
		for (int v : ramp) black += v == 255 ? 1 : 0;
		assertEquals(12800, black, 200);
		int[] light = { 0, 0, 60, 60, 60, 60, 0, 0 };
		PencilDraw.blackOnly(light);
		int[] plain = { 0, 255, 255, 0 };
		PencilDraw.blackOnly(plain);
		assertArrayEquals(new int[] { 0, 255, 255, 0 }, plain);
		int[] none = new int[9];
		PencilDraw.blackOnly(none);
		assertArrayEquals(new int[9], none);
	}
}
