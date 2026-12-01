use std::path::Path;

fn main() {
    // tauri.conf.json bundles resources/agent, which scripts/bundle-agent.mjs fills. A debug build
    // without it gets an empty folder and falls back to a global agent.
    let agent = Path::new("resources/agent");
    std::fs::create_dir_all(agent).expect("could not create src-tauri/resources/agent");

    // A release without the bundled agent would quietly run whatever `localcode-agent` the user
    // has installed globally, or none at all.
    println!("cargo:rerun-if-changed=resources/agent/VERSION");
    println!("cargo:rerun-if-env-changed=LOCALCODE_ALLOW_NO_AGENT");
    let release = std::env::var("PROFILE").is_ok_and(|p| p == "release");
    let allowed = std::env::var("LOCALCODE_ALLOW_NO_AGENT").is_ok_and(|v| v == "1");
    if release && !allowed && !agent.join("VERSION").is_file() {
        eprintln!(
            "error: src-tauri/resources/agent has no bundled agent. Run `node scripts/bundle-agent.mjs` before a release build, \
             or set LOCALCODE_ALLOW_NO_AGENT=1 for a release build without it."
        );
        std::process::exit(1);
    }

    tauri_build::build()
}
