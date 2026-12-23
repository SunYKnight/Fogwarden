//! This computer's secrets: the key all player links and the DM link derive from, and the relay's DM key. They stay
//! outside the data root, which a remote DM reads and which users share through synced folders. `settings.json`
//! never holds them, whoever writes it.

use std::borrow::Cow;
use std::ffi::OsString;
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::storage::{self, StorageError};

const SECRETS_FILE: &str = "secrets.json";
const SETTINGS_FILE: &str = "settings.json";
/// Section and field of `settings.json` that versions before 16 kept secrets in.
const SECRET_FIELDS: [(&str, &str); 2] = [("playerLinks", "secret"), ("remote", "dmKey")];

pub struct SecretsState {
    path: PathBuf,
}

#[derive(Serialize)]
pub struct SecretFile {
    /// For messages about a file that cannot be used.
    place: String,
    /// None before the first write.
    text: Option<String>,
}

/// `config` unless it lies in the default data root, as on Windows and macOS; then a folder beside it.
fn outside(config: &Path, default_root: &Path) -> PathBuf {
    if config.starts_with(default_root) {
        let mut name = config.file_name().map(OsString::from).unwrap_or_default();
        name.push(".private");
        config.with_file_name(name)
    } else {
        config.to_path_buf()
    }
}

/// Folder for files the data root must not hold.
pub(crate) fn private_dir(app: &AppHandle) -> Result<PathBuf, StorageError> {
    Ok(outside(&app.path().app_config_dir()?, &app.path().app_data_dir()?))
}

pub fn init(app: &AppHandle) -> Result<(), StorageError> {
    app.manage(SecretsState {
        path: private_dir(app)?.join(SECRETS_FILE),
    });
    Ok(())
}

fn with_path(path: &Path, error: impl std::fmt::Display) -> StorageError {
    StorageError(format!("{}: {error}", path.display()))
}

fn read(path: &Path) -> Result<Option<String>, StorageError> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(with_path(path, error)),
    }
}

#[tauri::command(async)]
pub fn secrets_read(state: State<'_, SecretsState>) -> Result<SecretFile, StorageError> {
    Ok(SecretFile {
        place: state.path.display().to_string(),
        text: read(&state.path)?,
    })
}

#[tauri::command(async)]
pub fn secrets_write(state: State<'_, SecretsState>, text: String) -> Result<(), StorageError> {
    storage::write_private(&state.path, text.as_bytes()).map_err(|error| with_path(&state.path, error))
}

/// Whether `relative` names the settings file; Windows ignores case and trailing dots and spaces.
fn is_settings(relative: &Path) -> bool {
    let parts: Vec<_> = relative.components().filter(|c| !matches!(c, Component::CurDir)).collect();
    matches!(parts.as_slice(), [Component::Normal(name)]
        if name.to_string_lossy().trim_end_matches(['.', ' ']).eq_ignore_ascii_case(SETTINGS_FILE))
}

/// The settings document `bytes` without its secrets; None if it held none or is no JSON.
fn stripped(bytes: &[u8]) -> Option<Value> {
    let mut settings: Value = serde_json::from_slice(bytes).ok()?;
    let mut held = false;
    for (section, field) in SECRET_FIELDS {
        let taken = settings
            .get_mut(section)
            .and_then(Value::as_object_mut)
            .and_then(|fields| fields.remove(field));
        held |= taken.is_some_and(|value| value.as_str() != Some(""));
    }
    held.then_some(settings)
}

/// What a write of `bytes` to the data path `relative` stores: a settings file loses its secrets, e.g. when an old
/// version of it is restored. A file that is no JSON passes; it is not read as settings either.
pub(crate) fn without_secrets<'a>(relative: &Path, bytes: &'a [u8]) -> Result<Cow<'a, [u8]>, StorageError> {
    match is_settings(relative).then(|| stripped(bytes)).flatten() {
        Some(settings) => Ok(Cow::Owned(serde_json::to_vec_pretty(&settings)?)),
        None => Ok(Cow::Borrowed(bytes)),
    }
}

/// Whether the folder `root` contains the secrets file.
fn holds(root: &Path, secrets: &Path) -> Result<bool, StorageError> {
    Ok(storage::real_path(secrets)?.starts_with(storage::real_path(root)?))
}

