// The engine's files: one JSON file per pair's drawings, per trade idea and
// per script, plus one settings file, in the OS app-data folder.
//
// This layer only moves text in and out of files. What the text means (file
// formats, versions, broken files) is decided by the screen's TypeScript
// parsers, so those rules live in one place. Keys are the same ones the
// browser version uses in localStorage, so both run the same store code.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

/// A folder of files, one per key with this prefix.
const FOLDERS: [(&str, &str); 3] = [
    ("teaktree.drawings.", "drawings"),
    ("teaktree.idea.", "ideas"),
    ("teaktree.script.", "scripts"),
];
const SETTINGS_KEY: &str = "teaktree.settings";
const SETTINGS_FILE: &str = "settings.json";

/// Letters, digits, `_` and `-`, 1 to 64 long: safe as a file name everywhere.
/// The same rule as the idea and script ids.
pub fn is_safe_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Where a key's file lives. Errors for a key the engine doesn't store, or a
/// name that isn't safe as a file name (no `..`, slashes or drive letters).
pub fn path_for(root: &Path, key: &str) -> Result<PathBuf, String> {
    if key == SETTINGS_KEY {
        return Ok(root.join(SETTINGS_FILE));
    }
    for (prefix, folder) in FOLDERS {
        if let Some(name) = key.strip_prefix(prefix) {
            if !is_safe_name(name) {
                return Err(format!("\"{name}\" is not a safe file name."));
            }
            return Ok(root.join(folder).join(format!("{name}.json")));
        }
    }
    Err(format!("\"{key}\" is not something the engine stores."))
}

/// Every stored file as (key, text). Files that aren't `*.json`, or whose name
/// isn't safe, are left out. A file that isn't valid UTF-8 is passed on with
/// replacement characters, so the screen's parser reports it as broken
/// instead of it vanishing. Folders that don't exist yet are empty.
pub fn read_all(root: &Path) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    if let Some(text) = read_text(&root.join(SETTINGS_FILE))? {
        out.push((SETTINGS_KEY.to_string(), text));
    }
    for (prefix, folder) in FOLDERS {
        let dir = root.join(folder);
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("Could not read {}: {e}", dir.display())),
        };
        let mut names = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| format!("Could not read {}: {e}", dir.display()))?;
            let file = entry.file_name();
            let Some(file) = file.to_str() else { continue };
            let Some(name) = file.strip_suffix(".json") else { continue };
            if is_safe_name(name) && entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                names.push(name.to_string());
            }
        }
        names.sort();
        for name in names {
            if let Some(text) = read_text(&dir.join(format!("{name}.json")))? {
                out.push((format!("{prefix}{name}"), text));
            }
        }
    }
    Ok(out)
}

fn read_text(path: &Path) -> Result<Option<String>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

/// Writes the whole file. It goes to a temporary file first, which then
/// replaces the old one, so a crash mid-write never leaves half a file.
pub fn write(root: &Path, key: &str, text: &str) -> Result<(), String> {
    let path = path_for(root, key)?;
    let dir = path.parent().expect("every path has a folder");
    fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let tmp = path.with_extension("json.tmp");
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, &path)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save {}: {e}", path.display())
    })
}

/// Deletes the file. Deleting one that doesn't exist is not an error.
pub fn remove(root: &Path, key: &str) -> Result<(), String> {
    let path = path_for(root, key)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete {}: {e}", path.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn keys_map_to_one_file_each() {
        let r = Path::new("/data");
        assert_eq!(path_for(r, "teaktree.settings").unwrap(), r.join("settings.json"));
        assert_eq!(path_for(r, "teaktree.drawings.BTCUSDT").unwrap(), r.join("drawings").join("BTCUSDT.json"));
        assert_eq!(path_for(r, "teaktree.idea.a-1_b").unwrap(), r.join("ideas").join("a-1_b.json"));
        assert_eq!(path_for(r, "teaktree.script.cvd").unwrap(), r.join("scripts").join("cvd.json"));
    }

    #[test]
    fn unsafe_names_and_unknown_keys_are_refused() {
        let r = Path::new("/data");
        for key in [
            "teaktree.idea.",
            "teaktree.idea...",
            "teaktree.idea../settings",
            "teaktree.drawings.a/b",
            "teaktree.drawings.a\\b",
            "teaktree.script.C:x",
            "teaktree.script.a.b",
            "teaktree.pair",
            "other",
        ] {
            assert!(path_for(r, key).is_err(), "{key} should be refused");
        }
        assert!(path_for(r, &format!("teaktree.idea.{}", "a".repeat(64))).is_ok());
        assert!(path_for(r, &format!("teaktree.idea.{}", "a".repeat(65))).is_err());
    }

    #[test]
    fn write_then_read_back_and_replace() {
        let d = root();
        write(d.path(), "teaktree.drawings.BTCUSDT", "{\"a\":1}").unwrap();
        write(d.path(), "teaktree.drawings.BTCUSDT", "{\"a\":2}").unwrap();
        write(d.path(), "teaktree.settings", "{}").unwrap();
        assert_eq!(
            read_all(d.path()).unwrap(),
            vec![
                ("teaktree.settings".to_string(), "{}".to_string()),
                ("teaktree.drawings.BTCUSDT".to_string(), "{\"a\":2}".to_string()),
            ]
        );
        assert!(!d.path().join("drawings").join("BTCUSDT.json.tmp").exists());
    }

    #[test]
    fn empty_folder_reads_as_nothing() {
        assert_eq!(read_all(root().path()).unwrap(), vec![]);
    }

    #[test]
    fn remove_deletes_and_missing_is_fine() {
        let d = root();
        write(d.path(), "teaktree.idea.k1", "x").unwrap();
        remove(d.path(), "teaktree.idea.k1").unwrap();
        remove(d.path(), "teaktree.idea.k1").unwrap();
        remove(d.path(), "teaktree.idea.never").unwrap();
        assert_eq!(read_all(d.path()).unwrap(), vec![]);
    }

    #[test]
    fn listing_skips_other_files_and_keeps_broken_ones_for_the_screen() {
        let d = root();
        let ideas = d.path().join("ideas");
        fs::create_dir_all(&ideas).unwrap();
        fs::write(ideas.join("good.json"), "{}").unwrap();
        fs::write(ideas.join("broken.json"), [0xff, 0xfe, b'{']).unwrap();
        fs::write(ideas.join("notes.txt"), "x").unwrap();
        fs::write(ideas.join("bad name.json"), "{}").unwrap();
        fs::write(ideas.join("left.json.tmp"), "{}").unwrap();
        fs::create_dir_all(ideas.join("folder.json")).unwrap();
        let all = read_all(d.path()).unwrap();
        let keys: Vec<&str> = all.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys, vec!["teaktree.idea.broken", "teaktree.idea.good"]);
        assert!(all[0].1.contains('\u{fffd}'));
    }

    #[test]
    fn writing_a_refused_key_writes_nothing() {
        let d = root();
        assert!(write(d.path(), "teaktree.idea.../x", "x").is_err());
        assert!(remove(d.path(), "teaktree.pair").is_err());
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 0);
    }
}
