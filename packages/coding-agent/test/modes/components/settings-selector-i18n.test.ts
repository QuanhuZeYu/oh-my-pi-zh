import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { resetSettingsForTest, Settings, settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { SettingsSelectorComponent } from "@oh-my-pi/pi-coding-agent/modes/components/settings-selector";
import { initTheme } from "@oh-my-pi/pi-coding-agent/modes/theme/theme";

beforeAll(async () => {
	await initTheme();
});

let geometryStub: { restore(): void } | undefined;

beforeEach(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
	// The fork default is zh-CN; these tests observe both locales through the
	// live tui.language switch instead of pinning one.
	geometryStub = stubStdoutGeometry(120);
});

afterEach(() => {
	resetSettingsForTest();
	geometryStub?.restore();
	geometryStub = undefined;
});

function stubStdoutGeometry(cols: number): { restore(): void } {
	const rowsDesc = Object.getOwnPropertyDescriptor(process.stdout, "rows");
	const colsDesc = Object.getOwnPropertyDescriptor(process.stdout, "columns");
	const rows = 40;
	Object.defineProperty(process.stdout, "rows", { configurable: true, get: () => rows, set: () => {} });
	Object.defineProperty(process.stdout, "columns", { configurable: true, get: () => cols, set: () => {} });
	const restoreOne = (key: "rows" | "columns", desc: PropertyDescriptor | undefined) => {
		if (desc) Object.defineProperty(process.stdout, key, desc);
	};
	return {
		restore() {
			restoreOne("rows", rowsDesc);
			restoreOne("columns", colsDesc);
		},
	};
}

function createSelector(): SettingsSelectorComponent {
	return new SettingsSelectorComponent(
		{
			availableThinkingLevels: [],
			thinkingLevel: undefined,
			availableThemes: ["dark"],
			providers: [],
			cwd: process.cwd(),
		},
		{
			onChange: () => {},
			onCancel: () => {},
		},
	);
}

const strip = (line: string): string => line.replace(/\x1b\[[0-9;]*m/g, "");

function renderPlain(comp: SettingsSelectorComponent): string {
	return comp.render(120).map(strip).join("\n");
}

describe("SettingsSelectorComponent locale switching", () => {
	it("switches the interface language immediately from the settings row and back", () => {
		const comp = createSelector();

		// zh-CN default: the language row and tab chrome render localized.
		for (const ch of "tui.language") comp.handleInput(ch);
		const zhSearch = renderPlain(comp);
		expect(zhSearch).toContain("界面语言");

		// Open the language submenu and pick English (current value zh-CN
		// occupies index 1, so one step up reaches the en option).
		comp.handleInput("\n");
		comp.handleInput("\x1b[A");
		comp.handleInput("\n");

		// The still-open search list re-renders under the new locale.
		const enSearch = renderPlain(comp);
		expect(enSearch).toContain("Interface Language");
		expect(enSearch).not.toContain("界面语言");
		expect(enSearch).toContain("Settings");

		// Leaving search lands on the appearance tab, still in English.
		comp.handleInput("\x1b");
		const enTab = renderPlain(comp);
		expect(enTab).toContain("Interface Language");
		expect(enTab).toContain("Appearance");

		// Switch back to zh-CN through the same row (en is now preselected).
		comp.handleInput("\n");
		comp.handleInput("\x1b[B");
		comp.handleInput("\n");
		const zhTab = renderPlain(comp);
		expect(zhTab).toContain("界面语言");
		expect(zhTab).toContain("外观");
		expect(zhTab).not.toContain("Interface Language");
	});

	it("refreshes the no-match search chrome after a live locale switch", () => {
		const comp = createSelector();

		// zh-CN: gibberish produces the localized empty result message.
		for (const ch of "zzqqxx") comp.handleInput(ch);
		const zhNoMatch = renderPlain(comp);
		expect(zhNoMatch).toContain("没有匹配的设置");

		// Restart the search, then switch locale from inside the search UI.
		comp.handleInput("\x1b");
		for (const ch of "tui.language") comp.handleInput(ch);
		comp.handleInput("\n");
		comp.handleInput("\x1b[A");
		comp.handleInput("\n");
		expect(renderPlain(comp)).toContain("Interface Language");

		// Append garbage to the live query: the refreshed no-match chrome
		// must follow the new locale instead of the strings captured at search start.
		for (const ch of "qqzz") comp.handleInput(ch);
		const enNoMatch = renderPlain(comp);
		expect(enNoMatch).toContain("No matching settings");
		expect(enNoMatch).not.toContain("没有匹配的设置");
	});

	it("localizes boolean row values through display labels while raw values stay true/false", () => {
		const comp = createSelector();

		for (const ch of "block images") comp.handleInput(ch);
		const zhOff = renderPlain(comp);
		expect(zhOff).toContain("阻止发送图像");
		expect(zhOff).toContain("关");
		expect(zhOff).not.toContain("false");

		// Enter cycles the raw value; the callback contract is untouched.
		comp.handleInput("\n");
		expect(settings.get("images.blockImages")).toBe(true);
		const zhOn = renderPlain(comp);
		expect(zhOn).toContain("开");

		// Leave search, then switch the interface language to English through
		// the language row's own submenu.
		comp.handleInput("\x1b");
		for (const ch of "tui.language") comp.handleInput(ch);
		comp.handleInput("\n");
		comp.handleInput("\x1b[A");
		comp.handleInput("\n");
		comp.handleInput("\x1b"); // end search; land on the appearance tab
		const enTab = renderPlain(comp);
		expect(enTab).toContain("Interface Language");
		expect(enTab).toContain("true");
	});
});
