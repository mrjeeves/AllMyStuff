//! Collision-safe, bounded local file operations for the Files workspace.
//!
//! The webview, context menus, keyboard shortcuts, and canvas drops all call
//! this one journal. A multi-item move rolls back if any rename fails; copies
//! are built under a hidden staging directory and become visible only after
//! the complete selection succeeds. Undo refuses to remove a copied item that
//! has changed since this journal created it.

use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

const HISTORY_LIMIT: usize = 50;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LocalFileOperationKind {
    Copy,
    Move,
}

#[derive(Clone, Debug)]
struct Pair {
    from: PathBuf,
    to: PathBuf,
}

#[derive(Debug)]
struct JournalEntry {
    kind: LocalFileOperationKind,
    pairs: Vec<Pair>,
    copied_signatures: Vec<u64>,
    replacements: Option<Replacements>,
}

#[derive(Debug)]
struct Replacements {
    directory: tempfile::TempDir,
    files: Vec<(Pair, String)>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ConflictChoice {
    Replace,
    KeepBoth,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    source: String,
    target: String,
    name: String,
    // Only an existing regular file can be replaced by another regular file.
    replacement_version: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    source: String,
    target: String,
    replacement_version: Option<String>,
    choice: ConflictChoice,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum FileOperationAttempt {
    Completed(LocalFileOperationResult),
    Conflicts { conflicts: Vec<Conflict> },
}

#[derive(Default)]
struct FileOperationPlan {
    pairs: Vec<Pair>,
    replacements: Vec<(PathBuf, String)>,
    conflicts: Vec<Conflict>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFileOperationResult {
    pub operation: String,
    pub paths: Vec<String>,
    pub affected: usize,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Default)]
pub struct LocalFileOperations {
    undo: Vec<JournalEntry>,
    redo: Vec<JournalEntry>,
}

impl LocalFileOperations {
    pub fn state(&self) -> LocalFileOperationResult {
        LocalFileOperationResult {
            operation: String::new(),
            paths: Vec::new(),
            affected: 0,
            can_undo: !self.undo.is_empty(),
            can_redo: !self.redo.is_empty(),
        }
    }

    pub fn apply(
        &mut self,
        paths: Vec<String>,
        destination: String,
        kind: LocalFileOperationKind,
        resolutions: Vec<Resolution>,
    ) -> Result<FileOperationAttempt, String> {
        let plan = plan_pairs(paths, &destination, kind, &resolutions)?;
        if !plan.conflicts.is_empty() {
            return Ok(FileOperationAttempt::Conflicts {
                conflicts: plan.conflicts,
            });
        }
        let pairs = plan.pairs;
        let mut replacements = Replacements::prepare(&pairs, plan.replacements)?;
        let copied_signatures = execute(kind, &pairs, replacements.as_mut())?;
        let result_paths = pairs
            .iter()
            .map(|pair| pair.to.to_string_lossy().into_owned())
            .collect();
        let affected = pairs.len();
        self.undo.push(JournalEntry {
            kind,
            pairs,
            copied_signatures,
            replacements,
        });
        if self.undo.len() > HISTORY_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
        Ok(FileOperationAttempt::Completed(LocalFileOperationResult {
            operation: match kind {
                LocalFileOperationKind::Copy => "Copied",
                LocalFileOperationKind::Move => "Moved",
            }
            .into(),
            paths: result_paths,
            affected,
            can_undo: true,
            can_redo: false,
        }))
    }

    pub fn undo(&mut self) -> Result<LocalFileOperationResult, String> {
        let entry = self.undo.last_mut().ok_or("nothing to undo")?;
        match entry.kind {
            LocalFileOperationKind::Move => {
                let inverse: Vec<Pair> = entry
                    .pairs
                    .iter()
                    .map(|pair| Pair {
                        from: pair.to.clone(),
                        to: pair.from.clone(),
                    })
                    .collect();
                let mut steps = inverse;
                if let Some(replacements) = entry.replacements.as_mut() {
                    steps.extend(replacements.restore_steps());
                }
                rename_steps(&steps)?;
            }
            LocalFileOperationKind::Copy => {
                for (pair, expected) in entry.pairs.iter().zip(&entry.copied_signatures) {
                    if !pair.to.exists() {
                        return Err(format!(
                            "can't undo because {} no longer exists",
                            pair.to.to_string_lossy()
                        ));
                    }
                    if tree_signature(&pair.to)? != *expected {
                        return Err(format!(
                            "can't undo because {} changed after it was copied",
                            pair.to.to_string_lossy()
                        ));
                    }
                }
                let mut discarded = operation_directory(&entry.pairs)?;
                let mut steps: Vec<_> = entry
                    .pairs
                    .iter()
                    .enumerate()
                    .map(|(index, pair)| Pair {
                        from: pair.to.clone(),
                        to: discarded.path().join(index.to_string()),
                    })
                    .collect();
                if let Some(replacements) = entry.replacements.as_mut() {
                    steps.extend(replacements.restore_steps());
                }
                if let Err(error) = rename_steps(&steps) {
                    return Err(retain_recovery_files(&mut discarded, error));
                }
            }
        }
        let entry = self.undo.pop().expect("entry still exists");
        let result = LocalFileOperationResult {
            operation: format!(
                "Undid {}",
                match entry.kind {
                    LocalFileOperationKind::Copy => "copy",
                    LocalFileOperationKind::Move => "move",
                }
            ),
            paths: entry
                .pairs
                .iter()
                .map(|pair| pair.from.to_string_lossy().into_owned())
                .collect(),
            affected: entry.pairs.len(),
            can_undo: !self.undo.is_empty(),
            can_redo: true,
        };
        self.redo.push(entry);
        Ok(result)
    }

    pub fn redo(&mut self) -> Result<LocalFileOperationResult, String> {
        let entry = self.redo.last_mut().ok_or("nothing to redo")?;
        entry.copied_signatures = execute(entry.kind, &entry.pairs, entry.replacements.as_mut())?;
        let entry = self.redo.pop().expect("entry still exists");
        let result = LocalFileOperationResult {
            operation: format!(
                "Redid {}",
                match entry.kind {
                    LocalFileOperationKind::Copy => "copy",
                    LocalFileOperationKind::Move => "move",
                }
            ),
            paths: entry
                .pairs
                .iter()
                .map(|pair| pair.to.to_string_lossy().into_owned())
                .collect(),
            affected: entry.pairs.len(),
            can_undo: true,
            can_redo: !self.redo.is_empty(),
        };
        self.undo.push(entry);
        Ok(result)
    }
}

fn plan_pairs(
    paths: Vec<String>,
    destination: &str,
    kind: LocalFileOperationKind,
    resolutions: &[Resolution],
) -> Result<FileOperationPlan, String> {
    if paths.is_empty() {
        return Err("select at least one file or folder".into());
    }
    let destination = PathBuf::from(destination);
    if !destination.is_dir() {
        return Err("the destination is not an available folder".into());
    }
    let destination = destination
        .canonicalize()
        .map_err(|error| format!("can't open destination: {error}"))?;
    let mut seen_sources = HashSet::new();
    let mut seen_names = HashSet::new();
    let mut plan = FileOperationPlan::default();
    let resolutions: HashMap<_, _> = resolutions
        .iter()
        .map(|decision| {
            (
                (decision.source.as_str(), decision.target.as_str()),
                decision,
            )
        })
        .collect();
    for raw in paths {
        let source = PathBuf::from(raw);
        let source = source
            .canonicalize()
            .map_err(|error| format!("can't open {}: {error}", source.to_string_lossy()))?;
        if !seen_sources.insert(source.clone()) {
            continue;
        }
        let name = source
            .file_name()
            .ok_or_else(|| format!("{} has no file name", source.to_string_lossy()))?;
        let same_folder = source.parent() == Some(destination.as_path());
        if same_folder && kind == LocalFileOperationKind::Move {
            return Err(format!(
                "{} is already in that folder",
                name.to_string_lossy()
            ));
        }
        if source.is_dir() && destination.starts_with(&source) {
            return Err(format!(
                "can't place {} inside itself",
                source.to_string_lossy()
            ));
        }
        let mut target = destination.join(name);
        if same_folder {
            target = duplicate_path(&source, &destination, &seen_names, true)?;
        } else {
            let target_metadata = entry_metadata(&target)?;
            let reserved = seen_names.contains(&name.to_string_lossy().to_lowercase());
            if target_metadata.is_some() || reserved {
                let replacement_version = match target_metadata {
                    Some(metadata) if !reserved && metadata.is_file() && source.is_file() => {
                        Some(replacement_version(&target)?)
                    }
                    _ => None,
                };
                let conflict = Conflict {
                    source: source.to_string_lossy().into_owned(),
                    target: target.to_string_lossy().into_owned(),
                    name: name.to_string_lossy().into_owned(),
                    replacement_version,
                };
                match resolutions.get(&(conflict.source.as_str(), conflict.target.as_str())) {
                    Some(decision) if decision.choice == ConflictChoice::KeepBoth => {
                        target = duplicate_path(&source, &destination, &seen_names, false)?;
                    }
                    Some(decision)
                        if conflict.replacement_version.is_some()
                            && decision.replacement_version == conflict.replacement_version =>
                    {
                        plan.replacements.push((
                            target.clone(),
                            conflict.replacement_version.expect("checked"),
                        ));
                    }
                    _ => {
                        seen_names.insert(name.to_string_lossy().to_lowercase());
                        plan.conflicts.push(conflict);
                        continue;
                    }
                }
            }
        }
        seen_names.insert(
            target
                .file_name()
                .unwrap_or(name)
                .to_string_lossy()
                .to_lowercase(),
        );
        plan.pairs.push(Pair {
            from: source,
            to: target,
        });
    }
    if plan.pairs.is_empty() && plan.conflicts.is_empty() {
        return Err("select at least one file or folder".into());
    }
    Ok(plan)
}

fn duplicate_path(
    source: &Path,
    destination: &Path,
    reserved: &HashSet<String>,
    copy_label: bool,
) -> Result<PathBuf, String> {
    let (stem, extension) = if source.is_dir() {
        (source.file_name(), None)
    } else {
        (source.file_stem(), source.extension())
    };
    let stem = stem.ok_or("the source has no file name")?;
    for number in (if copy_label { 1 } else { 2 })..=10_000 {
        let mut name = stem.to_os_string();
        if copy_label {
            name.push(" - Copy");
        }
        if number > 1 {
            name.push(format!(" ({number})"));
        }
        if let Some(extension) = extension {
            name.push(".");
            name.push(extension);
        }
        let target = destination.join(&name);
        if !reserved.contains(&name.to_string_lossy().to_lowercase())
            && entry_metadata(&target)?.is_none()
        {
            return Ok(target);
        }
    }
    Err(format!(
        "couldn't choose a copy name for {}",
        source.display()
    ))
}

fn entry_metadata(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("can't inspect {}: {error}", path.display())),
    }
}

