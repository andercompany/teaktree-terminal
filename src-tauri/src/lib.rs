// The desktop app: the same screen as the browser version, in a native
// window, with drawings, settings, ideas and scripts kept as files in the OS
// app-data folder. Market data still comes from Binance inside the screen.

mod files;

use std::path::PathBuf;
use tauri::Manager;

struct DataDir(PathBuf);

/// Every stored file as [key, text] pairs, read once when the screen starts.
#[tauri::command]
fn storage_read_all(dir: tauri::State<DataDir>) -> Result<Vec<(String, String)>, String> {
    files::read_all(&dir.0)
}

#[tauri::command]
fn storage_write(dir: tauri::State<DataDir>, key: String, text: String) -> Result<(), String> {
    files::write(&dir.0, &key, &text)
}

#[tauri::command]
fn storage_remove(dir: tauri::State<DataDir>, key: String) -> Result<(), String> {
    files::remove(&dir.0, &key)
}

/// Where the files are, so the screen can show it.
#[tauri::command]
fn storage_folder(dir: tauri::State<DataDir>) -> String {
    dir.0.display().to_string()
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(DataDir(dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![storage_read_all, storage_write, storage_remove, storage_folder])
        .run(tauri::generate_context!())
        .expect("the teaktree terminal window could not start");
}
