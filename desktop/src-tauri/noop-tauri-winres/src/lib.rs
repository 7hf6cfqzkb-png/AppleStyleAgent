pub enum VersionInfo {
    FILEVERSION,
    PRODUCTVERSION,
    FILEOS,
    FILETYPE,
    FILESUBTYPE,
    FILEFLAGSMASK,
    FILEFLAGS,
}

pub struct WindowsResource {}

impl WindowsResource {
    pub fn new() -> Self { Self {} }
    pub fn set(&mut self, _name: &str, _value: &str) -> &mut Self { self }
    pub fn set_language(&mut self, _language: u16) -> &mut Self { self }
    pub fn set_icon(&mut self, _path: &str) -> &mut Self { self }
    pub fn set_icon_with_id(&mut self, _path: &str, _name_id: &str) -> &mut Self { self }
    pub fn set_version_info(&mut self, _field: VersionInfo, _value: u64) -> &mut Self { self }
    pub fn set_manifest(&mut self, _manifest: &str) -> &mut Self { self }
    pub fn set_manifest_file(&mut self, _file: &str) -> &mut Self { self }
    pub fn set_resource_file(&mut self, _path: &str) -> &mut Self { self }
    pub fn append_rc_content(&mut self, _content: &str) -> &mut Self { self }
    pub fn set_toolkit_path(&mut self, _path: &str) -> &mut Self { self }
    pub fn set_windres_path(&mut self, _path: &str) -> &mut Self { self }
    pub fn set_ar_path(&mut self, _path: &str) -> &mut Self { self }
    pub fn add_toolkit_include(&mut self, _add: bool) -> &mut Self { self }
    pub fn set_output_directory(&mut self, _path: &str) -> &mut Self { self }
    pub fn compile(&self) -> std::io::Result<()> { Ok(()) }
    pub fn compile_for(&self, _binaries: &[&str]) -> std::io::Result<()> { Ok(()) }
}
