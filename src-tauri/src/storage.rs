use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, RwLock};

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::grants::Grants;
use crate::history;
use crate::secrets;

const BOOTSTRAP_FILE: &str = "bootstrap.json";
const PATH_HEADER: &str = "x-storage-path";

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug)]
pub struct StorageError(pub(crate) String);

impl std::fmt::Display for StorageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for StorageError {}

impl From<std::io::Error> for StorageError {
    fn from(value: std::io::Error) -> Self {
        StorageError(value.to_string())
    }
}

impl From<tauri::Error> for StorageError {
    fn from(value: tauri::Error) -> Self {
        StorageError(value.to_string())
    }
}

impl From<serde_json::Error> for StorageError {
    fn from(value: serde_json::Error) -> Self {
        StorageError(value.to_string())
    }
}

impl Serialize for StorageError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Area {
    Data,
    Content,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Roots {
    data_root: String,
    content_root: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    is_dir: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    data_root: PathBuf,
}

pub struct StorageState {
    data_root: Mutex<PathBuf>,
    /// Data roots of this session the app left; a failed switch returns to one without a pick.
    left_roots: Mutex<Vec<PathBuf>>,
    /// True while the desktop changes the data folder: remote DMs get no file access. Each of their requests reads
    /// it until its file work is done, so pausing waits for the running ones.
    remote_pause: Arc<RwLock<bool>>,
    content_root: PathBuf,
    bootstrap_path: PathBuf,
}

impl StorageState {
    pub(crate) fn root(&self, area: Area) -> Result<PathBuf, StorageError> {
        match area {
            Area::Data => Ok(self
                .data_root
                .lock()
                .map_err(|e| StorageError(e.to_string()))?
                .clone()),
            Area::Content => Ok(self.content_root.clone()),
        }
    }

    pub(crate) fn remote_pause(&self) -> Arc<RwLock<bool>> {
        self.remote_pause.clone()
    }

    pub(crate) fn pause_remote(&self, paused: bool) {
        *self.remote_pause.write().unwrap_or_else(PoisonError::into_inner) = paused;
    }

    fn left(&self, root: &Path) -> Result<bool, StorageError> {
        let left = self.left_roots.lock().map_err(|e| StorageError(e.to_string()))?;
        Ok(left.iter().any(|old| old == root))
    }

