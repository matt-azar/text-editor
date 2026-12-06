//! Follow the Omarchy desktop theme.
//!
//! Omarchy keeps the current theme's palette in
//! `~/.local/state/omarchy/current/theme/colors.toml`. The frontend turns that
//! palette into CSS variables, so this module only has to read the file and say
//! when it changed. Everywhere else (Windows, Linux without Omarchy) there is no
//! palette and the editor keeps its own colors.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Event the frontend listens for; carries `Option<Palette>`.
pub const EVENT: &str = "omarchy-theme";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Palette {
    /// Light themes say `mode = "light"`; older ones only have a light background.
    pub light: bool,
    /// Every `key = "#rrggbb"` in the file, keys lowercased.
    pub colors: BTreeMap<String, String>,
}

pub fn colors_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(Path::new(&home).join(".local/state/omarchy/current/theme/colors.toml"))
}

pub fn read_palette() -> Option<Palette> {
    let text = std::fs::read_to_string(colors_path()?).ok()?;
    parse_palette(&text)
}

/// Parses the flat `key = value` lines Omarchy themes use. Values may be quoted,
/// bare, or followed by a `#` comment. Only hex colors are kept: they go straight
/// into CSS, so nothing else is let through.
pub fn parse_palette(text: &str) -> Option<Palette> {
    let mut colors = BTreeMap::new();
    let mut mode = None;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('[') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else { continue };
        let key = key.trim().trim_matches('"').to_ascii_lowercase();
        let value = clean_value(value);
        if key == "mode" {
            mode = Some(value.to_ascii_lowercase());
        } else if let Some(color) = hex_color(&value) {
            colors.insert(key, color);
        }
    }
    let background = colors.get("background")?;
    colors.get("foreground")?;
    let light = match mode.as_deref() {
        Some("light") => true,
        Some("dark") => false,
        _ => is_light(background),
    };
    Some(Palette { light, colors })
}

fn clean_value(raw: &str) -> String {
    let raw = raw.trim();
    if let Some(rest) = raw.strip_prefix('"') {
        return rest.split('"').next().unwrap_or("").to_string();
    }
    if let Some(rest) = raw.strip_prefix('\'') {
        return rest.split('\'').next().unwrap_or("").to_string();
    }
    // A bare value: `#` starts a color, so a comment needs whitespace before it.
    let end = raw.find(" #").or_else(|| raw.find("\t#")).unwrap_or(raw.len());
    raw[..end].trim().to_string()
}

fn hex_color(value: &str) -> Option<String> {
    let digits = value.strip_prefix('#').or_else(|| value.strip_prefix("0x")).unwrap_or(value);
    let ok = matches!(digits.len(), 3 | 6 | 8) && digits.chars().all(|c| c.is_ascii_hexdigit());
    ok.then(|| format!("#{}", digits.to_ascii_lowercase()))
}

fn is_light(color: &str) -> bool {
    let hex = &color[1..];
    let channel = |i: usize| {
        if hex.len() == 3 {
            u8::from_str_radix(&hex[i..i + 1].repeat(2), 16).unwrap_or(0)
        } else {
            u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap_or(0)
        }
    };
    let (r, g, b) = (channel(0) as f32, channel(1) as f32, channel(2) as f32);
    (0.299 * r + 0.587 * g + 0.114 * b) / 255.0 > 0.5
}

/// Watches for theme switches and emits [`EVENT`] whenever the palette changes.
///
/// A switch replaces files and symlinks rather than editing them, so the watch
/// is re-armed after every event. It watches the theme folder and the folder
/// above it (where `theme.generation` changes on every switch), or the nearest
/// folder that exists, so installing Omarchy later still gets noticed.
#[cfg(target_os = "linux")]
pub fn watch(app: tauri::AppHandle) {
    use notify::{RecursiveMode, Watcher};
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::Emitter;

    let Some(colors) = colors_path() else { return };
    std::thread::spawn(move || {
        let (tx, rx) = mpsc::channel();
        let Ok(mut watcher) = notify::recommended_watcher(tx) else { return };
        let mut watched: Vec<PathBuf> = Vec::new();
        let mut last = read_palette();
        loop {
            for path in watched.drain(..) {
                let _ = watcher.unwatch(&path);
            }
            for path in watch_targets(&colors) {
                if watcher.watch(&path, RecursiveMode::NonRecursive).is_ok() {
                    watched.push(path);
                }
            }
            // The palette may have changed between the last read and re-arming.
            let now = read_palette();
            if now != last {
                let _ = app.emit(EVENT, &now);
                last = now;
            }
            // Block for the next change, then let the burst a switch makes settle.
            if rx.recv().is_err() {
                return;
            }
            while rx.recv_timeout(Duration::from_millis(120)).is_ok() {}
        }
    });
}

#[cfg(not(target_os = "linux"))]
pub fn watch(_app: tauri::AppHandle) {}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn watch_targets(colors: &Path) -> Vec<PathBuf> {
    let theme = colors.parent().map(Path::to_path_buf);
    let current = theme.as_deref().and_then(Path::parent).map(Path::to_path_buf);
    let targets: Vec<PathBuf> = [theme, current].into_iter().flatten().filter(|p| p.is_dir()).collect();
    if !targets.is_empty() {
        return targets;
    }
    colors.ancestors().skip(1).find(|p| p.is_dir()).map(|p| vec![p.to_path_buf()]).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_quoted_bare_and_commented_values() {
        let palette = parse_palette(
            "# Everforest\nmode = \"dark\"\naccent = \"#7FBBB3\"\nbackground = #2d353b # base\nforeground=d3c6aa\nred = '#e67e80'\n",
        )
        .unwrap();
        assert!(!palette.light);
        assert_eq!(palette.colors["accent"], "#7fbbb3");
        assert_eq!(palette.colors["background"], "#2d353b");
        assert_eq!(palette.colors["foreground"], "#d3c6aa");
        assert_eq!(palette.colors["red"], "#e67e80");
    }

    #[test]
    fn light_mode_from_mode_or_background() {
        let by_mode = parse_palette("mode = \"light\"\nbackground = \"#000000\"\nforeground = \"#ffffff\"").unwrap();
        assert!(by_mode.light);
        let by_bg = parse_palette("background = \"#eff1f5\"\nforeground = \"#4c4f69\"").unwrap();
        assert!(by_bg.light);
        let dark = parse_palette("background = \"#1e1e2e\"\nforeground = \"#cdd6f4\"").unwrap();
        assert!(!dark.light);
    }

    #[test]
    fn rejects_non_colors_and_incomplete_palettes() {
        let palette =
            parse_palette("background = \"#111\"\nforeground = \"#eee\"\naccent = \"red; x: url(y)\"").unwrap();
        assert!(!palette.colors.contains_key("accent"));
        assert!(parse_palette("accent = \"#ffffff\"").is_none());
        assert!(parse_palette("").is_none());
    }
}
