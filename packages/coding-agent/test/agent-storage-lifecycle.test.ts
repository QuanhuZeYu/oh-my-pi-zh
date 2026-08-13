/**
 * Lifecycle regression coverage for AgentStorage:
 *
 * - A failed open (BUSY during schema init) must close the created Database
 *   immediately — not wait for GC — so the file is not left locked.
 * - resetInstance() must clear the singleton map even when a close throws,
 *   and keep closing the remaining instances before rethrowing the first
 *   error; a half-closed singleton must never be returned by a later open().
 *
 * Observable contract: after a failed open or a failed reset, a fresh
 * connection can take exclusive access to the file (`PRAGMA
 * journal_mode=DELETE` needs it); with a leaked connection this throws
 * "database is locked". And open() after a failed reset returns a usable
 * new instance instead of the stale one.
 */

import { Database, Statement } from "bun:sqlite";
import { afterEach, describe, expect, test, vi } from "bun:test";
import * as path from "node:path";
import { AgentStorage } from "@oh-my-pi/pi-coding-agent/session/agent-storage";
import { TempDir } from "@oh-my-pi/pi-utils";

interface SqliteBusyShape extends Error {
	code: string;
	errno: number;
}

function makeBusyError(code: string, errno: number): SqliteBusyShape {
	const err = new Error("database is locked") as SqliteBusyShape;
	err.code = code;
	err.errno = errno;
	return err;
}

function expectExclusiveAccess(dbPath: string): void {
	const observer = new Database(dbPath);
	try {
		observer.run("PRAGMA journal_mode=DELETE");
	} finally {
		observer.close();
	}
}

describe("AgentStorage lifecycle", () => {
	let tempDir: TempDir;

	afterEach(() => {
		vi.restoreAllMocks();
		AgentStorage.resetInstance();
		if (tempDir) {
			try {
				tempDir.removeSync();
			} catch {}
			tempDir = undefined as unknown as TempDir;
		}
	});

	test("open() closes the database when schema init fails, leaving the file lockable", async () => {
		tempDir = TempDir.createSync("@omp-agent-storage-lifecycle-");
		const dbPath = path.join(tempDir.path(), "agent.db");
		// Always-busy: every open attempt dies inside the constructor's schema
		// init; the Database created for that attempt must be closed on the way
		// out, or the leaked connection keeps the file locked afterwards.
		vi.spyOn(Database.prototype, "run").mockImplementation(function (this: Database) {
			throw makeBusyError("SQLITE_BUSY_RECOVERY", 261);
		});
		const sleepSpy = vi.spyOn(Bun, "sleep").mockResolvedValue(undefined);

		await expect(AgentStorage.open(dbPath)).rejects.toThrow("Failed to open agent database");
		expect(sleepSpy).toHaveBeenCalled();

		vi.restoreAllMocks();
		expect(() => expectExclusiveAccess(dbPath)).not.toThrow();
	});

	test("resetInstance() flushes queued perf samples instead of losing them on close", async () => {
		tempDir = TempDir.createSync("@omp-agent-storage-lifecycle-");
		const dbPath = path.join(tempDir.path(), "agent.db");
		const storage = await AgentStorage.open(dbPath);

		// Queued into the deferred drain: the 100ms flush timer is still armed
		// when close runs, so without a synchronous flush the sample would
		// either be dropped or written into the closed database.
		storage.recordModelPerf("openai/gpt-5", { outputTokens: 1000, durationMs: 4000 });
		AgentStorage.resetInstance();

		const reopened = await AgentStorage.open(dbPath);
		const stats = reopened.getModelPerf().get("openai/gpt-5");
		expect(stats?.samples).toBe(1);
		expect(stats?.tps).toBeCloseTo(250, 5);
	});

	test("resetInstance() clears the singleton map even when a close throws", async () => {
		tempDir = TempDir.createSync("@omp-agent-storage-lifecycle-");
		const dbPath = path.join(tempDir.path(), "agent.db");
		const storage = await AgentStorage.open(dbPath);
		storage.recordModelUsage("openai/gpt-5");
		expect(storage.getModelUsageOrder()).toEqual(["openai/gpt-5"]);

		// A finalize error must not interrupt the close pipeline: every
		// remaining statement and the auth store (which closes the shared
		// handle) still run, the first error is rethrown, and the singleton
		// map is cleared — otherwise a later open() reuses a dead instance.
		const realFinalize = Statement.prototype.finalize;
		let throws = 1;
		vi.spyOn(Statement.prototype, "finalize").mockImplementation(function (this: Statement) {
			if (throws > 0) {
				throws--;
				// Release the statement like a real finalize would, then
				// surface the error: cleanup must not be skipped.
				realFinalize.apply(this);
				throw new Error("finalize failed");
			}
			return realFinalize.apply(this);
		});

		expect(() => AgentStorage.resetInstance()).toThrow("finalize failed");
		vi.restoreAllMocks();

		expect(() => expectExclusiveAccess(dbPath)).not.toThrow();

		const reopened = await AgentStorage.open(dbPath);
		expect(reopened).not.toBe(storage);
		expect(reopened.getModelUsageOrder()).toEqual(["openai/gpt-5"]);
	});
});
