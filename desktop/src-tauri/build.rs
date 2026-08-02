fn main() {
    tauri_build::build();

    #[cfg(target_os = "windows")]
    embed_resources();
}

#[cfg(target_os = "windows")]
fn embed_resources() {
    use std::path::PathBuf;
    use std::process::Command;

    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("app.manifest");
    let icon_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("icons");
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").unwrap());

    let rc_file = out_dir.join("resources.rc");
    let res_file = out_dir.join("resources.res");
    let obj_file = out_dir.join("resources.obj");

    // Write .rc file with absolute paths
    let rc_content = format!(
        "#define IDI_ICON1 1\r\n#define CREATEPROCESS_MANIFEST_RESOURCE_ID 1\r\n#define RT_MANIFEST 24\r\nIDI_ICON1 ICON \"{}\"\r\nCREATEPROCESS_MANIFEST_RESOURCE_ID RT_MANIFEST \"{}\"\r\n",
        icon_dir.join("icon.ico").display().to_string().replace('\\', "\\\\"),
        manifest.display().to_string().replace('\\', "\\\\"),
    );
    std::fs::write(&rc_file, &rc_content).unwrap();

    // Find SDK tools
    let sdk_versions = ["10.0.26100.0", "10.0.22621.0", "10.0.19041.0"];
    let rc_exe = sdk_versions.iter().find_map(|v| {
        let p = PathBuf::from(format!(
            r"C:\Program Files (x86)\Windows Kits\10\bin\{}\x64\rc.exe",
            v
        ));
        if p.exists() { Some(p) } else { None }
    });

    // Find cvtres from MSVC
    let cvtres_exe = {
        let base = PathBuf::from(
            r"C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Tools\MSVC",
        );
        if let Ok(entries) = std::fs::read_dir(&base) {
            entries.flatten().find_map(|e| {
                let p = e.path().join("bin/Hostx64/x64/cvtres.exe");
                if p.exists() { Some(p) } else { None }
            })
        } else {
            None
        }
    };

    match (&rc_exe, &cvtres_exe) {
        (Some(rc), Some(cvtres)) => {
            // .rc -> .res
            let ok = Command::new(rc)
                .args(["/nologo", "/r", "/fo"])
                .arg(&res_file)
                .arg("/i").arg(&icon_dir)
                .arg("/i").arg(env!("CARGO_MANIFEST_DIR"))
                .arg(&rc_file)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);

            if ok && res_file.exists() {
                // .res -> .obj
                let ok2 = Command::new(cvtres)
                    .args(["/NOLOGO", "/MACHINE:X64"])
                    .arg(format!("/OUT:{}", obj_file.display()))
                    .arg(&res_file)
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);

                if ok2 && obj_file.exists() {
                    // Tell the linker to include this object
                    println!("cargo:rustc-link-arg={}", obj_file.display());
                    println!("cargo:rerun-if-changed={}", icon_dir.join("icon.ico").display());
                    println!("cargo:rerun-if-changed={}", manifest.display());
                }
            }
        }
        _ => {
            println!("cargo:warning=Windows SDK/MSVC tools not found — no embedded resources");
        }
    }
}