fn replacement_version(path: &Path) -> Result<String, String> {
    let metadata = entry_metadata(path)?
        .filter(fs::Metadata::is_file)
        .ok_or_else(|| format!("{} is no longer a regular file", path.display()))?;
    let mut identity = std::collections::hash_map::DefaultHasher::new();
    metadata.created().ok().hash(&mut identity);
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        metadata.dev().hash(&mut identity);
        metadata.ino().hash(&mut identity);
    }
    Ok(format!(
        "{:016x}-{:016x}",
        identity.finish(),
        tree_signature(path)?
    ))
}

fn operation_directory(pairs: &[Pair]) -> Result<tempfile::TempDir, String> {
    let parent = pairs[0]
        .to
        .parent()
        .ok_or("the destination has no parent folder")?;
    tempfile::Builder::new()
        .prefix(".allmystuff-operation-")
        .tempdir_in(parent)
        .map_err(|error| format!("can't prepare the file operation: {error}"))
}

fn retain_recovery_files(directory: &mut tempfile::TempDir, error: String) -> String {
    if directory
        .path()
        .read_dir()
        .is_ok_and(|mut entries| entries.next().is_none())
    {
        return error;
    }
    directory.disable_cleanup(true);
    format!(
        "{error}. Recovery files were kept in {}",
        directory.path().display()
    )
}

