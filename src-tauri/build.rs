fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "ios" {
        let src = "../aer/src-tauri/src/ios_auth.m";
        println!("cargo:rerun-if-changed={src}");
        cc::Build::new()
            .file(src)
            .flag("-fobjc-arc")
            .compile("noto_ios_auth");
        println!("cargo:rustc-link-lib=framework=AuthenticationServices");
        println!("cargo:rustc-link-lib=framework=UIKit");
        println!("cargo:rustc-link-lib=framework=Foundation");
    } else if target_os == "macos" {
        let src = "src/macos_defaults.m";
        println!("cargo:rerun-if-changed={src}");
        cc::Build::new()
            .file(src)
            .flag("-fobjc-arc")
            .compile("noto_macos_defaults");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }
    tauri_build::build();
}