    fn roots(&self) -> Result<Roots, StorageError> {
        Ok(Roots {
            data_root: self.root(Area::Data)?.to_string_lossy().into_owned(),
            content_root: self.content_root.to_string_lossy().into_owned(),
        })
    }
}

// Debug builds read the repo's content folder so edits need no rebuild. The
// path must not contain "..": the asset protocol scope rejects such paths.
fn content_root(app: &AppHandle) -> Result<PathBuf, StorageError> {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let root = match manifest.parent() {
        Some(repo) if cfg!(debug_assertions) => repo.join("content"),
        _ => app.path().resource_dir()?.join("content"),
    };
    Ok(root)
}

/// The data root `bootstrap.json` names; it must exist, as switching to it created it.
fn configured_root(bootstrap_path: &Path) -> Result<PathBuf, StorageError> {
    let bootstrap: Bootstrap = serde_json::from_str(&fs::read_to_string(bootstrap_path)?)?;
    if bootstrap.data_root.is_dir() {
        Ok(bootstrap.data_root)
    } else {
        Err(StorageError(format!("the folder {} does not exist", bootstrap.data_root.display())))
    }
}

// An unplugged drive or a broken bootstrap file must not keep the app from
// starting. The file stays, so the next start tries the chosen folder again.
fn load_data_root(app: &AppHandle, bootstrap_path: &Path) -> Result<PathBuf, StorageError> {
    let fallback = app.path().app_data_dir()?;
    let root = if bootstrap_path.is_file() {
        configured_root(bootstrap_path).unwrap_or_else(|error| {
            let text = format!(
                "Fogwarden cannot open the data folder chosen in {}: {error}.\n\n\
                 This session uses the default data folder {}. Connect the drive and restart, \
                 or choose a data folder under Settings.",
                bootstrap_path.display(),
                fallback.display()
            );
            eprintln!("{text}");
            app.dialog()
                .message(text)
                .title("Data folder unavailable")
                .kind(MessageDialogKind::Warning)
                .show(|_| {});
            fallback.clone()
        })
    } else {
        fallback
    };
    Ok(root)
}

pub fn init(app: &AppHandle) -> Result<(), StorageError> {
    let bootstrap_path = app.path().app_config_dir()?.join(BOOTSTRAP_FILE);
    let data_root = load_data_root(app, &bootstrap_path)?;
    let content_root = content_root(app)?;
    fs::create_dir_all(&data_root)?;
    app.asset_protocol_scope().allow_directory(&data_root, true)?;
    app.asset_protocol_scope().allow_directory(&content_root, true)?;
    app.manage(StorageState {
        data_root: Mutex::new(data_root),
        left_roots: Mutex::default(),
        remote_pause: Arc::default(),
        content_root,
        bootstrap_path,
    });
    Ok(())
}

pub(crate) fn resolve(root: &Path, relative: &str) -> Result<PathBuf, StorageError> {
    let rel = Path::new(relative);
    let safe = rel
        .components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if safe {
        Ok(root.join(rel))
    } else {
        Err(StorageError(format!("path must stay inside the storage root: {relative}")))
    }
}

// Temp file + rename keeps the old file intact if the app dies mid-write;
// the flush before the rename keeps a power loss from leaving an empty file.
// Commands run concurrently, so every write gets its own temp file.
fn replace_file(target: &Path, bytes: &[u8], options: &fs::OpenOptions) -> Result<(), StorageError> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut tmp_name = target
        .file_name()
        .ok_or_else(|| StorageError(format!("not a file path: {}", target.display())))?
        .to_os_string();
    let unique = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    tmp_name.push(format!(".{}-{unique}.tmp", std::process::id()));
    let tmp = target.with_file_name(tmp_name);
    let written = options.open(&tmp).and_then(|mut file| {
        file.write_all(bytes)?;
        file.sync_all()
    });
    let renamed = written.and_then(|()| fs::rename(&tmp, target));
    if renamed.is_err() && tmp.exists() {
        fs::remove_file(&tmp)?;
    }
    Ok(renamed?)
}

pub(crate) fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    replace_file(target, bytes, fs::OpenOptions::new().write(true).create(true).truncate(true))
}

/// `write_atomic` for a file only the user's own account may read. On Windows the user profile it lies in does that.
pub(crate) fn write_private(target: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    replace_file(target, bytes, &options)
}

/// `path` with links, letter case and Windows short names resolved; parts that do not exist yet stay as given.
pub(crate) fn real_path(path: &Path) -> Result<PathBuf, StorageError> {
    let existing = path.ancestors().find(|p| p.exists()).unwrap_or(path);
    let missing = path.strip_prefix(existing).map_err(|e| StorageError(e.to_string()))?;
    Ok(fs::canonicalize(existing)?.join(missing))
}

/// A data area path the app may write or remove: anything but the version history.
fn resolve_writable(root: &Path, relative: &str) -> Result<PathBuf, StorageError> {
    if history::in_history(Path::new(relative)) {
        Err(StorageError(format!("the version history is changed by restores only: {relative}")))
    } else {
        resolve(root, relative)
    }
}

/// Every write into the data area: keeps the replaced version in the history, then writes atomically.
pub(crate) fn write_data(root: &Path, relative: &str, bytes: &[u8]) -> Result<(), StorageError> {
    let target = resolve_writable(root, relative)?;
    let bytes = secrets::without_secrets(Path::new(relative), bytes)?;
    history::keep(root, Path::new(relative), Some(&bytes), &history::today())?;
    write_atomic(&target, &bytes)
}

fn percent_decode(value: &str) -> Result<String, StorageError> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|e| StorageError(e.to_string()))?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| StorageError(e.to_string()))?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| StorageError(e.to_string()))
}

