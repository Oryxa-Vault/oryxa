//! Trusted connector definitions compiled into the release binary.
//!
//! The build script embeds top-level connector files without naming any agent
//! here. At runtime only local ACP connectors whose executable is available are
//! discovered. HTTP examples remain examples, and API registrations still
//! cannot name a process.

use std::{
    env,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
};

use super::{Origin, Registry, Spec, SpecError};

include!(concat!(env!("OUT_DIR"), "/embedded_connectors.rs"));

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DiscoveryStatus {
    pub name: String,
    pub command: String,
    pub available: bool,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct DiscoveryReport {
    pub agents: Vec<DiscoveryStatus>,
}

impl DiscoveryReport {
    pub fn get(&self, name: &str) -> Option<&DiscoveryStatus> {
        self.agents.iter().find(|status| status.name == name)
    }

    pub fn discovered(&self) -> usize {
        self.agents.iter().filter(|status| status.available).count()
    }
}

impl Registry {
    /// Load trusted, compiled-in ACP connectors whose launch command exists.
    ///
    /// This is intentionally explicit rather than part of `Registry::new`, so
    /// tests and embedders can still construct an empty registry. Connector
    /// files should be loaded after this call: their names then override these
    /// defaults without editing anything owned by the binary.
    pub fn discover_builtins(&self) -> Result<DiscoveryReport, SpecError> {
        self.discover_builtins_with(command_available)
    }

    fn discover_builtins_with(
        &self,
        available: impl Fn(&str) -> bool,
    ) -> Result<DiscoveryReport, SpecError> {
        let mut report = DiscoveryReport::default();
        for (filename, contents) in EMBEDDED_CONNECTORS {
            let extension = Path::new(filename)
                .extension()
                .and_then(|part| part.to_str())
                .unwrap_or_default();
            let mut spec = if extension.eq_ignore_ascii_case("json") {
                Spec::from_json(contents.as_bytes())
            } else {
                Spec::from_yaml(contents.as_bytes())
            }
            .map_err(|source| SpecError::File {
                path: PathBuf::from(format!("<built-in>/{filename}")),
                source: Box::new(source),
            })?;
            let Some(acp) = &spec.acp else {
                continue;
            };
            let command = acp.command.trim().to_string();
            let is_available = available(&command);
            report.agents.push(DiscoveryStatus {
                name: spec.name.clone(),
                command,
                available: is_available,
            });
            if is_available {
                spec.origin = Origin::Builtin;
                self.put(spec)?;
            }
        }
        Ok(report)
    }
}

fn command_available(command: &str) -> bool {
    command_available_in(command, env::var_os("PATH").as_deref())
}

fn command_available_in(command: &str, path: Option<&OsStr>) -> bool {
    let command = Path::new(command);
    if command.components().count() > 1 {
        return is_executable(command);
    }
    let Some(path) = path else {
        return false;
    };
    env::split_paths(path).any(|directory| {
        executable_names(command.as_os_str())
            .into_iter()
            .any(|name| is_executable(&directory.join(name)))
    })
}

fn executable_names(command: &OsStr) -> Vec<OsString> {
    #[cfg(windows)]
    {
        let path = Path::new(command);
        if path.extension().is_some() {
            return vec![command.to_os_string()];
        }
        let extensions =
            env::var_os("PATHEXT").unwrap_or_else(|| OsString::from(".COM;.EXE;.BAT;.CMD"));
        return extensions
            .to_string_lossy()
            .split(';')
            .filter(|extension| !extension.is_empty())
            .map(|extension| {
                let mut name = command.to_os_string();
                name.push(extension);
                name
            })
            .collect();
    }
    #[cfg(not(windows))]
    {
        vec![command.to_os_string()]
    }
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;

    #[test]
    fn embedded_catalog_contains_only_parseable_connector_specs() {
        assert!(!EMBEDDED_CONNECTORS.is_empty());
        for (filename, contents) in EMBEDDED_CONNECTORS {
            let result = if filename.ends_with(".json") {
                Spec::from_json(contents.as_bytes())
            } else {
                Spec::from_yaml(contents.as_bytes())
            };
            assert!(result.is_ok(), "{filename}: {result:?}");
        }
    }

    #[test]
    fn discovery_loads_available_acp_specs_and_reports_the_rest() {
        let registry = Registry::new();
        let report = registry
            .discover_builtins_with(|command| command == "opencode")
            .unwrap();
        assert!(report.agents.iter().all(|status| !status.name.is_empty()));
        assert_eq!(
            registry
                .list()
                .iter()
                .map(|spec| spec.name.as_str())
                .collect::<Vec<_>>(),
            report
                .agents
                .iter()
                .filter(|status| status.command == "opencode")
                .map(|status| status.name.as_str())
                .collect::<Vec<_>>()
        );
        assert!(
            registry
                .list()
                .iter()
                .all(|spec| spec.origin == Origin::Builtin)
        );
    }

    #[test]
    fn connector_files_override_a_discovered_default() {
        let registry = Registry::new();
        let report = registry.discover_builtins_with(|_| true).unwrap();
        let name = &report
            .agents
            .first()
            .expect("a built-in ACP connector")
            .name;
        let directory = tempdir().unwrap();
        fs::write(
            directory.path().join("override.yaml"),
            format!("name: {name}\nbase: http://localhost:9999\nturn:\n  path: /turn\n"),
        )
        .unwrap();
        registry.load_dir(directory.path()).unwrap();

        let spec = registry.get(name).unwrap();
        assert_eq!(spec.origin, Origin::File);
        assert_eq!(spec.base, "http://localhost:9999");
        assert!(!spec.is_acp());
    }

    #[test]
    fn executable_probe_uses_path_without_running_the_program() {
        let directory = tempdir().unwrap();
        let executable = directory.path().join("test-agent");
        fs::write(&executable, "this is never executed").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = env::join_paths([directory.path()]).unwrap();
        assert!(command_available_in("test-agent", Some(&path)));
        assert!(!command_available_in("missing-agent", Some(&path)));
    }
}
