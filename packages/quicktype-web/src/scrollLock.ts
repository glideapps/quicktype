import type { Ace } from "ace-builds";

export type Axis = "x" | "y";

/// How far a gesture moves before we choose its direction.
const decideDistance = 6;

/// Scrolling is vertical unless the movement is at least this many times
/// more horizontal than vertical.
const horizontalBias = 2;

/// Wheel events this far apart belong to separate gestures.
const gestureGap = 120;

/// Keeps each scroll gesture to the direction it started in.
export class AxisLock {
	axis?: Axis;
	private dx = 0;
	private dy = 0;
	private lastTime = Number.NEGATIVE_INFINITY;
	private held = false;

	/// A finger went down: a new gesture starts, and lasts at least until
	/// `release`, however long the finger rests.
	hold() {
		this.reset();
		this.held = true;
	}

	release(time: number) {
		this.held = false;
		this.lastTime = time;
	}

	/// Returns the part of the movement that should scroll. Movement from before
	/// the direction was chosen is included once it is.
	filter(dx: number, dy: number, time: number): { dx: number; dy: number } {
		if (!this.held && time - this.lastTime > gestureGap) {
			this.reset();
		}
		this.lastTime = time;

		if (this.axis === undefined) {
			this.dx += dx;
			this.dy += dy;
			if (Math.hypot(this.dx, this.dy) < decideDistance) {
				return { dx: 0, dy: 0 };
			}
			this.axis =
				Math.abs(this.dx) >= horizontalBias * Math.abs(this.dy) ? "x" : "y";
			dx = this.dx;
			dy = this.dy;
		}
		return this.axis === "x" ? { dx, dy: 0 } : { dx: 0, dy };
	}

	private reset() {
		this.axis = undefined;
		this.dx = 0;
		this.dy = 0;
	}
}

/// The parts of Ace's untyped mouse event that we use.
interface AceWheelEvent {
	wheelX: number;
	wheelY: number;
	speed: number;
	getShiftKey(): boolean;
	stop(): void;
}

/// Ace turns both wheels and touches into its own "mousewheel" event. The glide
/// after a flick skips that and calls `renderer.scrollBy`, so filter both.
export function lockEditorScroll(editor: Ace.Editor) {
	const lock = new AxisLock();
	const { container, renderer } = editor;

	container.addEventListener("touchstart", () => lock.hold(), {
		capture: true,
		passive: true,
	});
	for (const type of ["touchend", "touchcancel"] as const) {
		container.addEventListener(type, () => lock.release(performance.now()), {
			capture: true,
			passive: true,
		});
	}

	const onMouseWheel = (e: AceWheelEvent) => {
		// Ace does this too, but after us.
		if (e.getShiftKey() && e.wheelX === 0) {
			e.wheelX = e.wheelY;
			e.wheelY = 0;
		}
		const { dx, dy } = lock.filter(
			e.wheelX * e.speed,
			e.wheelY * e.speed,
			performance.now(),
		);
		if (dx === 0 && dy === 0) {
			// Otherwise the browser would take over the gesture.
			e.stop();
		}
		e.wheelX = dx / e.speed;
		e.wheelY = dy / e.speed;
	};
	editor.on("mousewheel", onMouseWheel);

	const scrollBy = renderer.scrollBy.bind(renderer);
	renderer.scrollBy = (deltaX: number, deltaY: number) => {
		const { dx, dy } = lock.filter(deltaX, deltaY, performance.now());
		if (dx !== 0 || dy !== 0) {
			scrollBy(dx, dy);
		}
	};
}

/// Velocity kept per millisecond while gliding after a flick. Lower than iOS's
/// own 0.998 for horizontal, so sideways scrolling settles sooner.
const glideDecay = { x: 0.995, y: 0.998 };

/// A finger that rested this long before lifting does not flick.
const flickTimeout = 50;

