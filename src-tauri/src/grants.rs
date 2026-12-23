//! Which files outside the storage areas the DM window may reach: what the user picked in a native dialog (or
//! dropped on the window) this session, model folders remembered from an earlier pick, and the few places the app
//! looks into by itself. A script injected into the window cannot name any other file.

use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::scope::fs::Event;
use tauri::{AppHandle, Manager, State};

use crate::secrets;
use crate::storage::{self, StorageError};

const REMEMBERED_FILE: &str = "remembered-folders.json";
/// Aurora Builder's folder in the user's documents (`AuroraImportDialog.tsx`).
const AURORA_FOLDER: &str = "5e Character Builder";
/// Steam's library list and Dungeon Alchemist's database, whichever drive they are on (`daCatalog.ts`).
const LOOKUP_FILES: [&str; 3] = [
    "steamapps/libraryfolders.vdf",
    "Dungeon Alchemist_Data/StreamingAssets/Database/BuildingBlocks.json",
    "Dungeon Alchemist_Data/StreamingAssets/Database/ModelStaticData.json",
];

#[derive(Default, Deserialize, Serialize)]
struct Remembered {
    folders: BTreeSet<PathBuf>,
}

pub struct Grants {
    picked: Arc<Mutex<BTreeSet<PathBuf>>>,
    remembered: Mutex<Remembered>,
    remembered_path: PathBuf,
    lookup_folder: Option<PathBuf>,
}

// Both sets stay valid between any two statements that change them.
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn load_remembered(path: &Path) -> Result<Remembered, StorageError> {
    match fs::read(path) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Remembered::default()),
        Err(error) => Err(error.into()),
    }
}

impl Grants {
    fn allows(&self, path: &Path) -> bool {
        let plain = path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir));
        let below = |folder: &PathBuf| path.starts_with(folder);
        plain
            && (LOOKUP_FILES.iter().any(|file| path.ends_with(file))
                || self.lookup_folder.iter().any(below)
                || locked(&self.picked).iter().any(below)
                || locked(&self.remembered).folders.iter().any(below))
    }

    /// `path` if the window may reach it: a granted file or folder or anything below one.
    pub(crate) fn check(&self, path: &str) -> Result<PathBuf, StorageError> {
        let file = PathBuf::from(path);
        if self.allows(&file) {
            Ok(file)
        } else {
            Err(StorageError(format!("choose this file or folder in the dialog again: {path}")))
        }
    }

    fn remember(&self, path: &str) -> Result<(), StorageError> {
        let folder = self.check(path)?;
        let mut remembered = locked(&self.remembered);
        remembered.folders.insert(folder);
        storage::write_private(&self.remembered_path, &serde_json::to_vec_pretty(&*remembered)?)
    }
}

/// Starts recording picks; call it after the storage areas joined the asset scope, which are no picks.
pub fn init(app: &AppHandle) -> Result<(), StorageError> {
    let remembered_path = secrets::private_dir(app)?.join(REMEMBERED_FILE);
    // Losing the list costs one more pick; it must not keep the app from
    // starting.
    let remembered = load_remembered(&remembered_path).unwrap_or_else(|error| {
        eprintln!("{} not used: {error}", remembered_path.display());
        Remembered::default()
    });
    let picked: Arc<Mutex<BTreeSet<PathBuf>>> = Arc::default();
    let picks = picked.clone();
    // The dialog plugin adds every path a dialog returned to this scope, in
    // Rust, before the window learns of it.
    app.asset_protocol_scope().listen(move |event| {
        if let Event::PathAllowed(path) = event {
            locked(&picks).insert(path.clone());
        }
    });
    app.manage(Grants {
        picked,
        remembered: Mutex::new(remembered),
        remembered_path,
        lookup_folder: app.path().document_dir().ok().map(|dir| dir.join(AURORA_FOLDER)),
    });
    Ok(())
}

/// Keeps the picked folder `path` reachable after a restart.
#[tauri::command(async)]
pub fn storage_remember_folder(grants: State<'_, Grants>, path: String) -> Result<(), StorageError> {
    grants.remember(&path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_picked_remembered_and_known_places_are_reachable() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("grants-test");
        if dir.exists() {
            fs::remove_dir_all(&dir).unwrap();
        }
        let path = |relative: &str| dir.join(relative).to_string_lossy().into_owned();
        let start = |picks: &[&str]| Grants {
            picked: Arc::new(Mutex::new(picks.iter().map(|p| dir.join(p)).collect())),
            remembered: Mutex::new(load_remembered(&dir.join(REMEMBERED_FILE)).unwrap()),
            remembered_path: dir.join(REMEMBERED_FILE),
            lookup_folder: Some(dir.join("Documents").join(AURORA_FOLDER)),
        };
        let grants = start(&["models", "save/map.png"]);
        for allowed in [
            "models",
            "models/sub/.hidden/chair.glb",
            "save/map.png",
            "Documents/5e Character Builder/custom/x.xml",
            "Games/steamapps/libraryfolders.vdf",
            "DA/Dungeon Alchemist_Data/StreamingAssets/Database/BuildingBlocks.json",
        ] {
            assert!(grants.check(&path(allowed)).is_ok(), "{allowed}");
        }
        for refused in [
            "",
            "save",
            "save/other.png",
            "models-private/x.glb",
            "models/../.ssh/id_ed25519",
            "Documents/taxes.pdf",
            "Games/steamapps/config.vdf",
        ] {
            assert!(grants.check(&path(refused)).is_err(), "{refused}");
        }
        assert!(grants.check("models/chair.glb").is_err());

        assert!(grants.remember(&path("elsewhere")).is_err());
        grants.remember(&path("models")).unwrap();
        let restarted = start(&[]);
        assert!(restarted.check(&path("models/chair.glb")).is_ok());
        assert!(restarted.check(&path("save/map.png")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