/// Refuses a data root that contains this computer's secrets.
pub(crate) fn check_data_root(app: &AppHandle, root: &Path) -> Result<(), StorageError> {
    if holds(root, &app.state::<SecretsState>().path)? {
        Err(StorageError(format!(
            "{} contains Fogwarden's own configuration folder; choose another folder",
            root.display()
        )))
    } else {
        Ok(())
    }
}

fn check_shareable(root: &Path, secrets: &Path) -> Result<(), StorageError> {
    let exposed = read(&root.join(SETTINGS_FILE))?.is_some_and(|text| stripped(text.as_bytes()).is_some());
    if exposed || holds(root, secrets)? {
        Err(StorageError(format!(
            "the DM link would give out this computer's secrets from the data folder {}; turn the DM link off, or \
             restart Fogwarden and check its messages",
            root.display()
        )))
    } else {
        Ok(())
    }
}

/// Refuses to give a remote DM the data root while secrets can be read there.
pub(crate) fn check_remote_dm(app: &AppHandle, root: &Path) -> Result<(), StorageError> {
    check_shareable(root, &app.state::<SecretsState>().path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(name: &str) -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("secrets-test-{name}"));
        if dir.exists() {
            fs::remove_dir_all(&dir).unwrap();
        }
        fs::create_dir_all(dir.join("root")).unwrap();
        dir
    }

    const OLD_SETTINGS: &[u8] =
        br#"{"schema":"settings","remote":{"url":"https://r.example","dmKey":"kkk"},"playerLinks":{"secret":"sss"}}"#;

    #[test]
    fn the_private_folder_never_lies_in_the_default_data_root() {
        let (config, data) = (Path::new("/u/config/app.id"), Path::new("/u/share/app.id"));
        assert_eq!(outside(config, data), config);
        assert_eq!(outside(data, data), Path::new("/u/share/app.id.private"));
    }

    #[test]
    fn writes_of_the_settings_file_lose_its_secrets() {
        for path in ["settings.json", "./settings.json", "Settings.JSON", "settings.json."] {
            let stored = without_secrets(Path::new(path), OLD_SETTINGS).unwrap();
            let text = String::from_utf8(stored.into_owned()).unwrap();
            assert!(!text.contains("kkk") && !text.contains("sss"), "{path}: {text}");
            assert!(text.contains("https://r.example"));
        }
        let other = without_secrets(Path::new("library/settings.json"), OLD_SETTINGS).unwrap();
        assert_eq!(&*other, OLD_SETTINGS);
        for untouched in [b"{ broken".as_slice(), br#"{"remote":{"url":""},"playerLinks":{"rotations":{}}}"#] {
            assert_eq!(&*without_secrets(Path::new("settings.json"), untouched).unwrap(), untouched);
        }
    }

    #[test]
    fn a_data_root_with_secrets_in_it_is_not_shared() {
        let dir = test_dir("share");
        let root = dir.join("root");
        let secrets = dir.join("private").join(SECRETS_FILE);
        assert!(check_shareable(&root, &secrets).is_ok());
        fs::write(root.join(SETTINGS_FILE), OLD_SETTINGS).unwrap();
        assert!(check_shareable(&root, &secrets).is_err());
        fs::write(root.join(SETTINGS_FILE), without_secrets(Path::new(SETTINGS_FILE), OLD_SETTINGS).unwrap()).unwrap();
        assert!(check_shareable(&root, &secrets).is_ok());
        assert!(check_shareable(&dir, &secrets).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_missing_file_is_empty_and_an_unreadable_one_names_its_path() {
        let dir = test_dir("read");
        let path = dir.join("private").join(SECRETS_FILE);
        assert_eq!(read(&path).unwrap(), None);
        storage::write_private(&path, b"{}").unwrap();
        assert_eq!(read(&path).unwrap().as_deref(), Some("{}"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::write(&path, [0xff, 0xfe]).unwrap();
        assert!(read(&path).unwrap_err().to_string().contains(SECRETS_FILE));
        fs::remove_dir_all(dir).unwrap();
    }
}
