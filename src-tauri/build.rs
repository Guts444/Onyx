fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rustc-link-lib=mpv");
        println!("cargo:rustc-link-lib=GL");
    }
    tauri_build::build()
}
