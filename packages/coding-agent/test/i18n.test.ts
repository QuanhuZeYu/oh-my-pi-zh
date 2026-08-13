import { afterEach, describe, expect, it } from "bun:test";
import { type AnyUiMetadata, SETTINGS_SCHEMA, type SettingPath } from "../src/config/settings-schema";
import { DEFAULT_LOCALE, getLocale, getLocaleRevision, resetI18nForTest, setLocale, t } from "../src/i18n";
import { getSettingGroupLabel, getSettingTabLabel, localizeSettingUi } from "../src/i18n/settings";
import { ZH_CN_SETTING_TRANSLATIONS } from "../src/i18n/settings-zh-CN";

const LANGUAGE_UI: AnyUiMetadata = {
	tab: "appearance",
	group: "General",
	label: "Interface Language",
	description: "Display language for the terminal interface",
	options: [
		{ value: "en", label: "English" },
		{ value: "zh-CN", label: "Simplified Chinese" },
	],
};

const THEME_UI: AnyUiMetadata = {
	tab: "appearance",
	group: "Theme",
	label: "Dark Theme",
	description: "Theme used when the terminal has a dark background",
	options: "runtime",
};

describe("i18n locale state", () => {
	afterEach(() => {
		resetI18nForTest();
	});

	it("defaults to Simplified Chinese", () => {
		expect(getLocale()).toBe(DEFAULT_LOCALE);
		expect(getLocale()).toBe("zh-CN");
		expect(t("settings.title")).toBe("设置");
	});

	it("switches to English and back", () => {
		expect(setLocale("en")).toBe("en");
		expect(t("settings.title")).toBe("Settings");

		expect(setLocale("zh-CN")).toBe("zh-CN");
		expect(getLocale()).toBe("zh-CN");
		expect(t("settings.title")).toBe("设置");
		expect(t("settings.tabs.plugins")).toBe("插件");
	});

	it("rejects unknown locales and resets to the fork default", () => {
		setLocale("en");
		expect(setLocale("fr")).toBe("zh-CN");
		expect(getLocale()).toBe("zh-CN");
	});

	it("applies function-form messages with arguments", () => {
		setLocale("en");
		expect(t("settings.search.matches", 1)).toBe("1 match");
		expect(t("settings.search.matches", 3)).toBe("3 matches");

		setLocale("zh-CN");
		expect(t("settings.search.matches", 1)).toBe("1 项匹配");
		expect(t("settings.providerLimits.limit", 5)).toBe("上限：5");
		expect(t("settings.providerLimits.editorTitle", "openai")).toBe("最大并发请求数：openai");
	});

	it("bumps the locale revision on every effective change (cache invalidation)", () => {
		const r0 = getLocaleRevision();
		setLocale("en");
		expect(getLocaleRevision()).toBeGreaterThan(r0);
		const r1 = getLocaleRevision();
		setLocale("en");
		expect(getLocaleRevision()).toBe(r1);
		expect(setLocale("zh-CN")).toBe("zh-CN");
		expect(getLocaleRevision()).toBeGreaterThan(r1);
	});

	it("resetI18nForTest restores Simplified Chinese and bumps the revision", () => {
		setLocale("en");
		const r = getLocaleRevision();
		resetI18nForTest();
		expect(getLocale()).toBe("zh-CN");
		expect(getLocaleRevision()).toBeGreaterThan(r);
	});
});

