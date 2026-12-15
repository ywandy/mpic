fn main() {
    println!("cargo:rerun-if-changed=../.build/web");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let mut build = cc::Build::new();
        build.flag("-fobjc-arc").flag("-fblocks");
        for name in ["media", "legacy", "desktop"] {
            let path = format!("native/{name}.m");
            println!("cargo:rerun-if-changed={path}");
            build.file(path);
        }
        if std::env::var_os("CARGO_FEATURE_SMOKE").is_some() {
            println!("cargo:rerun-if-changed=../Tests/folder-drop.m");
            build.file("../Tests/folder-drop.m");
        }
        build.compile("mpic_macos");
        for framework in [
            "Foundation",
            "AppKit",
            "WebKit",
            "ImageIO",
            "CoreGraphics",
            "AVFoundation",
            "CoreMedia",
            "UniformTypeIdentifiers",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
