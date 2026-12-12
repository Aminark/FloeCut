use std::fs;
use std::path::{Path, PathBuf};
use tauri::webview::DownloadEvent;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

fn is_internal_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "asset" | "blob" | "data" | "about" => true,
        "http" | "https" => matches!(
            url.host_str(),
            Some("tauri.localhost" | "localhost" | "127.0.0.1")
        ),
        _ => false,
    }
}

fn resolve_download_path(destination: &Path, download_dir: Option<&Path>) -> PathBuf {
    if destination.is_relative()
        || destination
            .parent()
            .map(|parent| parent.as_os_str().is_empty())
            .unwrap_or(true)
    {
        // Never carry relative directory components into the user's Downloads folder.
        if let (Some(dir), Some(name)) = (download_dir, destination.file_name()) {
            return dir.join(name);
        }
    }
    destination.to_path_buf()
}

fn dedupe_path(path: &Path) -> PathBuf {
    let mut candidate = path.to_path_buf();
    let Some(stem) = path.file_stem() else {
        return candidate;
    };

    let mut index = 1_u64;
    while candidate.exists() {
        let mut name = stem.to_os_string();
        name.push(format!(" ({index})"));
        if let Some(extension) = path.extension() {
            name.push(".");
            name.push(extension);
        }
        candidate.set_file_name(name);
        index += 1;
    }
    candidate
}

fn prepare_download_path(
    destination: &Path,
    download_dir: Option<&Path>,
) -> std::io::Result<PathBuf> {
    let mut path = resolve_download_path(destination, download_dir);
    if path.is_relative() {
        // Tauri needs an absolute path even when keeping the original fallback location.
        path = std::env::current_dir()?.join(path);
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    Ok(dedupe_path(&path))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let nav_handle = app.handle().clone();
            tauri::webview::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("浮剪 FloeCut")
            .inner_size(1440.0, 900.0)
            .min_inner_size(1024.0, 680.0)
            .center()
            .resizable(true)
            // Let the editor's HTML5 drop targets receive files and timeline assets.
            .disable_drag_drop_handler()
            .on_navigation(move |url| {
                if is_internal_url(url) {
                    return true;
                }
                if matches!(url.scheme(), "http" | "https") {
                    let _ = nav_handle.opener().open_url(url.as_str(), None::<&str>);
                }
                false
            })
            .on_download(|webview, event| {
                match event {
                    DownloadEvent::Requested { destination, .. } => {
                        let downloads = webview.app_handle().path().download_dir().ok();
                        match prepare_download_path(destination, downloads.as_deref()) {
                            Ok(resolved) => *destination = resolved,
                            Err(error) => eprintln!("Failed to prepare download: {error}"),
                        }
                    }
                    DownloadEvent::Finished { .. } => {}
                    _ => {}
                }
                true
            })
            .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Failed to run FloeCut");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn allows_app_pages_local_servers_and_embedded_content() {
        for url in [
            "tauri://localhost/index.html",
            "asset://localhost/clip.mp4",
            "http://tauri.localhost/guide.html",
            "https://tauri.localhost/",
            "http://localhost:5173/",
            "http://127.0.0.1:5173/",
            "blob:http://tauri.localhost/1234",
            "data:text/plain,floecut",
            "about:blank",
        ] {
            assert!(is_internal_url(&tauri::Url::parse(url).unwrap()), "{url}");
        }
    }

    #[test]
    fn rejects_external_hosts_and_unknown_schemes() {
        for url in [
            "https://github.com/example/floecut",
            "http://tauri.localhost.example.org/",
            "https://localhost@example.org/",
            "javascript:alert(1)",
            "file:///C:/video.mp4",
        ] {
            assert!(!is_internal_url(&tauri::Url::parse(url).unwrap()), "{url}");
        }
    }

    #[test]
    fn resolves_only_relative_filenames_and_preserves_the_fallback() {
        let downloads = std::env::current_dir().unwrap().join("Downloads");
        for path in ["movie.mp4", "../clips/movie.mp4"] {
            let path = Path::new(path);
            assert_eq!(
                resolve_download_path(path, Some(&downloads)),
                downloads.join("movie.mp4")
            );
            assert_eq!(resolve_download_path(path, None), path);
        }
        let absolute = downloads.join("clips").join("movie.mp4");
        assert_eq!(resolve_download_path(&absolute, Some(&downloads)), absolute);
    }

    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn numbers_colliding_exports_with_and_without_extensions() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("floecut-{}-{nonce}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let dir = TempDir(path);

        let downloads = dir.0.join("Downloads");
        assert_eq!(
            prepare_download_path(Path::new("../clips/movie.mp4"), Some(&downloads)).unwrap(),
            downloads.join("movie.mp4")
        );
        assert!(downloads.is_dir());

        let movie = dir.0.join("movie.mp4");
        assert_eq!(dedupe_path(&movie), movie);
        fs::write(&movie, b"original").unwrap();
        let first = dir.0.join("movie (1).mp4");
        assert_eq!(dedupe_path(&movie), first);
        fs::write(&first, b"first copy").unwrap();
        assert_eq!(dedupe_path(&movie), dir.0.join("movie (2).mp4"));

        let bare = dir.0.join("export");
        fs::write(&bare, b"export").unwrap();
        assert_eq!(dedupe_path(&bare), dir.0.join("export (1)"));
    }
}
