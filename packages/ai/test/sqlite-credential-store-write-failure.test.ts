/**
 * Persistence-mutation failure contract for SqliteAuthCredentialStore.
 *
 * `updateAuthCredential`, `deleteAuthCredential`, and
 * `deleteAuthCredentialsForProvider` persist credential changes; swallowing
 * their storage errors (BUSY, CORRUPT, …) silently diverged AuthStorage's
 * in-memory snapshot from disk and kept the corruption latch from ever
 * firing. The store must surface these failures so upper layers can react.
 *
 * The failure paths are real: a BEFORE UPDATE trigger aborts the write inside
 * bun:sqlite itself, so the surfaced error is the one a damaged store would
 * produce — not a fabricated exception.
 */

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AuthStorage, SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai";
import { removeWithRetries } from "../../utils/src/temp";

describe("SqliteAuthCredentialStore persistence failure surfacing", () => {
	let tempDir = "";

	beforeEach(async () => {
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "pi-ai-cred-write-fail-"));
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		if (tempDir) {
			await removeWithRetries(tempDir);
			tempDir = "";
		}
	});

	async function openStoreWithFailingUpdates(): Promise<{
		store: SqliteAuthCredentialStore;
		rows: Array<{ id: number }>;
	}> {
		const dbPath = path.join(tempDir, "agent.db");
		const store = await SqliteAuthCredentialStore.open(dbPath);
		store.saveApiKey("anthropic", "sk-ant-old");
		const rows = store.listAuthCredentials("anthropic");
		// Real failure path: every UPDATE on auth_credentials aborts inside
		// SQLite. All three methods under test disable/update via UPDATE.
		const db = new Database(dbPath);
		try {
			db.run(`
				CREATE TRIGGER fail_auth_credential_write
				BEFORE UPDATE ON auth_credentials
				BEGIN
					SELECT RAISE(ABORT, 'forced credential write failure');
				END;
			`);
		} finally {
			db.close();
		}
		return { store, rows };
	}

	test("updateAuthCredential rethrows the underlying failure", async () => {
		const { store, rows } = await openStoreWithFailingUpdates();
		try {
			const row = rows[0];
			if (!row) throw new Error("expected seeded credential row");
			expect(() => store.updateAuthCredential(row.id, { type: "api_key", key: "sk-ant-new" })).toThrow(
				"forced credential write failure",
			);
		} finally {
			store.close();
		}
	});

	test("deleteAuthCredential rethrows the underlying failure", async () => {
		const { store, rows } = await openStoreWithFailingUpdates();
		try {
			const row = rows[0];
			if (!row) throw new Error("expected seeded credential row");
			expect(() => store.deleteAuthCredential(row.id, "deleted by user")).toThrow("forced credential write failure");
		} finally {
			store.close();
		}
	});

	test("deleteAuthCredentialsForProvider rethrows the underlying failure", async () => {
		const { store } = await openStoreWithFailingUpdates();
		try {
			expect(() => store.deleteAuthCredentialsForProvider("anthropic", "deleted by user")).toThrow(
				"forced credential write failure",
			);
		} finally {
			store.close();
		}
	});

	test("AuthStorage.remove surfaces the store failure to its caller", async () => {
		const { store, rows } = await openStoreWithFailingUpdates();
		expect(rows).toHaveLength(1);
		const auth = new AuthStorage(store);
		try {
			await expect(auth.remove("anthropic")).rejects.toThrow("forced credential write failure");
			// The failed mutation tore nothing down: the persisted row is still
			// present, so the caller can retry instead of diverging from disk.
			expect(store.listAuthCredentials("anthropic")).toHaveLength(1);
		} finally {
			auth.close();
		}
	});
});