#[tauri::command(async)]
pub fn storage_roots(state: State<'_, StorageState>) -> Result<Roots, StorageError> {
    state.roots()
}

// Assets of the new root must load at once; the bootstrap file keeps the
// choice across restarts.
fn switch_data_root(app: &AppHandle, state: &StorageState, root: PathBuf) -> Result<Roots, StorageError> {
    fs::create_dir_all(&root)?;
    app.asset_protocol_scope().allow_directory(&root, true)?;
    let bootstrap = serde_json::to_string_pretty(&Bootstrap { data_root: root.clone() })?;
    write_atomic(&state.bootstrap_path, bootstrap.as_bytes())?;
    let left = std::mem::replace(&mut *state.data_root.lock().map_err(|e| StorageError(e.to_string()))?, root);
    state.left_roots.lock().map_err(|e| StorageError(e.to_string()))?.push(left);
    state.roots()
}

/// Keeps remote DMs off the data folder while the desktop saves, copies and switches it.
#[tauri::command(async)]
pub fn storage_pause_remote(state: State<'_, StorageState>, paused: bool) {
    state.pause_remote(paused);
}

/// Makes the folder the user picked, or one the app left this session (absolute path), the data root.
#[tauri::command(async)]
pub fn storage_set_data_root(
    app: AppHandle,
    state: State<'_, StorageState>,
    grants: State<'_, Grants>,
    path: String,
) -> Result<Roots, StorageError> {
    let root = PathBuf::from(&path);
    if !state.left(&root)? {
        grants.check(&path)?;
        secrets::check_data_root(&app, &root)?;
    }
    switch_data_root(&app, &state, root)
}

#[cfg(target_os = "windows")]
const FILE_MANAGER: &str = "explorer";
#[cfg(target_os = "macos")]
const FILE_MANAGER: &str = "open";
#[cfg(all(unix, not(target_os = "macos")))]
const FILE_MANAGER: &str = "xdg-open";

pub(crate) fn open_in_file_manager(dir: &Path) -> Result<(), StorageError> {
    // Explorer exits with 1 even on success, so only the spawn is checked.
    std::process::Command::new(FILE_MANAGER).arg(dir).spawn()?;
    Ok(())
}

/// Shows the data root in the OS file manager.
#[tauri::command(async)]
pub fn storage_open_data_root(state: State<'_, StorageState>) -> Result<(), StorageError> {
    open_in_file_manager(&state.root(Area::Data)?)
}

pub(crate) fn read_text(root: &Path, relative: &str) -> Result<String, StorageError> {
    Ok(fs::read_to_string(resolve(root, relative)?)?)
}

pub(crate) fn read_bytes(root: &Path, relative: &str) -> Result<Vec<u8>, StorageError> {
    Ok(fs::read(resolve(root, relative)?)?)
}

#[tauri::command(async)]
pub fn storage_read_text(state: State<'_, StorageState>, area: Area, path: String) -> Result<String, StorageError> {
    read_text(&state.root(area)?, &path)
}

// A raw response keeps PNG bytes out of JSON number arrays.
#[tauri::command(async)]
pub fn storage_read_bytes(state: State<'_, StorageState>, area: Area, path: String) -> Result<Response, StorageError> {
    Ok(Response::new(read_bytes(&state.root(area)?, &path)?))
}

#[tauri::command(async)]
pub fn storage_write_text(state: State<'_, StorageState>, path: String, text: String) -> Result<(), StorageError> {
    write_data(&state.root(Area::Data)?, &path, text.as_bytes())
}

/// The percent-encoded path a raw-body command carries in its header.
fn header_path(request: &Request<'_>) -> Result<String, StorageError> {
    let header = request
        .headers()
        .get(PATH_HEADER)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| StorageError(format!("missing {PATH_HEADER} header")))?;
    percent_decode(header)
}

fn raw_body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], StorageError> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err(StorageError("expected a binary body".into())),
    }
}

#[tauri::command(async)]
pub fn storage_write_bytes(state: State<'_, StorageState>, request: Request<'_>) -> Result<(), StorageError> {
    write_data(&state.root(Area::Data)?, &header_path(&request)?, raw_body(&request)?)
}

