use crate::{access::Access, media, thumbnail_cache::ThumbnailCache};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use tauri::http::{Request, Response};

const CHUNK: u64 = 4 * 1024 * 1024;

fn range(header: &str, length: u64) -> Option<(u64, u64)> {
    if length == 0 {
        return None;
    }
    let (start, end) = header.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let tail: u64 = end.parse().ok()?;
        return (tail > 0).then_some((length.saturating_sub(tail.min(CHUNK)), length - 1));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        length - 1
    } else {
        end.parse::<u64>().ok()?.min(length - 1)
    };
    (start <= end).then_some((start, end.min(start.saturating_add(CHUNK - 1))))
}

pub fn respond(
    scope: &Access,
    request: Request<Vec<u8>>,
    cache_root: Option<&Path>,
) -> Result<Response<Vec<u8>>, String> {
    let decoded =
        percent_encoding::percent_decode_str(request.uri().path().trim_start_matches('/'))
            .decode_utf8()
            .map_err(|error| error.to_string())?;
    let mut fields = decoded.splitn(3, ':');
    let limit = fields
        .next()
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or("预览尺寸无效")?;
    if !matches!(limit, 0 | 420 | 2048 | 4096) {
        return Err("预览尺寸无效".into());
    }
    let version = fields.next().ok_or("文件版本无效")?;
    let path = fields.next().ok_or("文件路径无效")?;
    let file = scope.file(path, version)?;
    let path = Path::new(path);
    let cache = cache_root.map(|root| ThumbnailCache::new(root.to_owned()));
    let cache_enabled = cache.is_some() && limit == 420;
    let mut response = Response::builder()
        .header("Access-Control-Allow-Origin", "*")
        .header("X-Content-Type-Options", "nosniff");
    let data = if file.kind == "video" && limit == 0 {
        let mime = if matches!(
            path.extension()
                .and_then(|ext| ext.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str(),
            "mov" | "qt"
        ) {
            "video/quicktime"
        } else {
            "video/mp4"
        };
        response = response
            .header("Content-Type", mime)
            .header("Accept-Ranges", "bytes");
        if request.method() == "HEAD" {
            return Ok(response
                .header("Content-Length", file.bytes)
                .body(Vec::new())
                .unwrap());
        }
        let spec = request
            .headers()
            .get("range")
            .and_then(|header| header.to_str().ok());
        let Some((start, end)) = range(spec.unwrap_or("bytes=0-"), file.bytes) else {
            return Ok(response
                .status(416)
                .header("Content-Range", format!("bytes */{}", file.bytes))
                .body(Vec::new())
                .unwrap());
        };
        if spec.is_some() || end + 1 < file.bytes {
            response = response.status(206).header(
                "Content-Range",
                format!("bytes {start}-{end}/{}", file.bytes),
            );
        }
        let mut input = File::open(path).map_err(|err| err.to_string())?;
        input
            .seek(SeekFrom::Start(start))
            .map_err(|err| err.to_string())?;
        let mut bytes = vec![0; (end - start + 1) as usize];
        input
            .read_exact(&mut bytes)
            .map_err(|err| err.to_string())?;
        bytes
    } else {
        let (bytes, mime) =
            if let Some(cached) = cache.as_ref().and_then(|cache| cache.load(&file, limit)) {
                cached
            } else if limit == 0
                && file.bytes <= 96 * 1024 * 1024
                && matches!(
                    path.extension()
                        .and_then(|ext| ext.to_str())
                        .unwrap_or_default()
                        .to_ascii_lowercase()
                        .as_str(),
                    "jpg" | "jpeg" | "jpe" | "png" | "webp"
                )
            {
                let info = media::info(path)?;
                let pixels = info["width"]
                    .as_u64()
                    .unwrap_or(0)
                    .saturating_mul(info["height"].as_u64().unwrap_or(0));
                if pixels == 0 || pixels > 320 * 1024 * 1024 / 8 {
                    return Err("原图超过内存预算".into());
                }
                let bytes = std::fs::read(path).map_err(|error| error.to_string())?;
                let mime = match image::guess_format(&bytes) {
                    Ok(image::ImageFormat::Jpeg) => "image/jpeg",
                    Ok(image::ImageFormat::Png) => "image/png",
                    Ok(image::ImageFormat::WebP) => "image/webp",
                    _ => return Err("文件格式不匹配".into()),
                };
                (bytes, mime.to_owned())
            } else {
                let rendered = media::render(path, limit)?;
                if let Some(cache) = cache.as_ref() {
                    cache.store(&file, limit, &rendered.0);
                }
                rendered
            };
        response = response.header("Content-Type", mime).header(
            "Cache-Control",
            if cache_enabled {
                "private, max-age=31536000, immutable"
            } else {
                "private, max-age=3600"
            },
        );
        bytes
    };
    response
        .header("Content-Length", data.len())
        .body(data)
        .map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn movie_range_handles_seek_suffix_and_limits() {
        assert_eq!(range("bytes=0-1", 100), Some((0, 1)));
        assert_eq!(range("bytes=-4", 100), Some((96, 99)));
        assert_eq!(range("bytes=7-", CHUNK * 2), Some((7, CHUNK + 6)));
        assert_eq!(range("bytes=5-4", 100), None);
        assert_eq!(range("bytes=0-0", 0), None);
    }
    #[test]
    fn only_registered_version_can_be_streamed() {
        let scope = Access::default();
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("test #1.mp4");
        std::fs::write(&path, b"hello").unwrap();
        let item = crate::catalog::entry(&path).unwrap();
        let encoded =
            percent_encoding::utf8_percent_encode(&item.path, percent_encoding::NON_ALPHANUMERIC);
        let request = || {
            Request::get(format!("media://localhost/0:{}:{encoded}", item.version))
                .header("range", "bytes=1-3")
                .body(Vec::new())
                .unwrap()
        };
        assert!(respond(&scope, request(), None).is_err());
        scope.allow_files(std::slice::from_ref(&item));
        let response = respond(&scope, request(), None).unwrap();
        assert_eq!(response.status(), 206);
        assert_eq!(response.body(), b"ell");
        std::fs::write(path, b"changed").unwrap();
        assert!(respond(&scope, request(), None).is_err());
    }

    #[test]
    fn thumbnail_request_populates_and_reuses_cache() {
        let scope = Access::default();
        let source = tempfile::tempdir().unwrap();
        let path = source.path().join("preview.jpg");
        std::fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../Tests/fixtures/exposure.jpg"),
            &path,
        )
        .unwrap();
        let item = crate::catalog::entry(&path).unwrap();
        let encoded =
            percent_encoding::utf8_percent_encode(&item.path, percent_encoding::NON_ALPHANUMERIC);
        let request = || {
            Request::get(format!("media://localhost/420:{}:{encoded}", item.version))
                .body(Vec::new())
                .unwrap()
        };
        scope.allow_files(std::slice::from_ref(&item));
        let cache = tempfile::tempdir().unwrap();
        let first = respond(&scope, request(), Some(cache.path())).unwrap();
        assert!(first.body().starts_with(b"\xff\xd8") || first.body().starts_with(b"\x89PNG"));
        let cached = walkdir::WalkDir::new(cache.path())
            .into_iter()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_file())
            .count();
        assert_eq!(cached, 1);
        let second = respond(&scope, request(), Some(cache.path())).unwrap();
        assert_eq!(second.body(), first.body());
    }
}