/// Locks an ordinary scrolling element. The element's `touch-action` must be
/// `pan-y pinch-zoom`: the browser scrolls when the touch is mostly vertical, and
/// we do the rest.
/// Returns a function that removes the listeners.
export function lockElementScroll(element: HTMLElement): () => void {
	const wheelLock = new AxisLock();
	const touchLock = new AxisLock();
	const abort = new AbortController();
	const { signal } = abort;

	let touch: { x: number; y: number; time: number } | undefined;
	let start = { x: 0, y: 0 };
	/// The direction in which we, not the browser, scroll this touch.
	let driving: Axis | undefined;
	let velocity = 0;
	let glide = 0;

	const onWheel = (e: WheelEvent) => {
		// Pinching a trackpad arrives as a wheel event with ctrlKey.
		if (e.ctrlKey || !e.cancelable) {
			return;
		}
		cancelAnimationFrame(glide);
		const { dx, dy } = wheelLock.filter(e.deltaX, e.deltaY, e.timeStamp);
		// Leave the steps of a mouse wheel to the browser, which animates them.
		const straight = e.deltaX === 0 || e.deltaY === 0;
		const step =
			e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
			Math.abs(e.deltaX + e.deltaY) >= 50;
		if (straight && step && dx === e.deltaX && dy === e.deltaY) {
			return;
		}
		e.preventDefault();
		const unit =
			e.deltaMode === WheelEvent.DOM_DELTA_LINE
				? 20
				: e.deltaMode === WheelEvent.DOM_DELTA_PAGE
					? element.clientHeight
					: 1;
		element.scrollBy(dx * unit, dy * unit);
	};

	const onTouchStart = (e: TouchEvent) => {
		cancelAnimationFrame(glide);
		velocity = 0;
		driving = undefined;
		if (e.touches.length !== 1) {
			touch = undefined;
			return;
		}
		const { clientX: x, clientY: y } = e.touches[0];
		touch = { x, y, time: e.timeStamp };
		start = { x, y };
		touchLock.hold();
	};

	const onTouchMove = (e: TouchEvent) => {
		// Once the browser is scrolling, its touchmoves can't be canceled.
		if (touch === undefined || !e.cancelable) {
			touch = undefined;
			return;
		}
		const { clientX: x, clientY: y } = e.touches[0];
		const elapsed = e.timeStamp - touch.time;
		const moveX = touch.x - x;
		const moveY = touch.y - y;
		const wasLocked = touchLock.axis !== undefined;
		const { dx, dy } = touchLock.filter(moveX, moveY, e.timeStamp);
		touch = { x, y, time: e.timeStamp };

		// Browsers don't start a vertical scroll for a touch that is more
		// horizontal than vertical, even if we count it as vertical.
		if (
			!wasLocked &&
			(touchLock.axis === "x" || Math.abs(x - start.x) > Math.abs(y - start.y))
		) {
			driving = touchLock.axis;
		}
		if (driving === undefined) {
			return;
		}

		e.preventDefault();
		element.scrollLeft += dx;
		element.scrollTop += dy;
		if (elapsed > 0) {
			const move = driving === "x" ? moveX : moveY;
			velocity = 0.7 * (move / elapsed) + 0.3 * velocity;
		}
	};

	const onTouchEnd = (e: TouchEvent) => {
		const flicked =
			touch !== undefined &&
			e.type === "touchend" &&
			e.timeStamp - touch.time < flickTimeout;
		const axis = driving;
		touch = undefined;
		driving = undefined;
		touchLock.release(e.timeStamp);
		if (!flicked || axis === undefined) {
			return;
		}

		let last = performance.now();
		const property = axis === "x" ? "scrollLeft" : "scrollTop";
		let position = element[property];
		const step = (now: number) => {
			const elapsed = Math.max(0, now - last);
			last = now;
			// The element may round its position, so keep the exact one here.
			position += velocity * elapsed;
			element[property] = position;
			velocity *= glideDecay[axis] ** elapsed;
			const atEdge = Math.abs(element[property] - position) > 1;
			if (Math.abs(velocity) > 0.02 && !atEdge) {
				glide = requestAnimationFrame(step);
			}
		};
		glide = requestAnimationFrame(step);
	};

	element.addEventListener("wheel", onWheel, { passive: false, signal });
	element.addEventListener("touchstart", onTouchStart, {
		passive: true,
		signal,
	});
	element.addEventListener("touchmove", onTouchMove, {
		passive: false,
		signal,
	});
	element.addEventListener("touchend", onTouchEnd, { signal });
	element.addEventListener("touchcancel", onTouchEnd, { signal });
	// Dragging to select text after a long press is not scrolling.
	document.addEventListener("selectionchange", () => (touch = undefined), {
		signal,
	});

	return () => {
		cancelAnimationFrame(glide);
		abort.abort();
	};
}
