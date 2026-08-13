import { describe, expect, it } from "bun:test";
import { daemonBrokerEndpoint } from "../src/launch/paths";
import { lspMuxEndpoint } from "../src/lsp/mux/protocol";

describe("omp-zh local endpoint identity", () => {
	it("does not share Windows named pipes with official omp", () => {
		const projectDir = "C:\\work\\project";
		const runtimeDir = "C:\\runtime";

		expect(daemonBrokerEndpoint(projectDir, runtimeDir, "win32")).toMatch(/^\\\\\.\\pipe\\omp-zh-daemon-/);
		expect(lspMuxEndpoint(projectDir, runtimeDir, "win32")).toMatch(/^\\\\\.\\pipe\\omp-zh-lsp-mux-/);
	});
});
