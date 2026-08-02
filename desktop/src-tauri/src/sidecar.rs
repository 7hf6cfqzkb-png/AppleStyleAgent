use std::process::Command as StdCommand;
use std::sync::Mutex;
use tokio::process::Command;

static SIDECAR_PID: Mutex<Option<u32>> = Mutex::new(None);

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
    let guard = SIDECAR_PID.lock().unwrap();
    match *guard {
        Some(_) => SidecarStatus::Running,
        None => SidecarStatus::Stopped,
    }
}

pub async fn start() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // Kill any existing process on port 8000 before starting
    let _ = std::process::Command::new("lsof")
        .args(["-ti:8000"])
        .output()
        .map(|out| {
            let pids = String::from_utf8_lossy(&out.stdout);
            for pid in pids.split_whitespace() {
                let _ = std::process::Command::new("kill").arg("-9").arg(pid).output();
            }
        });

    let child = Command::new("uvicorn")
        .args([
            "your_agent.service.app:app",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
            "--log-level",
            "warning",
        ])
        .spawn()?;

    let pid = child.id().unwrap_or(0);
    {
        let mut guard = SIDECAR_PID.lock().unwrap();
        *guard = Some(pid);
    }

    // Wait briefly for startup
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    // Verify health
    match reqwest::get("http://127.0.0.1:8000/health").await {
        Ok(resp) if resp.status().is_success() => Ok(()),
        Ok(resp) => Err(format!("Health check returned {}", resp.status()).into()),
        Err(e) => Err(format!("Health check failed: {}", e).into()),
    }
}

pub async fn restart() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // Kill existing process if running
    let pid_to_kill = {
        let mut guard = SIDECAR_PID.lock().unwrap();
        let pid = *guard;
        *guard = None;
        pid
    };
    if let Some(pid) = pid_to_kill {
        let _ = Command::new("kill").arg(pid.to_string()).output().await;
    }
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    start().await
}
