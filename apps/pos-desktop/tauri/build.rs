fn main() {
    // Only our own command may be called from the window, and only where a capability says so.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["ask"]))).expect("the Tauri build failed");
}
