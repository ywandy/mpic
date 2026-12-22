use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const RELEASES: &str = "https://api.github.com/repos/ywandy/mpic/releases";

struct Package {
    update: Update,
    gh: Option<PathBuf>,
}

#[derive(Default)]
pub struct Pending(Mutex<Option<Package>>);

#[derive(Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub can_install: bool,
}

fn update_checks_disabled() -> bool {
    std::env::var_os("MPIC_DISABLE_UPDATE_CHECK").is_some()
}

fn can_install_update() -> bool {
    !cfg!(any(debug_assertions, feature = "smoke")) && !tauri::is_dev()
}

fn github_cli() -> Option<PathBuf> {
    #[cfg(windows)]
    let paths = [PathBuf::from(std::env::var_os("ProgramFiles")?).join("GitHub CLI/gh.exe")];
    #[cfg(not(windows))]
    let paths = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"].map(PathBuf::from);
    paths.into_iter().find(|path| path.is_file())
}

async fn release_asset(
    gh: &Path,
    tag: Option<String>,
    name: &'static str,
) -> Result<Vec<u8>, String> {
    let mut command = Command::new(gh);
    command
        .args([
            "release",
            "download",
            "--repo",
            "github.com/ywandy/mpic",
            "--pattern",
            name,
            "--output",
            "-",
        ])
        .args(tag)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let result = tauri::async_runtime::spawn_blocking(move || command.output())
        .await
        .map_err(|_| "无法启动下载任务")?
        .map_err(|_| "无法运行 GitHub CLI")?;
    if !result.status.success() {
        return Err("无法获取发布资源，请确认 gh 已登录且有权访问 ywandy/mpic。".into());
    }
    Ok(result.stdout)
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
    browser_download_url: Url,
}

impl Asset {
    fn endpoint(&self) -> Result<Url, url::ParseError> {
        Url::parse(&format!("{RELEASES}/assets/{}", self.id))
    }
}

async fn latest(
    app: &AppHandle,
) -> Result<Option<Package>, Box<dyn std::error::Error + Send + Sync>> {
    let timeout = Duration::from_secs(12);
    let builder = app.updater_builder().timeout(timeout);
    let Some(token) = std::env::var("MPIC_UPDATE_TOKEN")
        .ok()
        .filter(|value| !value.is_empty())
    else {
        let updater = builder.build()?;
        return match updater.check().await {
            Ok(update) => Ok(update.map(|update| Package { update, gh: None })),
            Err(tauri_plugin_updater::Error::ReleaseNotFound) => {
                let gh = github_cli().ok_or("需要 GitHub 访问权限")?;
                let data = release_asset(&gh, None, "latest.json").await?;
                let update = updater.restore_update(serde_json::from_slice(&data)?)?;
                Ok(update.map(|update| Package {
                    update,
                    gh: Some(gh),
                }))
            }
            Err(error) => Err(error.into()),
        };
    };
    let release = reqwest::Client::builder()
        .timeout(timeout)
        .user_agent("mpic")
        .build()?
        .get(format!("{RELEASES}/latest"))
        .bearer_auth(&token)
        .send()
        .await?
        .error_for_status()?
        .json::<Release>()
        .await?;
    let manifest = release
        .assets
        .iter()
        .find(|asset| asset.name == "latest.json")
        .ok_or("缺少更新清单")?;
    let mut update = builder
        .endpoints(vec![manifest.endpoint()?])?
        .header("Authorization", format!("Bearer {token}"))?
        .header("Accept", "application/octet-stream")?
        .build()?
        .check()
        .await?;
    if let Some(update) = &mut update {
        if release.tag_name != format!("v{}", update.version) {
            return Err("更新版本与发布标签不匹配".into());
        }
        let asset = release
            .assets
            .iter()
            .find(|asset| asset.browser_download_url == update.download_url)
            .ok_or("更新包不属于当前发布")?;
        update.download_url = asset.endpoint()?;
    }
    Ok(update.map(|update| Package { update, gh: None }))
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    pending: State<'_, Pending>,
) -> Result<Option<UpdateInfo>, String> {
    if update_checks_disabled() {
        return Err("更新检查已禁用。".into());
    }
    let update = latest(&app)
        .await
        .map_err(|_| "无法获取更新。请检查网络、仓库访问权限及是否已有正式发布。")?;
    let info = update.as_ref().map(|item| UpdateInfo {
        version: item.update.version.clone(),
        can_install: can_install_update(),
    });
    *pending.0.lock().unwrap() = update;
    Ok(info)
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, Pending>,
    version: String,
) -> Result<(), String> {
    if !can_install_update() {
        return Err("开发与测试版本不能安装更新。".into());
    }
    let Package { mut update, gh } = pending
        .0
        .lock()
        .unwrap()
        .take()
        .filter(|item| item.update.version == version)
        .ok_or("更新已失效，请重新检查。")?;
    let bytes = if let Some(gh) = gh {
        let name = if cfg!(windows) {
            "mpic-windows-x64-setup.exe"
        } else {
            "mpic.app.tar.gz"
        };
        release_asset(&gh, Some(format!("v{version}")), name).await?
    } else {
        update.timeout = Some(Duration::from_secs(300));
        update
            .download(|_, _| {}, || {})
            .await
            .map_err(|_| "更新包下载或签名验证失败。")?
    };
    update
        .install(bytes)
        .map_err(|_| "安装失败，请检查签名及应用目录的写入权限。")?;
    app.request_restart();
    Ok(())
}