/// File types the app writes outside its roots: map exports and content pack archives.
const EXPORT_EXTENSIONS: [&str; 4] = ["glb", "dd2vtt", "png", "zip"];

#[cfg(windows)]
fn system_dirs() -> Vec<PathBuf> {
    [
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "ProgramData",
    ]
    .iter()
    .filter_map(std::env::var_os)
    .map(PathBuf::from)
    .collect()
}

#[cfg(not(windows))]
fn system_dirs() -> Vec<PathBuf> {
    [
        "/bin", "/boot", "/dev", "/etc", "/lib", "/lib64", "/proc", "/sbin", "/sys", "/usr", "/System",
    ]
    .iter()
    .map(PathBuf::from)
    .collect()
}

/// Checks a path the user picked in a save dialog: absolute, an export file type, in an existing
/// folder that lies outside every protected folder (storage roots, system folders).
fn export_target(path: &str, protected: &[PathBuf]) -> Result<PathBuf, StorageError> {
    let file = PathBuf::from(path);
    let extension = file
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let refused = || StorageError(format!("not a file path the app may export to: {path}"));
    let name = file.file_name().ok_or_else(refused)?;
    let parent = file.parent().ok_or_else(refused)?;
    if !file.is_absolute() || !EXPORT_EXTENSIONS.contains(&extension.as_str()) || file.is_dir() {
        Err(refused())
    } else {
        let folder = fs::canonicalize(parent)?;
        // A protected folder that does not exist cannot contain the target.
        let inside = protected
            .iter()
            .filter_map(|p| fs::canonicalize(p).ok())
            .any(|p| folder.starts_with(p));
        if inside {
            Err(StorageError(format!(
                "choose a folder outside the app's data and content folders and system folders: {path}"
            )))
        } else {
            Ok(folder.join(name))
        }
    }
}

/// Writes a raw body to a file the user picked in a save dialog (absolute path in the header).
#[tauri::command(async)]
pub fn storage_write_file_bytes(
    state: State<'_, StorageState>,
    grants: State<'_, Grants>,
    request: Request<'_>,
) -> Result<(), StorageError> {
    let path = header_path(&request)?;
    grants.check(&path)?;
    let mut protected = system_dirs();
    protected.push(state.root(Area::Data)?);
    protected.push(state.root(Area::Content)?);
    write_atomic(&export_target(&path, &protected)?, raw_body(&request)?)
}

fn list_dir(dir: &Path) -> Result<Vec<Entry>, StorageError> {
    let mut entries = Vec::new();
    if dir.is_dir() {
        for item in fs::read_dir(dir)? {
            let item = item?;
            entries.push(Entry {
                name: item.file_name().to_string_lossy().into_owned(),
                is_dir: item.file_type()?.is_dir(),
            });
        }
    }
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}

// The version history is no document folder; only its own commands list it.
pub(crate) fn list_area(root: &Path, path: &str) -> Result<Vec<Entry>, StorageError> {
    let dir = resolve(root, path)?;
    let entries = list_dir(&dir)?;
    Ok(entries
        .into_iter()
        .filter(|e| dir != root || !history::in_history(Path::new(&e.name)))
        .collect())
}

#[tauri::command(async)]
pub fn storage_list(state: State<'_, StorageState>, area: Area, path: String) -> Result<Vec<Entry>, StorageError> {
    list_area(&state.root(area)?, &path)
}

/// Entries of a folder the user picked in a native dialog (absolute path).
#[tauri::command(async)]
pub fn storage_list_folder(grants: State<'_, Grants>, path: String) -> Result<Vec<Entry>, StorageError> {
    let dir = grants.check(&path)?;
    if dir.is_dir() {
        list_dir(&dir)
    } else {
        Err(StorageError(format!("not a folder: {path}")))
    }
}

/// Copies the file `from` to `to` inside `root`.
fn import_file(root: &Path, from: &Path, to: &str) -> Result<(), StorageError> {
    if from.is_file() {
        write_data(root, to, &fs::read(from)?)
    } else {
        Err(StorageError(format!("not a file: {}", from.display())))
    }
}