impl Replacements {
    fn prepare(
        pairs: &[Pair],
        replacements: Vec<(PathBuf, String)>,
    ) -> Result<Option<Self>, String> {
        if replacements.is_empty() {
            return Ok(None);
        }
        let directory = operation_directory(pairs)?;
        let files = replacements
            .into_iter()
            .enumerate()
            .map(|(index, (from, version))| {
                let to = directory.path().join(index.to_string());
                (Pair { from, to }, version)
            })
            .collect();
        Ok(Some(Self { directory, files }))
    }

    fn take(&mut self) -> Result<(), String> {
        for (pair, version) in &self.files {
            if replacement_version(&pair.from).as_ref() != Ok(version) {
                return Err(format!(
                    "{} changed after it was reviewed. Try the operation again.",
                    pair.from.display()
                ));
            }
        }
        let steps: Vec<_> = self.files.iter().map(|(pair, _)| pair.clone()).collect();
        if let Err(error) = rename_steps(&steps) {
            return Err(retain_recovery_files(&mut self.directory, error));
        }
        for (pair, version) in &self.files {
            if replacement_version(&pair.to).as_ref() != Ok(version) {
                return Err(self.restore_after_failure(format!(
                    "{} changed while preparing the replacement",
                    pair.from.display()
                )));
            }
        }
        Ok(())
    }

