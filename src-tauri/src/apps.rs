// Installed apps: listing them, and opening one by id or by name.
// Typed text never becomes part of a shell command here.
use crate::{hidden, State};
use serde::Serialize;
use std::{path::PathBuf, process::Command};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct InstalledApp {
    pub name: String,
    pub id: String,
}

fn tidy(mut apps: Vec<InstalledApp>) -> Vec<InstalledApp> {
    apps.retain(|a| {
        let name = a.name.to_lowercase();
        !name.is_empty() && !a.id.is_empty() && !name.contains("uninstall") && !name.contains("kaldır")
    });
    apps.sort_by_key(|a| a.name.to_lowercase());
    apps.dedup_by(|a, b| a.name == b.name);
    apps
}

// ----------------------------------------------------------------- Windows

/// Lines of "id<TAB>name".
#[cfg(any(windows, test))]
fn parse_start_apps(text: &str) -> Vec<InstalledApp> {
    text.lines()
        .filter_map(|line| line.trim_end().split_once('\t'))
        .map(|(id, name)| InstalledApp { name: name.trim().into(), id: id.trim().into() })
        .collect()
}

#[cfg(windows)]
fn installed() -> Vec<InstalledApp> {
    let script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | ForEach-Object { $_.AppID + \"`t\" + $_.Name }";
    let out = hidden(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", script])).output();
    out.map(|o| parse_start_apps(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default()
}

#[cfg(windows)]
fn start(id: &str) -> bool {
    Command::new("explorer.exe").arg(format!("shell:AppsFolder\\{id}")).spawn().is_ok()
}

/// Programs that aren't in the Start menu, such as "regedit". The name travels
/// in an environment variable, so PowerShell never reads it as code.
#[cfg(windows)]
fn start_by_name(name: &str) -> bool {
    hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Start-Process -FilePath $env:SPARK_TARGET -ErrorAction Stop",
    ]))
    .env("SPARK_TARGET", name)
    .status()
    .is_ok_and(|s| s.success())
}

// ----------------------------------------------------------------- macOS

#[cfg(target_os = "macos")]
fn installed() -> Vec<InstalledApp> {
    let home = std::env::var("HOME").unwrap_or_default();
    ["/Applications", "/System/Applications", "/System/Applications/Utilities", &format!("{home}/Applications")]
        .iter()
        .filter_map(|dir| std::fs::read_dir(dir).ok())
        .flat_map(|entries| entries.filter_map(|e| e.ok()).map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "app"))
        .filter_map(|p| Some(InstalledApp { name: p.file_stem()?.to_string_lossy().into(), id: p.to_string_lossy().into() }))
        .collect()
}

#[cfg(target_os = "macos")]
fn start(id: &str) -> bool {
    Command::new("open").arg(id).spawn().is_ok()
}

#[cfg(target_os = "macos")]
fn start_by_name(name: &str) -> bool {
    Command::new("open").args(["-a", name]).status().is_ok_and(|s| s.success())
}

// ----------------------------------------------------------------- Linux