describe("i18n settings helpers", () => {
	afterEach(() => {
		resetI18nForTest();
	});

	it("localizes tab labels only in zh-CN", () => {
		setLocale("en");
		expect(getSettingTabLabel("appearance", "Appearance")).toBe("Appearance");
		expect(getSettingTabLabel("interaction", "Interaction")).toBe("Interaction");
		setLocale("zh-CN");
		expect(getSettingTabLabel("appearance", "Appearance")).toBe("外观");
		expect(getSettingTabLabel("interaction", "Interaction")).toBe("交互");
		expect(getSettingTabLabel("providers", "Providers")).toBe("提供商");
	});

	it("localizes group labels with an English fallback for unknown groups", () => {
		setLocale("en");
		expect(getSettingGroupLabel("Theme")).toBe("Theme");
		setLocale("zh-CN");
		expect(getSettingGroupLabel("Theme")).toBe("主题");
		expect(getSettingGroupLabel("Status Line")).toBe("状态栏");
		expect(getSettingGroupLabel("No Such Group")).toBe("No Such Group");
	});

	it("localizes the tui.language setting metadata and option labels", () => {
		setLocale("zh-CN");
		const ui = localizeSettingUi("tui.language", LANGUAGE_UI);
		expect(ui.label).toBe("界面语言");
		expect(Array.isArray(ui.options)).toBe(true);
		const options = ui.options as ReadonlyArray<{ value: string; label: string }>;
		const zh = options.find(option => option.value === "zh-CN");
		const en = options.find(option => option.value === "en");
		expect(zh?.label).toBe("简体中文");
		expect(en?.label).toBe("English");
	});

	it("falls back to the supplied English metadata when no translation exists", () => {
		setLocale("zh-CN");
		const ui = localizeSettingUi("shellPath", THEME_UI);
		expect(ui.label).toBe("Dark Theme");
	});

	it("covers every schema UI entry and preserves every static option value", () => {
		setLocale("zh-CN");
		let settingCount = 0;
		let optionCount = 0;

		for (const path of Object.keys(SETTINGS_SCHEMA) as SettingPath[]) {
			const definition = SETTINGS_SCHEMA[path];
			if (!("ui" in definition)) continue;
			settingCount++;
			const source = definition.ui as AnyUiMetadata;
			const translation = ZH_CN_SETTING_TRANSLATIONS[path];
			if (!translation) throw new Error(`Missing zh-CN setting translation: ${path}`);

			const localized = localizeSettingUi(path, source);
			expect(localized.label, path).toBe(translation[0]);
			expect(localized.description, path).toBe(translation[1]);

			if (!Array.isArray(source.options)) continue;
			expect(Array.isArray(localized.options), path).toBe(true);
			const localizedOptions = localized.options as ReadonlyArray<{
				value: string;
				label: string;
				description?: string;
			}>;
			expect(
				localizedOptions.map(option => option.value),
				path,
			).toEqual(source.options.map(option => option.value));
			for (const option of localizedOptions) {
				optionCount++;
				const optionTranslation = translation[2]?.[option.value];
				if (!optionTranslation) throw new Error(`Missing zh-CN option translation: ${path}:${option.value}`);
				expect(option.label, `${path}:${option.value}`).toBe(optionTranslation[0]);
				if (source.options.find(sourceOption => sourceOption.value === option.value)?.description) {
					expect(option.description, `${path}:${option.value}`).toBe(optionTranslation[1]);
				}
			}
		}

		expect(settingCount).toBeGreaterThan(0);
		expect(optionCount).toBeGreaterThan(0);
	});
});

describe("i18n chrome and plugin strings", () => {
	afterEach(() => {
		resetI18nForTest();
	});

	it("localizes search, value, record-error, and plugin chrome in both locales", () => {
		setLocale("en");
		expect(t("select.noMatchingSettings")).toBe("  No matching settings");
		expect(t("select.noMatchHint")).toBe("  Backspace to edit search · Esc to cancel");
		expect(t("settings.value.true")).toBe("true");
		expect(t("settings.value.false")).toBe("false");
		expect(t("settings.recordJsonInvalid", "retry.fallbackChains")).toBe(
			"Invalid record JSON for retry.fallbackChains",
		);
		expect(t("plugin.list.empty")).toBe("  No plugins installed");
		expect(t("plugin.list.featureCount", 2, 3)).toBe("2/3 features");
		expect(t("plugin.detail.enabled")).toBe("Enabled");
		expect(t("plugin.detail.featureDescription", "hooks")).toBe("Enable hooks feature");
		expect(t("plugin.detail.configDescription", "apiUrl")).toBe("Configure apiUrl");
		expect(t("plugin.detail.selectValueDescription", "mode")).toBe("Select value for mode");
		expect(t("plugin.detail.notSet")).toBe("(not set)");
		expect(t("plugin.marketplace.shadowedBy", "project")).toBe("shadowed by project");
		expect(t("plugin.marketplace.unknown")).toBe("(unknown)");
		expect(t("plugin.config.typeHint", "number")).toBe("Type: number");

		setLocale("zh-CN");
		expect(t("select.noMatchingSettings")).toBe("  没有匹配的设置");
		expect(t("select.noMatchHint")).toBe("  Backspace 编辑搜索 · Esc 取消");
		expect(t("settings.value.true")).toBe("开");
		expect(t("settings.value.false")).toBe("关");
		expect(t("settings.recordJsonInvalid", "retry.fallbackChains")).toBe("retry.fallbackChains 的 record JSON 无效");
		expect(t("plugin.list.empty")).toBe("  尚未安装插件");
		expect(t("plugin.list.featureCount", 2, 3)).toBe("2/3 个功能");
		expect(t("plugin.detail.enabled")).toBe("已启用");
		expect(t("plugin.detail.featureDescription", "hooks")).toBe("启用 hooks 功能");
		expect(t("plugin.detail.configDescription", "apiUrl")).toBe("配置 apiUrl");
		expect(t("plugin.detail.selectValueDescription", "mode")).toBe("为 mode 选择值");
		expect(t("plugin.detail.notSet")).toBe("（未设置）");
		expect(t("plugin.marketplace.shadowedBy", "project")).toBe("被 project 遮蔽");
		expect(t("plugin.marketplace.unknown")).toBe("（未知）");
		expect(t("plugin.config.typeHint", "number")).toBe("类型：number");
	});
});
