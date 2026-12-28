import { describe, expect, test } from "vitest";

import { AxisLock } from "./scrollLock";

describe("AxisLock", () => {
	test("waits for enough movement, then keeps all of it", () => {
		const lock = new AxisLock();
		expect(lock.filter(0, 3, 0)).toEqual({ dx: 0, dy: 0 });
		expect(lock.filter(1, 5, 10)).toEqual({ dx: 0, dy: 8 });
	});

	test("prefers vertical for diagonal movement", () => {
		const lock = new AxisLock();
		expect(lock.filter(15, 10, 0)).toEqual({ dx: 0, dy: 10 });
	});

	test("scrolls horizontally when the movement clearly is", () => {
		const lock = new AxisLock();
		expect(lock.filter(-20, 5, 0)).toEqual({ dx: -20, dy: 0 });
	});

	test("keeps the direction until the gesture ends", () => {
		const lock = new AxisLock();
		lock.filter(0, 20, 0);
		expect(lock.filter(50, 1, 100)).toEqual({ dx: 0, dy: 1 });
		expect(lock.filter(50, 1, 300)).toEqual({ dx: 50, dy: 0 });
	});

	test("keeps the direction while a finger rests", () => {
		const lock = new AxisLock();
		lock.hold();
		lock.filter(0, 20, 0);
		expect(lock.filter(50, 1, 5000)).toEqual({ dx: 0, dy: 1 });
		lock.release(5000);
		// The glide after a flick
		expect(lock.filter(50, 1, 5010)).toEqual({ dx: 0, dy: 1 });
		lock.hold();
		expect(lock.filter(50, 1, 5020)).toEqual({ dx: 50, dy: 0 });
	});
});