/// Copies a file the user picked (absolute path) into the data area.
#[tauri::command(async)]
pub fn storage_import_file(
    state: State<'_, StorageState>,
    grants: State<'_, Grants>,
    from: String,
    to: String,
) -> Result<(), StorageError> {
    import_file(&state.root(Area::Data)?, &grants.check(&from)?, &to)
}

/// A file the user picked (absolute path).
fn picked_file(grants: &Grants, path: &str) -> Result<PathBuf, StorageError> {
    let file = grants.check(path)?;
    if file.is_file() {
        Ok(file)
    } else {
        Err(StorageError(format!("not a file: {path}")))
    }
}

/// Text of a file the user picked (absolute path).
#[tauri::command(async)]
pub fn storage_read_file_text(grants: State<'_, Grants>, path: String) -> Result<String, StorageError> {
    Ok(fs::read_to_string(picked_file(&grants, &path)?)?)
}

/// Whether the absolute path `path` names an existing file, for finding other programs' data.
#[tauri::command(async)]
pub fn storage_is_file(grants: State<'_, Grants>, path: String) -> Result<bool, StorageError> {
    Ok(grants.check(&path)?.is_file())
}

/// Bytes of a file the user picked (absolute path), as a raw response.
#[tauri::command(async)]
pub fn storage_read_file_bytes(grants: State<'_, Grants>, path: String) -> Result<Response, StorageError> {
    Ok(Response::new(fs::read(picked_file(&grants, &path)?)?))
}

pub(crate) fn exists(root: &Path, relative: &str) -> Result<bool, StorageError> {
    Ok(resolve(root, relative)?.exists())
}

#[tauri::command(async)]
pub fn storage_exists(state: State<'_, StorageState>, area: Area, path: String) -> Result<bool, StorageError> {
    exists(&state.root(area)?, &path)
}

/// Removes a file or folder of the data area; the history keeps what it held.
pub(crate) fn remove_data(root: &Path, relative: &str) -> Result<(), StorageError> {
    let target = resolve_writable(root, relative)?;
    if target == root {
        Err(StorageError("refusing to remove the data root".into()))
    } else if target.exists() {
        history::keep_removed(root, Path::new(relative), &history::removal_folder())?;
        if target.is_dir() {
            fs::remove_dir_all(&target)?;
        } else {
            fs::remove_file(&target)?;
        }
        Ok(())
    } else {
        Ok(())
    }
}

#[tauri::command(async)]
pub fn storage_remove(state: State<'_, StorageState>, path: String) -> Result<(), StorageError> {
    remove_data(&state.root(Area::Data)?, &path)
}

#[tauri::command(async)]
pub fn storage_asset_path(state: State<'_, StorageState>, area: Area, path: String) -> Result<String, StorageError> {
    Ok(resolve(&state.root(area)?, &path)?.to_string_lossy().into_owned())
}

fn copy_recursive(from: &Path, to: &Path) -> Result<(), StorageError> {
    if from.is_dir() {
        fs::create_dir_all(to)?;
        for item in fs::read_dir(from)? {
            let item = item?;
            copy_recursive(&item.path(), &to.join(item.file_name()))?;
        }
    } else {
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(from, to)?;
    }
    Ok(())
}

/// Copies a file or folder below `source_root` into the data area, file by file like any write.
pub(crate) fn copy_into_data(source_root: &Path, data_root: &Path, from: &str, to: &str) -> Result<(), StorageError> {
    let source = resolve(source_root, from)?;
    if source.is_dir() {
        for file in history::files_under(&source)? {
            let target = Path::new(to).join(&file);
            write_data(data_root, &target.to_string_lossy(), &fs::read(source.join(&file))?)?;
        }
        Ok(())
    } else if source.is_file() {
        write_data(data_root, to, &fs::read(&source)?)
    } else {
        Err(StorageError(format!("nothing to copy at {from}")))
    }
}

