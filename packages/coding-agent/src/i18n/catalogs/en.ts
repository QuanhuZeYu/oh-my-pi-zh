export const EN_MESSAGES = {
	"settings.title": "Settings",
	"settings.preview": "Preview:",
	"settings.previewUnavailable": "(preview not available)",
	"settings.tabs.plugins": "Plugins",
	"settings.search.matches": (count: number) => (count === 1 ? "1 match" : `${count} matches`),
	"settings.search.noMatches": "No matching settings",
	"settings.footer.search": "Enter to change · Tab to jump tabs · Esc to exit search",
	"settings.footer.plugins": "Tab to switch tabs · Esc to close",
	"settings.footer.section": "↑/↓ to jump sections · Tab/Enter to settings · ←/→ to switch tabs · Esc to close",
	"settings.footer.mainWithSections":
		"Enter/Space to change · Tab to jump sections · ←/→ to switch tabs · Type to search · Esc to close",
	"settings.footer.main": "Enter/Space to change · Tab to switch tabs · Type to search · Esc to close",
	"settings.submenu.preview": "Preview:",
	"settings.submenu.selectHint": "  Enter to select · Esc to go back",
	"settings.submenu.textHint": "  Enter to save · Esc to cancel · Clear field to unset",
	"settings.multiselect.hint": "  Enter/Space to toggle · Esc to go back",
	"settings.multiselect.orderedHint": "  Enter/Space to toggle · ←/→ move · 1-9 place at position · Esc to go back",
	"settings.providerLimits.title": "Max In-Flight Requests",
	"settings.providerLimits.description":
		"Select a provider, enter a positive number to cap concurrent LLM requests, or clear it for unlimited.",
	"settings.providerLimits.unlimited": "Unlimited",
	"settings.providerLimits.limit": (limit: number) => `Limit: ${limit}`,
	"settings.providerLimits.clearAll": "Clear all limits",
	"settings.providerLimits.clearAllDescription": "Make every provider unlimited",
	"settings.providerLimits.editHint": "  Enter to edit provider · Esc to go back",
	"settings.providerLimits.editorTitle": (provider: string) => `Max In-Flight Requests: ${provider}`,
	"settings.providerLimits.editorDescription":
		"Enter a positive number. Decimals round down. Clear the field to make this provider unlimited.",
	"settings.providerLimits.invalid": "Limit must be a positive number.",
	"settings.value.default": "default",
	"settings.value.none": "none",
	"settings.value.true": "true",
	"settings.value.false": "false",
	"settings.recordJsonInvalid": (path: string) => `Invalid record JSON for ${path}`,
	"select.noMatches": "  No matching items",
	"select.noMatchingSettings": "  No matching settings",
	"select.noMatchHint": "  Backspace to edit search · Esc to cancel",
	"select.search": (query: string) => `  Search: ${query}`,
	"select.typeToSearch": "  Type to search",
	"plugin.list.empty": "  No plugins installed",
	"plugin.list.installNpmHint": (app: string) => `  Install npm plugins:        ${app} plugin install <package>`,
	"plugin.list.installMarketplaceHint": (app: string) =>
		`  Install marketplace plugins: ${app} plugin install <name>@<marketplace>`,
	"plugin.list.hint": "  Enter to configure · Esc to go back",
	"plugin.list.featureCount": (enabled: number, total: number) => `${enabled}/${total} features`,
	"plugin.detail.enabled": "Enabled",
	"plugin.detail.enabledDescription": "Enable or disable this plugin",
	"plugin.detail.marketplaceEnabledDescription": "Enable or disable this marketplace plugin",
	"plugin.detail.featureDescription": (feature: string) => `Enable ${feature} feature`,
	"plugin.detail.configDescription": (key: string) => `Configure ${key}`,
	"plugin.detail.selectValueDescription": (key: string) => `Select value for ${key}`,
	"plugin.detail.notSet": "(not set)",
	"plugin.detail.hint": "  Enter to edit · Esc to go back",
	"plugin.marketplace.shadowedBy": (scope: string) => `shadowed by ${scope}`,
	"plugin.marketplace.versionLabel": "version",
	"plugin.marketplace.scopeLabel": "scope",
	"plugin.marketplace.installPathLabel": "install path",
	"plugin.marketplace.installedAtLabel": "installed at",
	"plugin.marketplace.lastUpdatedLabel": "last updated",
	"plugin.marketplace.gitShaLabel": "git sha",
	"plugin.marketplace.unknown": "(unknown)",
	"plugin.marketplace.hint": "  Enter to toggle · Esc to go back",
	"plugin.config.typeHint": (type: string) => `Type: ${type}`,
	"plugin.config.selectHint": "  Enter to select · Esc to cancel",
	"plugin.config.saveHint": "  Enter to save · Esc to cancel",
} as const;

type EnglishMessages = typeof EN_MESSAGES;

export type MessageCatalog = {
	[K in keyof EnglishMessages]: EnglishMessages[K] extends (...args: infer A) => string
		? (...args: A) => string
		: string;
};

export type MessageKey = keyof MessageCatalog;
