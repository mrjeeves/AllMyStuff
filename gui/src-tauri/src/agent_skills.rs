use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

const SKILL: &[u8] = include_bytes!("../../../skills/allmystuff/SKILL.md");
const SKILL_PATH: &str = "allmystuff/SKILL.md";
const HARNESSES: [AgentHarness; 7] = [
    AgentHarness::Codex,
    AgentHarness::ClaudeCode,
    AgentHarness::GeminiCli,
    AgentHarness::OpenCode,
    AgentHarness::CopilotCli,
    AgentHarness::Cursor,
    AgentHarness::OpenClaw,
];

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum AgentHarness {
    Codex,
    ClaudeCode,
    GeminiCli,
    #[serde(rename = "opencode")]
    OpenCode,
    CopilotCli,
    Cursor,
    #[serde(rename = "openclaw")]
    OpenClaw,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSkillIntegration {
    id: AgentHarness,
    detected: bool,
    installed: bool,
    path: String,
}

impl AgentHarness {
    fn config_dir(self, home: &Path) -> PathBuf {
        match self {
            Self::Codex => absolute_env("CODEX_HOME").unwrap_or_else(|| home.join(".codex")),
            Self::ClaudeCode => {
                absolute_env("CLAUDE_CONFIG_DIR").unwrap_or_else(|| home.join(".claude"))
            }
            Self::GeminiCli => absolute_env("GEMINI_CLI_HOME")
                .unwrap_or_else(|| home.to_path_buf())
                .join(".gemini"),
            Self::OpenCode => absolute_env("XDG_CONFIG_HOME")
                .unwrap_or_else(|| home.join(".config"))
                .join("opencode"),
            Self::CopilotCli => {
                absolute_env("COPILOT_HOME").unwrap_or_else(|| home.join(".copilot"))
            }
            Self::Cursor => home.join(".cursor"),
            Self::OpenClaw => {
                absolute_env("OPENCLAW_STATE_DIR").unwrap_or_else(|| home.join(".openclaw"))
            }
        }
    }

    fn executable(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::ClaudeCode => "claude",
            Self::GeminiCli => "gemini",
            Self::OpenCode => "opencode",
            Self::CopilotCli => "copilot",
            Self::Cursor => "cursor",
            Self::OpenClaw => "openclaw",
        }
    }

    fn integration(self, home: &Path) -> (AgentSkillIntegration, PathBuf) {
        let config = self.config_dir(home);
        let shared = match self {
            Self::GeminiCli => config
                .with_file_name(".agents")
                .join("skills")
                .join(SKILL_PATH),
            _ => home.join(".agents/skills").join(SKILL_PATH),
        };
        let personal = config.join("skills").join(SKILL_PATH);
        let install_path = if matches!(self, Self::Codex) {
            shared.clone()
        } else {
            personal.clone()
        };
        let shared_supported = matches!(
            self,
            Self::Codex | Self::GeminiCli | Self::OpenCode | Self::CopilotCli | Self::Cursor
        );
        let alternate_roots: &[&str] = match self {
            Self::OpenCode => &[".claude/skills"],
            Self::Cursor => &[".claude/skills", ".codex/skills"],
            _ => &[],
        };
        let candidates = if matches!(self, Self::Codex | Self::GeminiCli) {
            [Some(shared), Some(personal)]
        } else {
            [Some(personal), shared_supported.then_some(shared)]
        };
        let existing = candidates
            .into_iter()
            .flatten()
            .chain(
                alternate_roots
                    .iter()
                    .map(|root| home.join(root).join(SKILL_PATH)),
            )
            .find(|path| path.is_file());
        let result = AgentSkillIntegration {
            id: self,
            detected: config.is_dir() || executable_on_path(self.executable()),
            installed: existing.is_some(),
            path: existing
                .as_ref()
                .unwrap_or(&install_path)
                .display()
                .to_string(),
        };
        (result, install_path)
    }
}

fn absolute_env(key: &str) -> Option<PathBuf> {
    env::var_os(key)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

fn executable_on_path(name: &str) -> bool {
    let variants = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""][..]
    } else {
        &[""][..]
    };
    env::var_os("PATH").is_some_and(|path| {
        env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .any(|dir| {
                variants
                    .iter()
                    .any(|suffix| dir.join(format!("{name}{suffix}")).is_file())
            })
    })
}

fn write_skill(path: &Path) -> std::io::Result<()> {
    let parent = path
        .parent()
        .expect("the skill destination has a directory");
    fs::create_dir_all(parent)?;
    let mut staged = tempfile::NamedTempFile::new_in(parent)?;
    staged.write_all(SKILL)?;
    staged.as_file().sync_all()?;
    match staged.persist_noclobber(path) {
        Ok(_) => Ok(()),
        Err(err) if err.error.kind() == ErrorKind::AlreadyExists && path.is_file() => Ok(()),
        Err(err) => Err(err.error),
    }
}

#[tauri::command]
pub async fn agent_skill_integrations() -> Result<Vec<AgentSkillIntegration>, String> {
    let home = dirs::home_dir().ok_or("Couldn't locate this user's home folder")?;
    tauri::async_runtime::spawn_blocking(move || {
        HARNESSES
            .into_iter()
            .map(|harness| harness.integration(&home).0)
            .collect()
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn agent_skill_install(harness: AgentHarness) -> Result<AgentSkillIntegration, String> {
    let home = dirs::home_dir().ok_or("Couldn't locate this user's home folder")?;
    tauri::async_runtime::spawn_blocking(move || {
        let (existing, path) = harness.integration(&home);
        if existing.installed {
            return Ok(existing);
        }
        write_skill(&path)
            .map_err(|err| format!("Couldn't install the skill at {}: {err}", path.display()))?;
        Ok(harness.integration(&home).0)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_the_bundled_skill_without_replacing_an_existing_copy() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join(".agents/skills").join(SKILL_PATH);
        write_skill(&path).unwrap();
        assert_eq!(fs::read(&path).unwrap(), SKILL);

        fs::write(&path, "personal additions").unwrap();
        write_skill(&path).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "personal additions");
    }

    #[test]
    fn codex_detects_the_shared_personal_skill() {
        let home = tempfile::tempdir().unwrap();
        let (_, path) = AgentHarness::Codex.integration(home.path());
        assert_eq!(path, home.path().join(".agents/skills").join(SKILL_PATH));
        write_skill(&path).unwrap();
        assert!(AgentHarness::Codex.integration(home.path()).0.installed);
    }
}
