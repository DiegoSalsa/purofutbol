use std::{
    env, fs,
    path::{Path, PathBuf},
};

#[cfg(windows)]
use webview2_com_sys as _;

fn main() {
    let path = "../config/sources.ts";
    println!("cargo:rerun-if-changed={path}");
    let config = fs::read_to_string(path).expect("config/sources.ts");
    let object = |name: &str| -> serde_json::Value {
        let (_, value) = config
            .split_once(&format!("export const {name} = "))
            .expect("export de configuración");
        let (json, _) = value
            .split_once(" as const")
            .expect("objeto de configuración");
        serde_json::from_str(json)
            .expect("la configuración compartida debe ser compatible con JSON")
    };
    let generated = serde_json::json!({
        "endpoints": object("endpoints"),
        "media": object("nativeMedia"),
        "club": object("nativeClub")
    });
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    fs::write(out.join("sources.json"), generated.to_string()).expect("escribir configuración");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        copy_webview_loader(&out);
    }
}

fn copy_webview_loader(out: &Path) {
    let architecture = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("x86_64") => "x64",
        Ok("x86") => "x86",
        Ok("aarch64") => "arm64",
        _ => panic!("Arquitectura Windows no compatible con WebView2"),
    };
    let build = out
        .ancestors()
        .find(|ancestor| ancestor.file_name().is_some_and(|name| name == "build"))
        .expect("Directorio build de Cargo");
    let library = Path::new("out")
        .join(architecture)
        .join("WebView2Loader.dll");
    let source = directories(build)
        .filter(|entry| {
            entry
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("webview2-com-sys"))
        })
        .find_map(|entry| {
            let direct = entry.join(&library);
            if direct.is_file() {
                return Some(direct);
            }
            directories(&entry)
                .map(|hash| hash.join(&library))
                .find(|path| path.is_file())
        })
        .expect("Copia redistribuible de WebView2Loader en los artefactos de Cargo");
    println!("cargo:rerun-if-changed={}", source.display());
    let destination = build
        .parent()
        .expect("Perfil de Cargo")
        .join("WebView2Loader.dll");
    let loader = fs::read(source).expect("Leer WebView2Loader");
    if fs::read(&destination).as_deref().ok() != Some(loader.as_slice()) {
        fs::write(destination, loader).expect("Instalar WebView2Loader junto al ejecutable");
    }
}

fn directories(path: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|entry| entry.is_dir())
}