/// Copies a file or folder from either area into the data area.
#[tauri::command(async)]
pub fn storage_copy(state: State<'_, StorageState>, area: Area, from: String, to: String) -> Result<(), StorageError> {
    copy_into_data(&state.root(area)?, &state.root(Area::Data)?, &from, &to)
}

/// Copies the whole data root `from` into `to`, an existing empty folder that neither contains nor lies inside it.
fn copy_data_root(from: &Path, to: &Path) -> Result<(), StorageError> {
    if !to.is_absolute() || !to.is_dir() {
        Err(StorageError(format!("choose an existing empty folder: {}", to.display())))
    } else {
        let source = fs::canonicalize(from)?;
        let target = fs::canonicalize(to)?;
        if target.starts_with(&source) || source.starts_with(&target) {
            Err(StorageError(format!(
                "the new folder must be outside the data folder and not contain it: {}",
                to.display()
            )))
        } else if fs::read_dir(&target)?.next().is_some() {
            Err(StorageError(format!("the new folder is not empty: {}", to.display())))
        } else {
            for item in fs::read_dir(&source)? {
                let item = item?;
                let to = target.join(item.file_name());
                if item.file_type()?.is_dir() && history::in_history(Path::new(&item.file_name())) {
                    history::copy_history(&item.path(), &to)?;
                } else {
                    copy_recursive(&item.path(), &to)?;
                }
            }
            Ok(())
        }
    }
}

/// Copies the data root into the empty folder `path` and makes that folder the data root.
#[tauri::command(async)]
pub fn storage_copy_data_root(
    app: AppHandle,
    state: State<'_, StorageState>,
    grants: State<'_, Grants>,
    path: String,
) -> Result<Roots, StorageError> {
    let target = grants.check(&path)?;
    secrets::check_data_root(&app, &target)?;
    copy_data_root(&state.root(Area::Data)?, &target)?;
    switch_data_root(&app, &state, target)
}

#[cfg(test)]
mod tests {
    use super::*;

