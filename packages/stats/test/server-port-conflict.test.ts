import { afterEach, describe, expect, it } from "bun:test";
import { networkInterfaces } from "node:os";
import { connect, type Subprocess } from "bun";
import {
	hasStatsDashboardIdentity,
	STATS_DASHBOARD_HEADER,
	STATS_DASHBOARD_HOSTNAME,
	STATS_DASHBOARD_SECURITY_VERSION,
} from "../src/port-conflict";
import { startServer } from "../src/server";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("@pi-stats-port-conflict-");

/**
 * Directly probe a TCP endpoint, bypassing any configured HTTP proxy so the
 * loopback-only bind is asserted against the real listener rather than a proxy
 * response. Resolves true when the connection is accepted, false when refused.
 */
async function tcpConnects(hostname: string, port: number): Promise<boolean> {
	try {
		const socket = await connect({ hostname, port, socket: { data() {}, open() {}, close() {}, error() {} } });
		socket.end();
		return true;
	} catch {
		return false;
	}
}

const holderProcesses: Array<Subprocess<"ignore", "pipe", "pipe">> = [];

async function startBunHolder(
	responseExpr: string,
	options?: { hostname?: string; statsOwned?: boolean; devEntryPath?: string },
) {
	const hostname = options?.hostname ?? STATS_DASHBOARD_HOSTNAME;
	const reservation = Bun.serve({
		port: 0,
		hostname: STATS_DASHBOARD_HOSTNAME,
		fetch: () => new Response("reserved"),
	});
	const port = reservation.port;
	reservation.stop(true);

	const source = `Bun.serve({ port: ${port}, hostname: "${hostname}", fetch: () => ${responseExpr} }); process.stdout.write("ready"); await Promise.withResolvers().promise;`;
	const args = [process.execPath, "-e", source];
	if (options?.statsOwned) args.push("omp-zh-stats");
	if (options?.devEntryPath) args.push(options.devEntryPath);
	const child = Bun.spawn(args, {
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	holderProcesses.push(child);

	const reader = child.stdout.getReader();
	const ready = await reader.read();
	reader.releaseLock();
	if (!ready.done && new TextDecoder().decode(ready.value) === "ready") {
		return { child, port };
	}

	await child.exited;
	const stderr = await new Response(child.stderr).text();
	throw new Error(`Holder failed to listen on port ${port}: ${stderr}`);
}

afterEach(async () => {
	for (const child of holderProcesses) {
		child.kill();
		await child.exited;
	}
	holderProcesses.length = 0;
});

describe("startServer access", () => {
	it("only serves loopback requests without cross-origin access", async () => {
		const server = await startServer(0);

		try {
			expect(server.hostname).toBe(STATS_DASHBOARD_HOSTNAME);
			const response = await fetch(`http://${server.hostname}:${server.port}/api/stats/models`);
			expect(response.status).toBe(200);
			expect(response.headers.get(STATS_DASHBOARD_HEADER)).toBe(STATS_DASHBOARD_SECURITY_VERSION);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
			await response.body?.cancel();

			let nonLoopbackHostname: string | undefined;
			const interfaces = networkInterfaces();
			for (const name in interfaces) {
				const addresses = interfaces[name] ?? [];
				for (const address of addresses) {
					if (address.family === "IPv4" && !address.internal) {
						nonLoopbackHostname = address.address;
						break;
					}
				}
				if (nonLoopbackHostname) break;
			}
			expect(nonLoopbackHostname).toBeDefined();
			expect(await tcpConnects(server.hostname, server.port)).toBe(true);
			if (nonLoopbackHostname) {
				expect(await tcpConnects(nonLoopbackHostname, server.port)).toBe(false);
			}
		} finally {
			server.stop();
		}
	});
});

describe("startServer port conflicts", () => {
	it("reuses a live stats dashboard identified by its header", async () => {
		const existing = Bun.serve({
			port: 0,
			hostname: STATS_DASHBOARD_HOSTNAME,
			fetch: request =>
				new URL(request.url).pathname === "/api/stats/models"
					? Response.json([], { headers: { [STATS_DASHBOARD_HEADER]: STATS_DASHBOARD_SECURITY_VERSION } })
					: new Response("dashboard"),
		});

		try {
			const server = await startServer(existing.port);
			expect(server.port).toBe(existing.port);
			server.stop();

			// The existing dashboard is untouched: it still answers on the port.
			const response = await fetch(`http://${STATS_DASHBOARD_HOSTNAME}:${existing.port}/api/stats/models`);
			expect(response.status).toBe(200);
			expect(response.headers.get(STATS_DASHBOARD_HEADER)).toBe(STATS_DASHBOARD_SECURITY_VERSION);
			await response.body?.cancel();
		} finally {
			existing.stop(true);
		}
	});

	for (const fixture of [
		{
			name: "reclaims a version 1 dashboard with wildcard CORS",
			response: `Response.json([], { headers: { "${STATS_DASHBOARD_HEADER}": "1", "Access-Control-Allow-Origin": "*" } })`,
			hostname: "0.0.0.0",
		},
		{
			name: "reclaims a headerless legacy dashboard",
			response: "Response.json([])",
			hostname: STATS_DASHBOARD_HOSTNAME,
		},
	]) {
		it(fixture.name, async () => {
			const holder = await startBunHolder(fixture.response, {
				hostname: fixture.hostname,
				statsOwned: true,
			});
			const server = await startServer(holder.port);

			try {
				expect(await holder.child.exited).not.toBe(0);
				const response = await fetch(`http://${STATS_DASHBOARD_HOSTNAME}:${server.port}/api/stats/models`);
				expect(response.headers.get(STATS_DASHBOARD_HEADER)).toBe(STATS_DASHBOARD_SECURITY_VERSION);
				expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
				await response.body?.cancel();
			} finally {
				server.stop();
			}
		});
	}

	it("refuses to stop a foreign 200 responder", async () => {
		const holder = await startBunHolder('Response.json({ app: "spa" })');

		await expect(startServer(holder.port)).rejects.toThrow("not identifiable as an omp-zh stats dashboard");
		expect(holder.child.exitCode).toBeNull();
		const response = await fetch(`http://${STATS_DASHBOARD_HOSTNAME}:${holder.port}/api/stats/models`);
		expect(await response.json()).toEqual({ app: "spa" });
	});

	it("does not reuse or stop an official omp dashboard", async () => {
		const holder = await startBunHolder('Response.json([], { headers: { "x-omp-stats-dashboard": "2" } })');

		await expect(startServer(holder.port)).rejects.toThrow("not identifiable as an omp-zh stats dashboard");
		expect(holder.child.exitCode).toBeNull();
	});

	it("refuses to stop an unrelated Bun listener that fails the probe", async () => {
		const holder = await startBunHolder('new Response("foreign", { status: 404 })');

		await expect(startServer(holder.port)).rejects.toThrow("not identifiable as an omp-zh stats dashboard");
		expect(holder.child.exitCode).toBeNull();
	});

	it("reclaims an unresponsive confirmed stats listener", async () => {
		const holder = await startBunHolder('new Response("holder", { status: 404 })', { statsOwned: true });
		const server = await startServer(holder.port);

		try {
			expect(server.port).toBe(holder.port);
			expect(await holder.child.exited).not.toBe(0);
		} finally {
			server.stop();
		}
	});

	it("reclaims a dev-entry dashboard identified by its source entry path", async () => {
		const holder = await startBunHolder('new Response("holder", { status: 404 })', {
			devEntryPath: "packages/stats/src/index.ts",
		});
		const server = await startServer(holder.port);

		try {
			expect(server.port).toBe(holder.port);
			expect(await holder.child.exited).not.toBe(0);
		} finally {
			server.stop();
		}
	});

	it("refuses to stop a Bun listener whose entry path only resembles the stats dev entry", async () => {
		const holder = await startBunHolder('new Response("foreign", { status: 404 })', {
			devEntryPath: "packages/stats/src/index.tsx",
		});

		await expect(startServer(holder.port)).rejects.toThrow("not identifiable as an omp-zh stats dashboard");
		expect(holder.child.exitCode).toBeNull();
	});
});

describe("stats dashboard identity classification", () => {
	it("recognizes the dev entry with POSIX separators and quoting", () => {
		expect(hasStatsDashboardIdentity("bun", "bun packages/stats/src/index.ts")).toBe(true);
		expect(hasStatsDashboardIdentity("bun", "bun /home/dev/omp-zh/packages/stats/src/index.ts")).toBe(true);
		expect(hasStatsDashboardIdentity("bun", '"bun" "/home/dev/omp-zh/packages/stats/src/index.ts" --port 8080')).toBe(
			true,
		);
		expect(hasStatsDashboardIdentity("bun", "bun ./packages/stats/src/index.ts")).toBe(true);
	});

	it("recognizes the dev entry with Windows separators and quoting", () => {
		expect(hasStatsDashboardIdentity("bun.exe", "bun packages\\stats\\src\\index.ts")).toBe(true);
		expect(
			hasStatsDashboardIdentity(
				"bun.exe",
				'"C:\\Program Files\\bun\\bun.exe" "D:\\Code\\omp-zh\\packages\\stats\\src\\index.ts"',
			),
		).toBe(true);
		expect(
			hasStatsDashboardIdentity(
				"bun.exe",
				"C:\\Apps\\bun.exe D:\\Code\\omp-zh\\packages\\stats\\src\\index.ts --port 8080",
			),
		).toBe(true);
	});

	it("keeps recognizing the omp-zh-stats binary identity", () => {
		expect(hasStatsDashboardIdentity("omp-zh-stats", "omp-zh-stats")).toBe(true);
		expect(hasStatsDashboardIdentity("bun", "bun omp-zh-stats --port 8080")).toBe(true);
		expect(hasStatsDashboardIdentity("omp-zh", "omp-zh stats --port 8080")).toBe(true);
	});

	it("only matches the complete dev entry path", () => {
		expect(hasStatsDashboardIdentity("bun", "bun packages/stats/src/index.tsx")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "bun packages/stats/src/index.ts.bak")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "bun mypackages/stats/src/index.ts")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "bun packages/stats/index.ts")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "bun stats/src/index.ts")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "bun packages\\stats\\src\\index.tsx")).toBe(false);
	});

	it("does not classify unrelated bun command lines as stats dashboards", () => {
		expect(hasStatsDashboardIdentity("bun", "bun -e 'Bun.serve({ port: 1234 })'")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "bun scripts/dev-server.ts")).toBe(false);
		expect(hasStatsDashboardIdentity("bun", "")).toBe(false);
	});
});
