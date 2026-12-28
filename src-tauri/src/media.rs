use serde_json::Value;
use std::path::Path;

const MEMORY_LIMIT: u64 = 320 * 1024 * 1024;
const MAX_PIXELS: u64 = MEMORY_LIMIT / 8;
const TOO_LARGE: &str = "图片超过安全解码上限，请使用较小的预览";
const UNREADABLE: &str = "无法读取媒体，文件可能已损坏或格式不受支持";

pub fn render(path: &Path, limit: u32) -> Result<(Vec<u8>, String), String> {
    let bytes = platform::render(path, limit)?;
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(b"\xff\xd8") {
        "image/jpeg"
    } else {
        return Err(UNREADABLE.into());
    };
    Ok((bytes, mime.into()))
}

pub fn info(path: &Path) -> Result<Value, String> {
    let mut fields = platform::info(path)?;
    for key in ["camera", "lens", "taken"] {
        let text = fields[key].as_str().unwrap_or_default().trim();
        fields[key] = if text.is_empty() {
            Value::Null
        } else if key == "taken" {
            exif::DateTime::from_ascii(text.as_bytes())
                .ok()
                .filter(|date| {
                    date.year > 0
                        && (1..=12).contains(&date.month)
                        && (1..=31).contains(&date.day)
                        && date.hour < 24
                        && date.minute < 60
                        && date.second <= 60
                })
                .map(|date| date.to_string())
                .into()
        } else {
            text.into()
        };
    }
    for key in ["iso", "shutter", "aperture", "focalLength"] {
        let number = fields[key].as_f64().filter(|value| *value > 0.0);
        fields[key] = number
            .map(|value| match key {
                "shutter" if value <= 0.5 => format!("1/{:.0} s", 1.0 / value),
                "shutter" => format!("{value} s"),
                "aperture" => format!("ƒ/{value}"),
                "focalLength" => format!("{value} mm"),
                _ => value.to_string(),
            })
            .into();
    }
    Ok(fields)
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::ffi::{c_char, c_void, CString};
    use std::os::unix::ffi::OsStrExt;

    unsafe extern "C" {
        fn mpic_media(
            path: *const c_char,
            info_only: bool,
            limit: u32,
            max_pixels: u64,
            context: *mut c_void,
            receive: unsafe extern "C" fn(*mut c_void, *const u8, usize),
        ) -> i32;
    }

    unsafe extern "C" fn receive(context: *mut c_void, bytes: *const u8, length: usize) {
        let output = unsafe { &mut *context.cast::<Vec<u8>>() };
        if length <= MEMORY_LIMIT as usize && output.try_reserve_exact(length).is_ok() {
            output.extend_from_slice(unsafe { std::slice::from_raw_parts(bytes, length) });
        }
    }

    fn read(path: &Path, limit: Option<u32>) -> Result<Vec<u8>, String> {
        if !path.is_file() {
            return Err(UNREADABLE.into());
        }
        let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| "文件路径无效")?;
        let mut bytes = Vec::new();
        let status = unsafe {
            mpic_media(
                path.as_ptr(),
                limit.is_none(),
                limit.unwrap_or_default(),
                MAX_PIXELS,
                std::ptr::from_mut(&mut bytes).cast(),
                receive,
            )
        };
        match status {
            0 if !bytes.is_empty() => Ok(bytes),
            0 | 2 => Err(TOO_LARGE.into()),
            _ => Err(UNREADABLE.into()),
        }
    }

    pub(super) fn render(path: &Path, limit: u32) -> Result<Vec<u8>, String> {
        read(path, Some(limit))
    }

    pub(super) fn info(path: &Path) -> Result<Value, String> {
        serde_json::from_slice(&read(path, None)?).map_err(|_| UNREADABLE.into())
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) mod platform {
    use super::*;
    use exif::{In, Tag};
    use image::codecs::jpeg::JpegEncoder;
    use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
    use std::io::{Cursor, Read};

    pub(crate) fn decoder(path: &Path) -> Result<(impl ImageDecoder, bool), String> {
        let metadata = path.metadata().map_err(|_| UNREADABLE)?;
        if !metadata.is_file() || metadata.len() == 0 {
            return Err(UNREADABLE.into());
        }
        if metadata.len() > MEMORY_LIMIT {
            return Err(TOO_LARGE.into());
        }
        let mut reader = ImageReader::open(path)
            .and_then(|reader| reader.with_guessed_format())
            .map_err(|_| UNREADABLE)?;
        let tiff = reader.format() == Some(ImageFormat::Tiff);
        let mut limits = Limits::default();
        limits.max_alloc = Some(MEMORY_LIMIT);
        limits.max_image_width = Some(131072);
        limits.max_image_height = Some(131072);
        reader.limits(limits);
        let decoder = reader.into_decoder().map_err(|_| UNREADABLE)?;
        Ok((decoder, tiff))
    }

    pub(super) fn render(path: &Path, limit: u32) -> Result<Vec<u8>, String> {
        let (mut decoder, _) = decoder(path)?;
        let (width, height) = decoder.dimensions();
        let pixels = u64::from(width) * u64::from(height);
        let resize = limit > 0 && width.max(height) > limit;
        let output_pixels = if resize {
            pixels.min(u64::from(limit).pow(2))
        } else {
            pixels
        };
        let pixel_bytes = u64::from(decoder.color_type().bytes_per_pixel());
        if output_pixels > MAX_PIXELS || (pixels + output_pixels) * pixel_bytes > MEMORY_LIMIT {
            return Err(TOO_LARGE.into());
        }
        let orientation = decoder.orientation().map_err(|_| UNREADABLE)?;
        let mut image = DynamicImage::from_decoder(decoder).map_err(|_| UNREADABLE)?;
        if resize {
            image = image.thumbnail(limit, limit);
        }
        image.apply_orientation(orientation);
        let mut bytes = Vec::new();
        if limit == 0
            || image.color().has_alpha()
            || image.width().max(image.height()) > u16::MAX.into()
        {
            image
                .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
                .map_err(|_| UNREADABLE)?;
        } else {
            JpegEncoder::new_with_quality(&mut bytes, 88)
                .encode_image(&image.into_rgb8())
                .map_err(|_| UNREADABLE)?;
        }
        Ok(bytes)
    }

    pub(super) fn info(path: &Path) -> Result<Value, String> {
        let (mut decoder, tiff) = decoder(path)?;
        let (mut width, mut height) = decoder.dimensions();
        let raw = if tiff {
            let mut header = Vec::new();
            std::fs::File::open(path)
                .and_then(|file| file.take(8 * 1024 * 1024).read_to_end(&mut header))
                .ok()
                .map(|_| header)
        } else {
            decoder.exif_metadata().ok().flatten()
        };
        if decoder.orientation().map_err(|_| UNREADABLE)?.to_exif() >= 5 {
            std::mem::swap(&mut width, &mut height);
        }
        let mut fields = serde_json::json!({"width": width, "height": height});
        let Some(tags) = raw.and_then(|data| exif::Reader::new().read_raw(data).ok()) else {
            return Ok(fields);
        };
        for (key, tag) in [
            ("camera", Tag::Model),
            ("camera", Tag::Make),
            ("lens", Tag::LensModel),
            ("taken", Tag::DateTimeOriginal),
            ("iso", Tag::PhotographicSensitivity),
            ("shutter", Tag::ExposureTime),
            ("aperture", Tag::FNumber),
            ("focalLength", Tag::FocalLength),
        ] {
            let Some(field) = tags.get_field(tag, In::PRIMARY) else {
                continue;
            };
            if fields[key].is_null() {
                fields[key] = match &field.value {
                    exif::Value::Ascii(values) => values
                        .first()
                        .map(|bytes| String::from_utf8_lossy(bytes))
                        .into(),
                    exif::Value::Rational(values) => {
                        values.first().map(|value| value.to_f64()).into()
                    }
                    value => value.get_uint(0).into(),
                };
            }
        }
        Ok(fields)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use exif::{experimental::Writer, Field, In, Tag, Value as ExifValue};
    use image::{codecs::jpeg::JpegEncoder, GenericImageView, ImageEncoder, RgbImage, RgbaImage};
    use std::io::Cursor;

    #[test]
    fn rotated_jpeg_matches_camera_metadata_and_display_size() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("海岸 #1 📷.jpg");
        let ascii = |text: &str| ExifValue::Ascii(vec![text.as_bytes().to_vec()]);
        let rational = |pair: (u32, u32)| ExifValue::Rational(vec![pair.into()]);
        let fields = [
            (Tag::Orientation, ExifValue::Short(vec![6])),
            (Tag::Model, ascii("Test Camera")),
            (Tag::LensModel, ascii("50 mm Prime")),
            (Tag::DateTimeOriginal, ascii("2025:04:10 10:15:30")),
            (Tag::PhotographicSensitivity, ExifValue::Short(vec![200])),
            (Tag::ExposureTime, rational((1, 125))),
            (Tag::FNumber, rational((28, 10))),
            (Tag::FocalLength, rational((50, 1))),
        ]
        .map(|(tag, value)| Field {
            tag,
            ifd_num: In::PRIMARY,
            value,
        });
        let mut writer = Writer::new();
        for field in &fields {
            writer.push_field(field);
        }
        let mut tags = Cursor::new(Vec::new());
        writer.write(&mut tags, true).unwrap();
        let mut encoder = JpegEncoder::new(std::fs::File::create(&path).unwrap());
        encoder.set_exif_metadata(tags.into_inner()).unwrap();
        encoder.encode_image(&RgbImage::new(840, 420)).unwrap();
        drop(encoder);
        let metadata = info(&path).unwrap();
        assert_eq!(metadata["width"], 420);
        let native = crate::viewer::decode::decode(&path, [420, 840]).unwrap();
        assert_eq!(native.rgba.len(), 420 * 840 * 4);
        assert_eq!(metadata["height"], 840);
        assert_eq!(metadata["camera"], "Test Camera");
        assert_eq!(metadata["lens"], "50 mm Prime");
        assert_eq!(metadata["taken"], "2025-04-10 10:15:30");
        assert_eq!(metadata["iso"], "200");
        assert_eq!(metadata["shutter"], "1/125 s");
        assert_eq!(metadata["aperture"], "ƒ/2.8");
        assert_eq!(metadata["focalLength"], "50 mm");
        for (limit, expected) in [(420, (210, 420)), (0, (420, 840))] {
            let (bytes, mime) = render(&path, limit).unwrap();
            assert_eq!(
                mime,
                if limit == 0 {
                    "image/png"
                } else {
                    "image/jpeg"
                }
            );
            let decoded = image::load_from_memory(&bytes).unwrap();
            assert_eq!(decoded.dimensions(), expected);
        }
    }

    #[test]
    fn transparent_png_keeps_alpha_without_upscaling() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("透明 %.png");
        RgbaImage::from_pixel(40, 20, image::Rgba([10, 20, 30, 127]))
            .save(&path)
            .unwrap();
        assert!(info(&path).unwrap()["taken"].is_null());
        for limit in [0, 2048, 4096] {
            let (bytes, mime) = render(&path, limit).unwrap();
            assert_eq!(mime, "image/png");
            let decoded = image::load_from_memory(&bytes).unwrap();
            assert_eq!(decoded.dimensions(), (40, 20));
            assert_eq!(decoded.get_pixel(0, 0)[3], 127);
        }
    }

    #[test]
    fn rejects_corrupt_data_and_oversized_originals() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("错误.jpg");
        std::fs::write(&path, b"not a photo").unwrap();
        assert!(info(&path).is_err());
        assert!(render(&path, 420).is_err());
        let mut bytes = Vec::new();
        JpegEncoder::new(&mut bytes)
            .encode_image(&RgbImage::new(8, 8))
            .unwrap();
        let start = bytes
            .windows(2)
            .position(|pair| pair == [255, 192])
            .unwrap();
        bytes[start + 5..start + 9].copy_from_slice(&[0x17, 0x70, 0x1f, 0x40]);
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(render(&path, 0).unwrap_err(), TOO_LARGE);
    }
}
