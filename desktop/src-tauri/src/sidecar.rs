use std::path::PathBuf;
use std::process::Command as StdCommand;
use std::sync::Mutex;
use tauri::AppHandle;
use tauri::Manager;
use tokio::process::{Child, Command};

static SIDECAR_CHILD: Mutex<Option<Child>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SidecarStatus {
    Running,
    Stopped,
    Starting,
}

impl std::fmt::Display for SidecarStatus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SidecarStatus::Running => write!(f, "running"),
            SidecarStatus::Stopped => write!(f, "stopped"),
            SidecarStatus::Starting => write!(f, "starting"),
        }
    }
}

pub async fn status() -> SidecarStatus {
    let guard = SIDECAR_CHILD.lock().unwrap();
    match *guard {
        Some(_) => SidecarStatus::Running,
        None => SidecarStatus::Stopped,
    }
}

/// Find the bundled sidecar binary, if it exists.
pub fn find_binary(app_handle: &AppHandle) -> Option<PathBuf> {
    if let Ok(resource_dir) = app_handle.path().resource_dir() {
        let bundled = resource_dir.join("sidecar").join("your-agent-sidecar.exe");
        if bundled.exists() {
            return Some(bundled);
        }
    }
    None
}

/// Kill any process listening on port 8000.
fn kill_port_8000() {
    #[cfg(unix)]
    {
        let _ = StdCommand::new("lsof")
            .args(["-ti:8000"])
            .output()
            .map(|out| {
                let pids = String::from_utf8_lossy(&out.stdout);
                for pid in pids.split_whitespace() {
                    let _ = StdCommand::new("kill").arg("-9").arg(pid).output();
                }
            });
    }

    #[cfg(windows)]
    {
        // netstat -ano | findstr :8000 | findstr LISTENING → parse PID → taskkill
        let _ = StdCommand::new("cmd")
            .args([
                "/C",
                "for /f \"tokens=5\" %a in ('netstat -ano ^| findstr :8000 ^| findstr LISTENING 2^>nul') do taskkill /F /PID %a 2>nul",
            ])
            .output();
    }
}

/// Start the sidecar process.
///
/// If `binary` is Some, spawn the bundled PyInstaller executable.
/// Otherwise, fall back to `uvicorn` from PATH (dev mode).
pub async fn start(
    binary: Option<PathBuf>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    kill_port_8000();

    let child: Child = if let Some(exe_path) = &binary {
        Command::new(exe_path).spawn()?
    } else {
        Command::new("uvicorn")
            .args([
                "your_agent.service.app:app",
                "--host",
                "127.0.0.1",
                "--port",
                "8000",
                "--log-level",
                "warning",
            ])
            .spawn()?
    };

    let pid = child.id().unwrap_or(0);

    // Store child so it isn't killed on drop
    {
        let old_child = {
            let mut guard = SIDECAR_CHILD.lock().unwrap();
            guard.take()
        };
        if let Some(mut old) = old_child {
            let _ = old.kill().await;
        }
        let mut guard = SIDECAR_CHILD.lock().unwrap();
        *guard = Some(child);
    }

    // Wait briefly for startup
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    // Verify health
    match reqwest::get("http://127.0.0.1:8000/health").await {
        Ok(resp) if resp.status().is_success() => {
            if let Some(path) = binary {
                eprintln!("[sidecar] Bundled binary started (pid={}): {}", pid, path.display());
            } else {
                eprintln!("[sidecar] uvicorn started (pid={})", pid);
            }
            Ok(())
        }
        Ok(resp) => Err(format!("Health check returned {}", resp.status()).into()),
        Err(e) => Err(format!("Health check failed: {}", e).into()),
    }
}

/// Kill the running sidecar and start a new one.
pub async fn restart(
    binary: Option<PathBuf>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let child = {
        let mut guard = SIDECAR_CHILD.lock().unwrap();
        guard.take()
    };
    if let Some(mut child) = child {
        let _ = child.kill().await;
    }
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    start(binary).await
}
