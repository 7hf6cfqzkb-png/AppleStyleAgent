use your_agent_desktop::sidecar::SidecarStatus;

#[test]
fn test_sidecar_status_display() {
    assert_eq!(SidecarStatus::Running.to_string(), "running");
    assert_eq!(SidecarStatus::Stopped.to_string(), "stopped");
    assert_eq!(SidecarStatus::Starting.to_string(), "starting");
}
