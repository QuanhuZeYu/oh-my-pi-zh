/**
 * Regression coverage: `SqliteAuthCredentialStore.close()` must finalize every
 * cached prepared statement before `#db.close()`.
 *
 * An unfinalized statement makes `sqlite3_close()` return SQLITE_BUSY, which
 * bun:sqlite swallows — the connection (and its `-wal`/`-shm` handles) stays
 * open. On Windows that leaves the files locked and breaks temp-dir teardown;
 * on POSIX it is silent but still leaks descriptors.
 *
 * Observable contract: after `close()`, a fresh connection can take exclusive
 * access to the file (`PRAGMA journal_mode=DELETE` needs it). With a leaked
 * statement this throws "database is locked".
 *
 * The failure path keeps the same guarantee: a finalize that throws must not
 * skip the remaining statements or `#db.close()` — the first cleanup error is
 * rethrown after the connection is released, and `#closed` latches before
 * cleanup so a repeated `close()` never re-runs it.
 */

import { Database, Statement } from "bun:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai/auth-storage";
import { removeWithRetries } from "../../utils/src/temp";

let tempDir = "";

beforeEach(async () => {
	tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "pi-ai-close-handles-"));
});

afterEach(async () => {
	vi.restoreAllMocks();
	if (tempDir) {
		await removeWithRetries(tempDir);
		tempDir = "";
	}
});

function expectExclusiveAccess(dbPath: string): void {
	const observer = new Database(dbPath);
	try {
		// Leaving WAL requires an exclusive lock; a still-open connection from
		// the closed store makes this throw SQLITE_BUSY.
		observer.run("PRAGMA journal_mode=DELETE");
	} finally {
		observer.close();
	}
}

test("close() releases the connection so the DB file can be locked exclusively", async () => {
	const dbPath = path.join(tempDir, "agent.db");
	const store = await SqliteAuthCredentialStore.open(dbPath);
	store.close();

	expect(() => expectExclusiveAccess(dbPath)).not.toThrow();
});

test("close() releases the connection after the lease/cache statements have run", async () => {
	const dbPath = path.join(tempDir, "used.db");
	const store = await SqliteAuthCredentialStore.open(dbPath);
	// Exercise statements that close() previously forgot to finalize.
	store.deleteCachePrefix("sticky:");
	store.releaseCredentialRefreshLease(1, "owner");
	store.close();

	expect(() => expectExclusiveAccess(dbPath)).not.toThrow();
});

test("close() releases the connection after one-shot client usage queries have run", async () => {
	const dbPath = path.join(tempDir, "usage.db");
	const store = await SqliteAuthCredentialStore.open(dbPath);
	// recordClientUsage and getClientUsageSummary prepare throwaway statements
	// per call; unfinalized ones keep the connection open after close().
	store.recordClientUsage({
		installId: "install-1",
		hostname: "laptop",
		entries: [
			{
				at: Date.now(),
				provider: "anthropic",
				model: "claude-x",
				requests: 2,
				inputTokens: 100,
				outputTokens: 50,
				cacheReadTokens: 10,
				cacheWriteTokens: 5,
				costUsd: 0.3,
			},
		],
	});
	store.getClientUsageSummary(0);
	store.close();

	expect(() => expectExclusiveAccess(dbPath)).not.toThrow();
});

test("close() finalizes every statement and releases the connection when one finalize throws", async () => {
	const dbPath = path.join(tempDir, "partial-fail.db");
	const store = await SqliteAuthCredentialStore.open(dbPath);

	// The first finalize call after the store is built fails (the statement is
	// still released, like a real finalize). The remaining 33 statements and
	// #db.close() must run anyway, and close() must surface the first error.
	const realFinalize = Statement.prototype.finalize;
	let throws = 1;
	const finalizeSpy = vi.spyOn(Statement.prototype, "finalize").mockImplementation(function (this: Statement) {
		if (throws > 0) {
			throws--;
			realFinalize.apply(this);
			throw new Error("finalize failed");
		}
		return realFinalize.apply(this);
	});
	const callsBeforeClose = finalizeSpy.mock.calls.length;

	expect(() => store.close()).toThrow("finalize failed");
	// close() owns one cached statement per field (34) — every one is
	// attempted even when an earlier finalize throws. Bun's Database.close()
	// may re-finalize a few already-released statements internally, so the
	// bound is a floor; the old skip-on-error code left it at 1.
	expect(finalizeSpy.mock.calls.length - callsBeforeClose).toBeGreaterThanOrEqual(34);
	vi.restoreAllMocks();

	expect(() => expectExclusiveAccess(dbPath)).not.toThrow();
});

test("close() latches #closed before cleanup: a repeated close after a failed one does nothing", async () => {
	const dbPath = path.join(tempDir, "repeat-fail.db");
	const store = await SqliteAuthCredentialStore.open(dbPath);

	const realFinalize = Statement.prototype.finalize;
	let throws = 1;
	const finalizeSpy = vi.spyOn(Statement.prototype, "finalize").mockImplementation(function (this: Statement) {
		if (throws > 0) {
			throws--;
			realFinalize.apply(this);
			throw new Error("finalize failed");
		}
		return realFinalize.apply(this);
	});

	expect(() => store.close()).toThrow("finalize failed");
	const callsAfterFirstClose = finalizeSpy.mock.calls.length;

	// The second close must not re-finalize statements or re-close the
	// connection — the first attempt already ran the full cleanup.
	expect(() => store.close()).not.toThrow();
	expect(finalizeSpy.mock.calls.length).toBe(callsAfterFirstClose);
	vi.restoreAllMocks();

	expect(() => expectExclusiveAccess(dbPath)).not.toThrow();
});
