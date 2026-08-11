pub mod config;
pub mod sidecar;
pub mod tray;

use tauri::Manager;

#[cfg(not(target_os = "windows"))]
fn set_dark_titlebar(_window: &tauri::WebviewWindow) {}

#[cfg(target_os = "windows")]
fn set_dark_titlebar(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *const c_void,
            dwAttribute: u32,
            pvAttribute: *const c_void,
            cbAttribute: u32,
        ) -> i32;
    }
    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_CAPTION_COLOR: u32 = 35;

    if let Ok(hwnd) = window.hwnd() {
        let hwnd_ptr = hwnd.0 as *const c_void;
        let use_dark: i32 = 1;
        unsafe {
            DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &use_dark as *const _ as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );
            // BGR: #1a1a22 → 0x00221a1a
            let caption_color: u32 = 0x00221a1a;
            DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_CAPTION_COLOR,
                &caption_color as *const _ as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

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

/// Open an arbitrary filesystem path in the OS file explorer / default
/// handler. Used by the Settings panel's "Open Logs Directory" button,
/// which first fetches the path from the backend's
/// `/diagnostics/logs-path` endpoint. Generic so it can be reused for
/// any path the frontend obtains from the backend.
#[tauri::command]
async fn open_path(path: String) -> Result<(), String> {
    opener::open(&path).map_err(|e| format!("Failed to open path {}: {}", path, e))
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
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                set_dark_titlebar(&window);
                // Navigate to the FastAPI backend so the frontend shares the
                // same origin (http://127.0.0.1:8000) as the VSCode webview.
                // This ensures localStorage (workspaces, profiles, settings)
                // is shared across all clients — no origin-island problem.
                let _ = window.eval(
                    "window.location.replace('http://127.0.0.1:8000')"
                );
            }

            // Standalone mode: the FastAPI backend is launched and owned by the
            // PyInstaller wrapper (your-agent.exe). Do NOT auto-start a sidecar
            // here — sidecar::start would kill_port_8000 and clobber the already
            // running backend. The sidecar_* commands below stay available so the
            // tray / config UI can still restart it on demand.
            tray::setup_tray(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            update_config,
            open_config_file,
            open_path,
            restart_sidecar,
            sidecar_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