    fn restore_steps(&self) -> Vec<Pair> {
        self.files
            .iter()
            .map(|(pair, _)| Pair {
                from: pair.to.clone(),
                to: pair.from.clone(),
            })
            .collect()
    }

    fn restore_after_failure(&mut self, error: String) -> String {
        match rename_steps(&self.restore_steps()) {
            Ok(()) => error,
            Err(restore) => {
                retain_recovery_files(&mut self.directory, format!("{error}. {restore}"))
            }
        }
    }
}

fn execute(
    kind: LocalFileOperationKind,
    pairs: &[Pair],
    replacements: Option<&mut Replacements>,
) -> Result<Vec<u64>, String> {
    // Finish staging the new data before moving any previous version aside.
    let staged = match kind {
        LocalFileOperationKind::Copy => Some(stage_copy(pairs)?),
        LocalFileOperationKind::Move => None,
    };
    let execute_files = || {
        if let Some((_stage, steps, signatures)) = staged {
            rename_steps(&steps)?;
            Ok(signatures)
        } else {
            execute_move(pairs)?;
            Ok(Vec::new())
        }
    };
    if let Some(replacements) = replacements {
        replacements.take()?;
        execute_files().map_err(|error| replacements.restore_after_failure(error))
    } else {
        execute_files()
    }
}

fn execute_move(pairs: &[Pair]) -> Result<(), String> {
    for pair in pairs {
        if !pair.from.exists() {
            return Err(format!("{} no longer exists", pair.from.to_string_lossy()));
        }
        if entry_metadata(&pair.to)?.is_some() {
            return Err(format!("{} already exists", pair.to.to_string_lossy()));
        }
    }
    rename_steps(pairs)
}

fn rename_steps(pairs: &[Pair]) -> Result<(), String> {
    for (index, pair) in pairs.iter().enumerate() {
        if let Err(error) = rename_without_overwrite(&pair.from, &pair.to) {
            let mut rollback_errors = Vec::new();
            for done in pairs[..index].iter().rev() {
                if let Err(rollback) = rename_without_overwrite(&done.to, &done.from) {
                    rollback_errors.push(rollback.to_string());
                }
            }
            let rollback = if rollback_errors.is_empty() {
                String::new()
            } else {
                format!("; rollback also failed: {}", rollback_errors.join("; "))
            };
            return Err(format!(
                "couldn't move {}: {error}{rollback}",
                pair.from.to_string_lossy()
            ));
        }
    }
    Ok(())
}

