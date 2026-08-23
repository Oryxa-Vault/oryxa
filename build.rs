use std::{env, fs, path::PathBuf};

fn main() {
    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory"));
    let connectors = root.join("connectors");
    println!("cargo:rerun-if-changed={}", connectors.display());

    let mut files = fs::read_dir(&connectors)
        .expect("read connectors directory")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && matches!(
                    path.extension().and_then(|part| part.to_str()),
                    Some("yaml" | "yml" | "json")
                )
        })
        .collect::<Vec<_>>();
    files.sort();

    let mut generated =
        String::from("pub(crate) const EMBEDDED_CONNECTORS: &[(&str, &str)] = &[\n");
    for path in files {
        let name = path
            .file_name()
            .and_then(|part| part.to_str())
            .expect("connector filename is UTF-8");
        let absolute = path.to_str().expect("connector path is UTF-8");
        generated.push_str(&format!("    ({name:?}, include_str!({absolute:?})),\n"));
    }
    generated.push_str("];\n");

    let output = PathBuf::from(env::var_os("OUT_DIR").expect("build output directory"))
        .join("embedded_connectors.rs");
    fs::write(output, generated).expect("write embedded connector catalog");
}
