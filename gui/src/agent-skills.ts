export const agentHarnesses = [
  { id: "codex", name: "Codex", guide: "https://learn.chatgpt.com/docs/build-skills", next: "Ask Codex to use $allmystuff." },
  { id: "claude-code", name: "Claude Code", guide: "https://code.claude.com/docs/en/skills", next: "Run /allmystuff in Claude Code." },
  { id: "gemini-cli", name: "Gemini CLI", guide: "https://geminicli.com/docs/cli/skills/", next: "Run /skills reload, then ask Gemini to use allmystuff." },
  { id: "opencode", name: "OpenCode", guide: "https://opencode.ai/docs/skills/", next: "Ask OpenCode to load the allmystuff skill." },
  { id: "copilot-cli", name: "GitHub Copilot CLI", guide: "https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills", next: "Run /skills reload, then ask Copilot to use allmystuff." },
  { id: "cursor", name: "Cursor", guide: "https://cursor.com/docs/skills", next: "Start an Agent chat and choose /allmystuff." },
  { id: "openclaw", name: "OpenClaw", guide: "https://docs.openclaw.ai/tools/skills", next: "Start a new session and ask OpenClaw to use allmystuff." },
] as const;

export type AgentHarnessId = typeof agentHarnesses[number]["id"];
export type AgentSkillIntegration = {
  id: AgentHarnessId;
  detected: boolean;
  installed: boolean;
  path: string;
};

export const agentSkillSource = "https://github.com/mrjeeves/AllMyStuff/blob/main/skills/allmystuff/SKILL.md";
export const agentSetupPrompt = `Install the AllMyStuff skill from ${agentSkillSource} for this agent. If already installed, compare it with the source and preserve local edits. Once loaded, check which devices I can reach from here. Ask before installing software or changing access.`;