/// The visible name from a .desktop file, or None if it isn't meant for menus.
#[cfg(any(all(unix, not(target_os = "macos")), test))]
fn desktop_name(text: &str) -> Option<String> {
    let entry = text.split("\n[").find(|s| s.trim_start_matches('[').starts_with("Desktop Entry]"))?;
    let value = |key: &str| entry.lines().find_map(|l| l.strip_prefix(key)?.trim_start().strip_prefix('=')).map(str::trim);
    if value("NoDisplay") == Some("true") || value("Hidden") == Some("true") || value("Type") != Some("Application") {
        return None;
    }
    value("Name").map(String::from)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn installed() -> Vec<InstalledApp> {
    let home = std::env::var("HOME").unwrap_or_default();
    [
        format!("{home}/.local/share/applications"),
        "/usr/local/share/applications".into(),
        "/usr/share/applications".into(),
        "/var/lib/flatpak/exports/share/applications".into(),
        "/var/lib/snapd/desktop/applications".into(),
    ]
    .iter()
    .filter_map(|dir| std::fs::read_dir(dir).ok())
    .flat_map(|entries| entries.filter_map(|e| e.ok()).map(|e| e.path()))
    .filter(|p| p.extension().is_some_and(|e| e == "desktop"))
    .filter_map(|p| {
        let name = desktop_name(&std::fs::read_to_string(&p).ok()?)?;
        Some(InstalledApp { name, id: p.file_stem()?.to_string_lossy().into() })
    })
    .collect()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn start(id: &str) -> bool {
    Command::new("gtk-launch").arg(id).spawn().is_ok()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn start_by_name(name: &str) -> bool {
    // One word only: "rm old" typed by mistake must not run as a command.
    !name.contains(char::is_whitespace) && Command::new(name).spawn().is_ok()
}

// ----------------------------------------------------------------- called from JS

#[tauri::command]
pub async fn installed_apps(app: AppHandle) -> Vec<InstalledApp> {
    let apps = tauri::async_runtime::spawn_blocking(|| tidy(installed())).await.unwrap_or_default();
    *app.state::<State>().apps.lock().unwrap() = apps.clone();
    apps
}

/// Only ids from the last listing can be launched.
#[tauri::command]
pub fn launch_app(app: AppHandle, id: String) -> bool {
    let known = app.state::<State>().apps.lock().unwrap().iter().any(|a| a.id == id);
    if !known {
        return false;
    }
    if id.contains("://") {
        return app.opener().open_url(id, None::<&str>).is_ok(); // Steam games and web shortcuts
    }
    start(&id)
}

fn expand_home(target: &str) -> PathBuf {
    match target.strip_prefix('~') {
        Some(rest) => {
            let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
            PathBuf::from(format!("{home}{rest}"))
        }
        None => PathBuf::from(target),
    }
}

/// A file or folder if it exists, otherwise a program by name.
#[tauri::command]
pub async fn open_target(app: AppHandle, target: String) -> bool {
    let path = expand_home(target.trim());
    if path.exists() {
        return app.opener().open_path(path.to_string_lossy(), None::<&str>).is_ok();
    }
    tauri::async_runtime::spawn_blocking(move || start_by_name(target.trim())).await.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, id: &str) -> InstalledApp {
        InstalledApp { name: name.into(), id: id.into() }
    }

    #[test]
    fn reads_the_start_menu_list() {
        let list = parse_start_apps("chrome.id\tGoogle Chrome\r\nsteam://rungameid/1\tOyun Adı\r\nbroken line\r\n");
        assert_eq!(list, vec![app("Google Chrome", "chrome.id"), app("Oyun Adı", "steam://rungameid/1")]);
    }

    #[test]
    fn hides_uninstallers_and_duplicates() {
        let list = tidy(vec![app("Zed", "z"), app("Uninstall Zed", "u"), app("Aimp", "a"), app("Zed", "z2"), app("", "x")]);
        assert_eq!(list.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["Aimp", "Zed"]);
    }

    #[test]
    fn reads_desktop_files() {
        let file = "[Desktop Entry]\nType=Application\nName=Files\nName[tr]=Dosyalar\n\n[Desktop Action new]\nName=New Window\n";
        assert_eq!(desktop_name(file).as_deref(), Some("Files"));
        assert_eq!(desktop_name(&file.replace("Type", "NoDisplay=true\nType")), None);
    }

    #[cfg(windows)]
    #[test]
    fn typed_text_is_never_run_as_powershell() {
        let marker = std::env::temp_dir().join(format!("spark-injected-{}", std::process::id()));
        let line = format!("no-such-app; New-Item '{}'", marker.display());
        assert!(!start_by_name(&line));
        assert!(!marker.exists());
    }
}
