fn main() {
    generate_builtin_plugins();
    if std::env::var_os("CARGO_FEATURE_CUSTOM_PROTOCOL").is_some()
        || std::env::var_os("CARGO_FEATURE_E2E").is_some()
    {
        bundle_frontend();
    }
    tauri_build::build()
}

// The CLI and desktop tests supply different overlays. Keep their window,
// identity and signing settings, and let an explicit asset override win.
fn bundle_frontend() {
    use std::{env, path::PathBuf, process::Command};
    let mut config: serde_json::Value =
        serde_json::from_str(&env::var("TAURI_CONFIG").unwrap_or_else(|_| "{}".into()))
            .expect("invalid TAURI_CONFIG");
    if config.pointer("/build/frontendDist").is_some() {
        return;
    }
    println!("cargo:rerun-if-changed=../src");
    println!("cargo:rerun-if-changed=../scripts/build-frontend.mjs");
    println!("cargo:rerun-if-changed=../package-lock.json");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("frontend");
    let status = Command::new("node")
        .arg("../scripts/build-frontend.mjs")
        .arg(&output)
        .status()
        .expect("install Node.js 22 or newer to build the desktop frontend");
    assert!(
        status.success(),
        "frontend build failed, run npm ci at the repository root"
    );
    // FrontendDist tries URL parsing first, so a Windows drive letter like
    // C: becomes a URL scheme and Tauri embeds no files. A canonical Windows
    // path has a verbatim prefix and works with external Cargo target dirs.
    config["build"]["frontendDist"] = serde_json::json!(output.canonicalize().unwrap());
    let overlay = config.to_string();
    // tauri-build reads the build script environment. generate_context! reads
    // the compiler environment in a separate process.
    env::set_var("TAURI_CONFIG", &overlay);
    println!("cargo:rustc-env=TAURI_CONFIG={overlay}");
}

fn generate_builtin_plugins() {
    use std::{env, fs, path::PathBuf};
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("builtin_plugins");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut directories: Vec<_> = fs::read_dir(&root)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.join("manifest.json").is_file())
        .collect();
    directories.sort();
    let mut generated = String::from("const BUNDLED_PLUGINS: &[BundledPlugin] = &[\n");
    for directory in directories {
        let manifest_path = directory.join("manifest.json");
        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        let id = manifest["id"].as_str().expect("plugin ID");
        assert_eq!(directory.file_name().unwrap().to_str().unwrap(), id);
        assert_eq!(manifest["api_version"], "1");
        let entry = manifest["entry"].as_str().expect("plugin entry");
        assert_eq!(entry, "plugin.mjs");
        let icon = manifest["icon"].as_str().expect("bundled plugin icon");
        assert_eq!(std::path::Path::new(icon).components().count(), 1);
        let entry_path = directory.join(entry);
        let icon_path = directory.join(icon);
        assert!(entry_path.is_file() && icon_path.is_file());
        generated.push_str(&format!(
            "BundledPlugin {{ id: {id:?}, manifest: include_str!({manifest_path:?}), code: include_str!({entry_path:?}), assets: &[({icon:?}, include_bytes!({icon_path:?}) as &[u8])] }},\n"
        ));
    }
    generated.push_str("];\n");
    fs::write(
        PathBuf::from(env::var("OUT_DIR").unwrap()).join("builtin_plugins.rs"),
        generated,
    )
    .unwrap();
}
