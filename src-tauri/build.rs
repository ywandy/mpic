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
            "QuartzCore",
            "AVFoundation",
            "CoreMedia",
            "UniformTypeIdentifiers",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=native/recycle.cpp");
        cc::Build::new()
            .cpp(true)
            .file("native/recycle.cpp")
            .compile("mpic_recycle");
        for lib in ["ole32", "shell32", "advapi32", "uuid"] {
            println!("cargo:rustc-link-lib={lib}");
        }
    }
    tauri_build::build()
}
