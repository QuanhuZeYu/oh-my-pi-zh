import { afterEach, describe, expect, it, vi } from "bun:test";
import { getLatestRelease, runUpdateCommand } from "../../src/cli/update-cli";

type FetchInput = string | URL | Request;
type FetchInit = RequestInit | BunFetchRequestInit;

describe("runUpdateCommand fetch cancellation", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("checks release metadata with a timeout signal", async () => {
		let requestSignal: AbortSignal | undefined;
		let requestUrl: string | undefined;
		vi.spyOn(console, "log").mockImplementation(() => {});
		const fetchStub = Object.assign(
			async (input: FetchInput, init?: FetchInit) => {
				requestUrl = String(input);
				requestSignal = init?.signal ?? undefined;
				return Response.json({
					tag_name: "v999.0.0-zh.1",
					draft: false,
					prerelease: false,
				});
			},
			{ preconnect: globalThis.fetch.preconnect },
		);
		vi.spyOn(globalThis, "fetch").mockImplementation(fetchStub);

		await runUpdateCommand({ force: false, check: true });

		expect(requestUrl).toBe("https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/latest");
		expect(requestSignal).toBeInstanceOf(AbortSignal);
	});
});

describe("getLatestRelease authentication", () => {
	it("uses a configured GitHub token and preserves the fork release suffix", async () => {
		const authorizations: Array<string | null> = [];
		const fetchStub = Object.assign(
			async (_input: FetchInput, init?: FetchInit) => {
				authorizations.push(new Headers(init?.headers).get("Authorization"));
				return Response.json({
					tag_name: "v17.2.12-zh.1",
					draft: false,
					prerelease: false,
				});
			},
			{ preconnect: globalThis.fetch.preconnect },
		);

		await expect(getLatestRelease(fetchStub, "test-token")).resolves.toEqual({
			tag: "v17.2.12-zh.1",
			version: "17.2.12-zh.1",
		});
		expect(authorizations).toEqual(["Bearer test-token"]);
	});

	it("explains anonymous GitHub API rate limits", async () => {
		const fetchStub = Object.assign(async () => new Response(null, { status: 403 }), {
			preconnect: globalThis.fetch.preconnect,
		});

		await expect(getLatestRelease(fetchStub, undefined)).rejects.toThrow("set GITHUB_TOKEN or GH_TOKEN");
	});
});
