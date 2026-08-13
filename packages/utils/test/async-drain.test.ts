/**
 * Lifecycle coverage for AsyncDrain.flush.
 *
 * `flush()` lets a caller that is about to dispose the drain's sink deliver
 * the pending batch synchronously — cancelling the armed timer — so queued
 * values are neither dropped nor written into a disposed resource afterwards.
 * Contract: the batch is delivered to the handler exactly once, the push
 * promises settle with the handler's outcome, and a later timer/microtask
 * fire is a no-op.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { AsyncDrain } from "@oh-my-pi/pi-utils";

describe("AsyncDrain.flush", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("delivers a pending batch synchronously, exactly once, and cancels the armed timer", async () => {
		const drain = new AsyncDrain<number>(100);
		const delivered: number[][] = [];
		const p1 = drain.push(1, batch => {
			delivered.push(batch);
		});
		const p2 = drain.push(2, batch => {
			delivered.push(batch);
		});

		drain.flush();
		await Promise.all([p1, p2]);

		expect(delivered).toEqual([[1, 2]]);

		// Advancing past the original drain window must not re-deliver the
		// detached batch through the (cancelled) timer.
		vi.advanceTimersByTime(200);
		expect(delivered).toEqual([[1, 2]]);
	});

	it("is a no-op when no batch is pending", () => {
		const drain = new AsyncDrain<number>(100);
		expect(() => drain.flush()).not.toThrow();
	});

	it("starts a fresh batch after a flush", async () => {
		const drain = new AsyncDrain<number>(100);
		const delivered: number[][] = [];
		const p1 = drain.push(1, batch => {
			delivered.push(batch);
		});
		drain.flush();
		await p1;

		const p2 = drain.push(2, batch => {
			delivered.push(batch);
		});
		drain.flush();
		await p2;

		expect(delivered).toEqual([[1], [2]]);
	});

	it("keeps the microtask path single-delivery when flush runs before the microtask", async () => {
		const drain = new AsyncDrain<number>(0);
		const delivered: number[][] = [];
		const p = drain.push(7, batch => {
			delivered.push(batch);
		});

		drain.flush();
		await p;
		// Let the already-queued microtask run: it must not re-deliver.
		await Promise.resolve();
		await Promise.resolve();

		expect(delivered).toEqual([[7]]);
	});

	it("rejects the push promises when the handler throws during flush", async () => {
		const drain = new AsyncDrain<number>(100);
		const p = drain.push(1, () => {
			throw new Error("flush boom");
		});

		// flush() itself must not throw the handler error — it surfaces on the
		// batch promise instead.
		expect(() => drain.flush()).not.toThrow();
		await expect(p).rejects.toThrow("flush boom");
	});
});
