fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rerun-if-changed=mobile.m");
        cc::Build::new()
            .file("mobile.m")
            .flag("-fobjc-arc")
            .compile("mobile_control");
    }
    tauri_build::build();
}
