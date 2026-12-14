use tauri_plugin_dialog::DialogExt;

mod prepared;

#[tauri::command]
fn list_prepared_books() -> Result<Vec<(String, String)>, String> {
    let exe = std::env::current_exe().map_err(|_| "无法确定软件所在目录。".to_string())?;
    let Some(parent) = exe.parent().and_then(|dir| dir.parent()) else {
        return Ok(Vec::new());
    };
    prepared::list(&parent.join("消费流水"))
}

#[tauri::command]
async fn save_book_json(app: tauri::AppHandle, file_name: String, content: String) -> Result<bool, String> {
    let selected = app
        .dialog()
        .file()
        .set_file_name(file_name)
        .add_filter("JSON", &["json"])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(false);
    };
    let path = selected.into_path().map_err(|error| error.to_string())?;
    std::fs::write(path, content).map_err(|error| error.to_string())?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_book_json, list_prepared_books])
        .run(tauri::generate_context!())
        .expect("Koin failed to start");
}
