//! Starts or joins the local runtime and opens its embedded browser viewer.
//!
//! The runtime stays in this process when we start it. That is deliberate: a
//! browser refresh must reconnect to the same durable room service, and a
//! hidden detached daemon would be much harder to find and stop.

use std::{process::Stdio, thread};

use anyhow::Result;

use crate::{cli::commands::ServerOptions, runtime::attach_or_start};

/// Opens the browser-facing product surface.
///
/// Attaching to an existing runtime is a one-shot launcher. Starting a local
/// runtime keeps this process alive until Ctrl-C so browser tabs can reconnect
/// and the embedded API remains available.
pub async fn run(options: ServerOptions, express: bool, workspace: Option<String>) -> Result<()> {
    let (client, local) = attach_or_start(
        &options.server,
        &options.token,
        options.secret.clone(),
        express,
    )
    .await?;
    let url = viewer_url(client.base(), workspace.as_deref());

    if let Err(error) = open_browser(&url) {
        eprintln!("oryxa: could not open a browser: {error}");
        eprintln!("oryxa: open {url}");
    } else {
        eprintln!("oryxa: opened {url}");
    }

    if let Some(connectors) = local {
        eprintln!(
            "oryxa: local runtime is running (connectors: {})",
            connectors.display()
        );
        if express {
            eprintln!("oryxa: EXPRESS MODE — agent permission requests are granted automatically");
        }
        eprintln!("oryxa: press Ctrl-C to stop it; rooms are saved across restarts");
        tokio::signal::ctrl_c().await?;
    }

    Ok(())
}

fn open_browser(url: &str) -> std::io::Result<()> {
    let mut command = browser_command(url);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = command.spawn()?;

    // Reap the short-lived platform launcher without delaying startup. The
    // browser itself is a separate application and is not owned by this child.
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

fn viewer_url(base: &str, workspace: Option<&str>) -> String {
    let Some(workspace) = workspace.filter(|value| !value.trim().is_empty()) else {
        return base.to_owned();
    };
    let Ok(mut url) = url::Url::parse(base) else {
        return base.to_owned();
    };
    url.query_pairs_mut().append_pair("workspace", workspace);
    url.into()
}

#[cfg(target_os = "macos")]
fn browser_command(url: &str) -> std::process::Command {
    let mut command = std::process::Command::new("open");
    command.arg(url);
    command
}

#[cfg(target_os = "windows")]
fn browser_command(url: &str) -> std::process::Command {
    let mut command = std::process::Command::new("rundll32.exe");
    command.args(["url.dll,FileProtocolHandler", url]);
    command
}

#[cfg(all(unix, not(target_os = "macos")))]
fn browser_command(url: &str) -> std::process::Command {
    let mut command = std::process::Command::new("xdg-open");
    command.arg(url);
    command
}

#[cfg(not(any(unix, target_os = "windows")))]
fn browser_command(_url: &str) -> std::process::Command {
    std::process::Command::new("false")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_launcher_passes_the_url_as_an_argument() {
        let command = browser_command("http://127.0.0.1:8080/?x=a&y=b");
        let args = command
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect::<Vec<_>>();

        assert!(
            args.iter()
                .any(|arg| arg == "http://127.0.0.1:8080/?x=a&y=b")
        );
    }

    #[test]
    fn viewer_url_encodes_an_explicit_workspace() {
        assert_eq!(
            viewer_url("http://127.0.0.1:8080", Some("/tmp/a project")),
            "http://127.0.0.1:8080/?workspace=%2Ftmp%2Fa+project"
        );
        assert_eq!(
            viewer_url("http://127.0.0.1:8080", None),
            "http://127.0.0.1:8080"
        );
    }
}