fn stage_copy(pairs: &[Pair]) -> Result<(tempfile::TempDir, Vec<Pair>, Vec<u64>), String> {
    for pair in pairs {
        if !pair.from.exists() {
            return Err(format!("{} no longer exists", pair.from.to_string_lossy()));
        }
    }
    let stage = operation_directory(pairs)?;
    let staged: Vec<Pair> = pairs
        .iter()
        .map(|pair| Pair {
            from: pair.from.clone(),
            to: stage
                .path()
                .join(pair.to.file_name().expect("planned target has a name")),
        })
        .collect();
    let signatures = staged
        .iter()
        .map(|pair| {
            copy_tree(&pair.from, &pair.to)?;
            tree_signature(&pair.to)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let commit = staged
        .into_iter()
        .zip(pairs)
        .map(|(staged, final_pair)| Pair {
            from: staged.to,
            to: final_pair.to.clone(),
        })
        .collect();
    Ok((stage, commit, signatures))
}

// A different window or the Fleetfiles watcher can create the chosen name
// while a copy is being staged. Publish without replacing that entry.
#[cfg(windows)]
fn rename_without_overwrite(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS};

    let from: Vec<_> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<_> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        MoveFileExW(
            PCWSTR(from.as_ptr()),
            PCWSTR(to.as_ptr()),
            MOVE_FILE_FLAGS(0),
        )
    }
    .map_err(std::io::Error::other)
}

