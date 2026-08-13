import type { AnyUiMetadata, SettingPath, SettingTab, SubmenuOption } from "../config/settings-schema";
import { getLocale } from ".";
import { ZH_CN_SETTING_TRANSLATIONS } from "./settings-zh-CN";

const ZH_CN_TAB_LABELS = {
	appearance: "外观",
	model: "模型",
	interaction: "交互",
	context: "上下文",
	memory: "记忆",
	files: "文件",
	shell: "Shell",
	tools: "工具",
	tasks: "任务",
	providers: "提供商",
} satisfies Record<SettingTab, string>;

const ZH_CN_GROUP_LABELS: Readonly<Record<string, string>> = {
	Theme: "主题",
	"Status Line": "状态栏",
	Display: "显示",
	Images: "图像",
	Thinking: "推理",
	Sampling: "采样",
	Prompt: "提示词",
	"Retry & Fallback": "重试与回退",
	Advisor: "顾问",
	Prewalk: "预遍历",
	Vision: "视觉",
	Input: "输入",
	Approvals: "审批",
	Notifications: "通知",
	Speech: "语音",
	Collab: "协作",
	"Magic Keywords": "魔法关键词",
	"Startup & Updates": "启动与更新",
	"Power (macOS)": "电源（macOS）",
	Agent: "Agent",
	Git: "Git",
	General: "常规",
	Compaction: "压缩",
	"Rules (TTSR)": "规则（TTSR）",
	Experimental: "实验性",
	"Auto-Learn": "自动学习",
	Mnemopi: "Mnemopi",
	Hindsight: "Hindsight",
	Editing: "编辑",
	Reading: "读取",
	"Read Summaries": "读取摘要",
	LSP: "LSP",
	Bash: "Bash",
	"Eval & Runtimes": "求值与运行时",
	"Available Tools": "可用工具",
	Todos: "待办事项",
	"Grep & Browser": "Grep 与浏览器",
	Computer: "计算机",
	GitHub: "GitHub",
	"Output Limits": "输出限制",
	Execution: "执行",
	"Discovery & MCP": "发现与 MCP",
	Developer: "开发者",
	Modes: "模式",
	Subagents: "子 Agent",
	Isolation: "隔离",
	"Commands & Skills": "命令与 Skills",
	Services: "服务",
	Fireworks: "烟花",
	"Tiny Model": "小模型",
	Protocol: "协议",
	Timeouts: "超时",
	Privacy: "隐私",
};

export function getSettingTabLabel(tab: SettingTab, fallback: string): string {
	return getLocale() === "zh-CN" ? ZH_CN_TAB_LABELS[tab] : fallback;
}

export function getSettingGroupLabel(group: string): string {
	return getLocale() === "zh-CN" ? (ZH_CN_GROUP_LABELS[group] ?? group) : group;
}

export function localizeSettingUi(path: SettingPath, ui: AnyUiMetadata): AnyUiMetadata {
	if (getLocale() !== "zh-CN") return ui;
	const translation = ZH_CN_SETTING_TRANSLATIONS[path];
	if (!translation) return ui;
	const [label, description, optionTranslations] = translation;

	let options = ui.options;
	if (Array.isArray(options) && optionTranslations) {
		options = options.map((option: SubmenuOption) => {
			const localized = optionTranslations[option.value];
			if (!localized) return option;
			return {
				...option,
				label: localized[0],
				description: localized[1] ?? option.description,
			};
		});
	}
	return { ...ui, label, description, options };
}
