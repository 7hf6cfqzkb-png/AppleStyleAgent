pub mod config;
pub mod sidecar;
pub mod tray;

use tauri::Emitter;

#[tauri::command]
async fn get_config() -> Result<config::AppConfig, String> {
    config::read_config().map_err(|e| e.to_string())
}

#[tauri::command]
async fn update_config(updates: serde_json::Value) -> Result<config::AppConfig, String> {
    config::patch_config(updates).map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_config_file() -> Result<(), String> {
    let path = config::config_path();
    opener::open(&path).map_err(|e| format!("Failed to open config file: {}", e))
}

#[tauri::command]
async fn restart_sidecar(app_handle: tauri::AppHandle) -> Result<(), String> {
    let binary = sidecar::find_binary(&app_handle);
    sidecar::restart(binary).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn sidecar_status() -> Result<String, String> {
    Ok(sidecar::status().await.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let binary = sidecar::find_binary(app.handle());
            tauri::async_runtime::spawn(async move {
                if let Err(e) = sidecar::start(binary).await {
                    eprintln!("Failed to start sidecar: {}", e);
                }
                handle.emit("sidecar-ready", ()).ok();
            });
            tray::setup_tray(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            update_config,
            open_config_file,
            restart_sidecar,
            sidecar_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