#[cfg(unix)]
fn rename_without_overwrite(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

fn copy_tree(from: &Path, to: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(from)
        .map_err(|error| format!("can't inspect {}: {error}", from.to_string_lossy()))?;
    if metadata.file_type().is_symlink() {
        return Err(format!(
            "symbolic links need an explicit copy policy: {}",
            from.to_string_lossy()
        ));
    }
    if metadata.is_dir() {
        fs::create_dir(to)
            .map_err(|error| format!("can't create {}: {error}", to.to_string_lossy()))?;
        let children = fs::read_dir(from)
            .map_err(|error| format!("can't read {}: {error}", from.to_string_lossy()))?;
        for child in children {
            let child =
                child.map_err(|error| format!("can't read {}: {error}", from.to_string_lossy()))?;
            copy_tree(&child.path(), &to.join(child.file_name()))?;
        }
        fs::set_permissions(to, metadata.permissions())
            .map_err(|error| format!("can't preserve permissions: {error}"))?;
        Ok(())
    } else if metadata.is_file() {
        fs::copy(from, to)
            .map(|_| ())
            .map_err(|error| format!("can't copy {}: {error}", from.to_string_lossy()))
    } else {
        Err(format!("unsupported file kind: {}", from.to_string_lossy()))
    }
}

fn tree_signature(path: &Path) -> Result<u64, String> {
    fn visit(path: &Path, root: &Path) -> Result<u64, String> {
        let metadata = fs::symlink_metadata(path)
            .map_err(|error| format!("can't inspect {}: {error}", path.to_string_lossy()))?;
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        path.strip_prefix(root).unwrap_or(path).hash(&mut hasher);
        metadata.file_type().is_symlink().hash(&mut hasher);
        metadata.is_dir().hash(&mut hasher);
        metadata.len().hash(&mut hasher);
        metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos())
            .hash(&mut hasher);
        if metadata.is_dir() {
            let children = fs::read_dir(path)
                .map_err(|error| format!("can't read {}: {error}", path.to_string_lossy()))?;
            let mut child_count = 0u64;
            let mut child_xor = 0u64;
            let mut child_sum = 0u64;
            for child in children {
                let child = child
                    .map_err(|error| format!("can't read {}: {error}", path.to_string_lossy()))?;
                let signature = visit(&child.path(), root)?;
                child_count = child_count.wrapping_add(1);
                child_xor ^= signature.rotate_left((signature & 63) as u32);
                child_sum = child_sum.wrapping_add(signature.wrapping_mul(0x9e37_79b9_7f4a_7c15));
            }
            child_count.hash(&mut hasher);
            child_xor.hash(&mut hasher);
            child_sum.hash(&mut hasher);
        }
        Ok(hasher.finish())
    }
    visit(path, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_OPERATION: AtomicU64 = AtomicU64::new(1);

    fn temp(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "allmystuff-local-ops-{name}-{}-{}",
            std::process::id(),
            NEXT_OPERATION.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn multi_move_undo_redo_is_one_operation() {
        let root = temp("move");
        let source = root.join("source");
        let destination = root.join("destination");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&destination).unwrap();
        fs::write(source.join("one.txt"), b"one").unwrap();
        fs::write(source.join("two.txt"), b"two").unwrap();
        let mut history = LocalFileOperations::default();
        history
            .apply(
                vec![
                    source.join("one.txt").to_string_lossy().into_owned(),
                    source.join("two.txt").to_string_lossy().into_owned(),
                ],
                destination.to_string_lossy().into_owned(),
                LocalFileOperationKind::Move,
                vec![],
            )
            .unwrap();
        assert!(destination.join("one.txt").exists());
        history.undo().unwrap();
        assert!(source.join("one.txt").exists());
        history.redo().unwrap();
        assert!(destination.join("two.txt").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copy_undo_refuses_to_delete_changed_data() {
        let root = temp("copy");
        let source = root.join("source");
        let destination = root.join("destination");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&destination).unwrap();
        fs::write(source.join("one.txt"), b"one").unwrap();
        let mut history = LocalFileOperations::default();
        history
            .apply(
                vec![source.join("one.txt").to_string_lossy().into_owned()],
                destination.to_string_lossy().into_owned(),
                LocalFileOperationKind::Copy,
                vec![],
            )
            .unwrap();
        fs::write(destination.join("one.txt"), b"changed").unwrap();
        assert!(history.undo().unwrap_err().contains("changed after"));
        assert_eq!(fs::read(destination.join("one.txt")).unwrap(), b"changed");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copying_in_place_uses_a_new_name_and_preserves_the_original() {
        let root = temp("duplicate");
        let source = root.join("one.txt");
        let existing = root.join("one - Copy.txt");
        let duplicate = root.join("one - Copy (2).txt");
        fs::write(&source, b"original").unwrap();
        fs::write(&existing, b"existing copy").unwrap();
        let mut history = LocalFileOperations::default();
        history
            .apply(
                vec![source.to_string_lossy().into_owned()],
                root.to_string_lossy().into_owned(),
                LocalFileOperationKind::Copy,
                vec![],
            )
            .unwrap();
        assert_eq!(fs::read(&duplicate).unwrap(), b"original");
        history.undo().unwrap();
        assert!(!duplicate.exists());
        assert_eq!(fs::read(&source).unwrap(), b"original");
        assert_eq!(fs::read(&existing).unwrap(), b"existing copy");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn publishing_a_copy_preserves_a_target_created_after_preflight() {
        let root = temp("publish-copy");
        let staged = root.join("staged");
        let target = root.join("target");
        fs::write(&staged, b"staged copy").unwrap();
        fs::write(&target, b"new target").unwrap();
        assert!(rename_without_overwrite(&staged, &target).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"new target");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn collision_preflight_moves_nothing() {
        let root = temp("collision");
        let source = root.join("source");
        let destination = root.join("destination");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&destination).unwrap();
        fs::write(source.join("one.txt"), b"source").unwrap();
        fs::write(destination.join("one.txt"), b"destination").unwrap();
        let mut history = LocalFileOperations::default();
        let attempt = history
            .apply(
                vec![source.join("one.txt").to_string_lossy().into_owned()],
                destination.to_string_lossy().into_owned(),
                LocalFileOperationKind::Move,
                vec![],
            )
            .unwrap();
        assert!(
            matches!(attempt, FileOperationAttempt::Conflicts { conflicts } if conflicts.len() == 1)
        );
        assert!(source.join("one.txt").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn mixed_replacement_and_keep_both_are_one_reversible_operation() {
        for kind in [LocalFileOperationKind::Copy, LocalFileOperationKind::Move] {
            let root = temp("resolved");
            let source = root.join("source");
            let destination = root.join("destination");
            fs::create_dir(&source).unwrap();
            fs::create_dir(&destination).unwrap();
            for name in ["one.txt", "two.txt"] {
                fs::write(source.join(name), b"incoming").unwrap();
                fs::write(destination.join(name), b"existing").unwrap();
            }
            let paths = ["one.txt", "two.txt"]
                .map(|name| source.join(name).to_string_lossy().into_owned())
                .to_vec();
            let dest = destination.to_string_lossy().into_owned();
            let mut history = LocalFileOperations::default();
            let FileOperationAttempt::Conflicts { conflicts } = history
                .apply(paths.clone(), dest.clone(), kind, vec![])
                .unwrap()
            else {
                panic!("expected the conflict prompt");
            };
            let resolutions = conflicts
                .into_iter()
                .map(|file| Resolution {
                    source: file.source,
                    target: file.target,
                    replacement_version: file.replacement_version,
                    choice: if file.name == "one.txt" {
                        ConflictChoice::Replace
                    } else {
                        ConflictChoice::KeepBoth
                    },
                })
                .collect();
            assert!(matches!(
                history.apply(paths, dest, kind, resolutions).unwrap(),
                FileOperationAttempt::Completed(_)
            ));
            assert_eq!(fs::read(destination.join("one.txt")).unwrap(), b"incoming");
            assert_eq!(fs::read(destination.join("two.txt")).unwrap(), b"existing");
            assert_eq!(
                fs::read(destination.join("two (2).txt")).unwrap(),
                b"incoming"
            );
            history.undo().unwrap();
            assert_eq!(fs::read(destination.join("one.txt")).unwrap(), b"existing");
            assert!(!destination.join("two (2).txt").exists());
            assert!(source.join("one.txt").exists());
            history.redo().unwrap();
            assert_eq!(fs::read(destination.join("one.txt")).unwrap(), b"incoming");
            assert_eq!(
                fs::read(destination.join("two (2).txt")).unwrap(),
                b"incoming"
            );
            drop(history);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn changed_destination_is_reported_again_before_any_replacement() {
        let root = temp("changed-target");
        let source = root.join("source");
        let destination = root.join("destination");
        fs::create_dir(&source).unwrap();
        fs::create_dir(&destination).unwrap();
        fs::write(source.join("one.txt"), b"incoming").unwrap();
        fs::write(destination.join("one.txt"), b"existing").unwrap();
        let paths = vec![source.join("one.txt").to_string_lossy().into_owned()];
        let dest = destination.to_string_lossy().into_owned();
        let mut history = LocalFileOperations::default();
        let FileOperationAttempt::Conflicts { mut conflicts } = history
            .apply(
                paths.clone(),
                dest.clone(),
                LocalFileOperationKind::Move,
                vec![],
            )
            .unwrap()
        else {
            panic!("expected the conflict prompt");
        };
        let file = conflicts.pop().unwrap();
        fs::write(destination.join("one.txt"), b"changed since confirmation").unwrap();
        let result = history
            .apply(
                paths,
                dest,
                LocalFileOperationKind::Move,
                vec![Resolution {
                    source: file.source,
                    target: file.target,
                    replacement_version: file.replacement_version,
                    choice: ConflictChoice::Replace,
                }],
            )
            .unwrap();
        assert!(matches!(result, FileOperationAttempt::Conflicts { .. }));
        assert_eq!(
            fs::read(destination.join("one.txt")).unwrap(),
            b"changed since confirmation"
        );
        assert!(source.join("one.txt").is_file());
        fs::remove_dir_all(root).unwrap();
    }
}