    // In the project's ignored data-local/, so test files never leave the repo.
    fn test_dir(name: &str) -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("data-local")
            .join(format!("storage-test-{name}"));
        if dir.exists() {
            fs::remove_dir_all(&dir).unwrap();
        }
        fs::create_dir_all(dir.join("root/library/maps/m1/assets")).unwrap();
        fs::write(dir.join("root/settings.json"), b"{}").unwrap();
        fs::write(dir.join("root/library/maps/m1/assets/map.png"), b"PNGDATA").unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn data_writes_keep_a_history_that_listings_hide() {
        let dir = test_dir("history");
        let root = dir.join("root");
        write_data(&root, "settings.json", b"{\"a\": 1}").unwrap();
        let kept = root.join(history::HISTORY_DIR).join(history::today()).join("settings.json");
        assert_eq!(fs::read(kept).unwrap(), b"{}");
        let names: Vec<_> = list_area(&root, "").unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["library", "settings.json"]);
        assert!(write_data(&root, "History/x.json", b"{}").is_err());
        assert!(resolve_writable(&root, "./history").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn removing_a_document_edited_the_same_day_keeps_its_last_content() {
        let dir = test_dir("removal");
        let root = dir.join("root");
        let map = "library/maps/m1/map.json";
        for content in ["empty", "a day of work"] {
            write_data(&root, map, content.as_bytes()).unwrap();
        }
        write_data(&root, map, b"finished").unwrap();
        remove_data(&root, "library/maps/m1").unwrap();
        let kept: Vec<_> = fs::read_dir(root.join(history::HISTORY_DIR))
            .unwrap()
            .filter_map(|item| fs::read(item.unwrap().path().join(map)).ok())
            .collect();
        assert_eq!(kept.len(), 2);
        assert!(kept.contains(&b"empty".to_vec()));
        assert!(kept.contains(&b"finished".to_vec()));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn copies_the_data_root_into_an_empty_folder() {
        let dir = test_dir("copy");
        let target = dir.join("copy");
        fs::create_dir_all(&target).unwrap();
        write_data(&dir.join("root"), "settings.json", b"{\"a\": 1}").unwrap();
        copy_data_root(&dir.join("root"), &target).unwrap();
        assert_eq!(fs::read(target.join("settings.json")).unwrap(), b"{\"a\": 1}");
        assert_eq!(fs::read(target.join("library/maps/m1/assets/map.png")).unwrap(), b"PNGDATA");
        let kept = Path::new(history::HISTORY_DIR).join(history::today()).join("settings.json");
        assert_eq!(fs::read(target.join(kept)).unwrap(), b"{}");
        assert!(dir.join("root/settings.json").is_file());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn writes_leave_no_temp_files() {
        let dir = test_dir("atomic");
        let target = dir.join("root/library/maps/m1/map.json");
        write_atomic(&target, b"one").unwrap();
        write_atomic(&target, b"two").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"two");
        let names: Vec<_> = list_dir(&dir.join("root/library/maps/m1")).unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["assets", "map.json"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn falls_back_unless_the_bootstrap_names_an_existing_folder() {
        let dir = test_dir("bootstrap");
        let bootstrap = dir.join("bootstrap.json");
        let named = |root: &Path| serde_json::json!({ "dataRoot": root }).to_string();
        fs::write(&bootstrap, named(&dir.join("root"))).unwrap();
        assert_eq!(configured_root(&bootstrap).unwrap(), dir.join("root"));
        fs::write(&bootstrap, named(&dir.join("unplugged"))).unwrap();
        assert!(configured_root(&bootstrap).is_err());
        fs::write(&bootstrap, "{ broken").unwrap();
        assert!(configured_root(&bootstrap).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_unsafe_copy_targets() {
        let dir = test_dir("refuse");
        let root = dir.join("root");
        let full = dir.join("full");
        fs::create_dir_all(&full).unwrap();
        fs::write(full.join("keep.txt"), b"x").unwrap();
        let inside = root.join("inside");
        fs::create_dir_all(&inside).unwrap();
        assert!(copy_data_root(&root, &full).is_err());
        assert!(copy_data_root(&root, &inside).is_err());
        assert!(copy_data_root(&root, &root).is_err());
        assert!(copy_data_root(&root, &dir).is_err());
        assert!(copy_data_root(&root, &dir.join("missing")).is_err());
        assert!(copy_data_root(&root, Path::new("relative")).is_err());
        assert_eq!(fs::read(full.join("keep.txt")).unwrap(), b"x");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn imports_a_picked_file_into_the_data_area() {
        let dir = test_dir("import");
        let picked = dir.join("picked");
        fs::create_dir_all(&picked).unwrap();
        fs::write(picked.join("goblin.jpg"), b"JPG").unwrap();
        let root = dir.join("root");
        import_file(&root, &picked.join("goblin.jpg"), "library/creatures/assets/g.jpg").unwrap();
        assert_eq!(fs::read(root.join("library/creatures/assets/g.jpg")).unwrap(), b"JPG");
        assert!(import_file(&root, &picked, "x.jpg").is_err());
        assert!(import_file(&root, &picked.join("goblin.jpg"), "../escape.jpg").is_err());
        assert!(!dir.join("escape.jpg").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn accepts_export_targets_outside_protected_folders_only() {
        let dir = test_dir("export");
        let root = dir.join("root");
        let out = dir.join("out");
        fs::create_dir_all(&out).unwrap();
        let protected = [root.clone()];
        let path = |p: &Path| p.to_string_lossy().into_owned();
        let target = export_target(&path(&out.join("Chapel.GLB")), &protected).unwrap();
        assert_eq!(target, fs::canonicalize(&out).unwrap().join("Chapel.GLB"));
        assert!(export_target(&path(&out.join("map.json")), &protected).is_err());
        assert!(export_target(&path(&out.join("missing/map.png")), &protected).is_err());
        assert!(export_target(&path(&root.join("library/maps/m1/assets/map.png")), &protected).is_err());
        assert!(export_target(&path(&root.join("x.dd2vtt")), &protected).is_err());
        assert!(export_target("relative.zip", &protected).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
