use std::{collections::VecDeque, path::Path};

/// Decoded image storage across all windows. One native decode runs at a time.
const BUDGET: usize = 320 * 1024 * 1024;

pub struct Image {
    pub size: [u32; 2],
    pub rgba: Vec<u8>,
}

pub fn byte_count([w, h]: [u32; 2]) -> Result<usize, String> {
    if w == 0 || h == 0 || w.max(h) > 131072 || u64::from(w) * u64::from(h) > (BUDGET / 4) as u64 {
        return Err("原图超过内存预算".into());
    }
    Ok(w as usize * h as usize * 4)
}

#[derive(Default)]
pub struct Cache {
    entries: VecDeque<(String, Image)>,
    bytes: usize,
}

impl Cache {
    pub fn get(&mut self, key: &str) -> Option<&Image> {
        let at = self.entries.iter().position(|(k, _)| k == key)?;
        let entry = self.entries.remove(at)?;
        self.entries.push_back(entry);
        self.entries.back().map(|(_, v)| v)
    }

    pub fn reserve(&mut self, len: usize) {
        while self.bytes + len > BUDGET {
            let Some((_, image)) = self.entries.pop_front() else {
                break;
            };
            self.bytes -= image.rgba.len();
        }
    }

    pub fn insert(&mut self, key: String, image: Image) {
        self.reserve(image.rgba.len());
        self.bytes += image.rgba.len();
        self.entries.push_back((key, image));
    }
}

#[cfg(target_os = "macos")]
pub fn decode(path: &Path, size: [u32; 2]) -> Result<Image, String> {
    use std::{
        ffi::{c_char, CString},
        os::unix::ffi::OsStrExt,
    };
    unsafe extern "C" {
        fn mpic_decode_rgba(path: *const c_char, width: u32, height: u32, pixels: *mut u8) -> bool;
    }
    let len = byte_count(size)?;
    let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| "文件路径无效")?;
    let mut rgba = Vec::new();
    rgba.try_reserve_exact(len)
        .map_err(|_| "原图超过内存预算")?;
    rgba.resize(len, 0);
    // SAFETY: byte_count bounds width*height*4. ImageIO finishes writing before returning.
    if !unsafe { mpic_decode_rgba(path.as_ptr(), size[0], size[1], rgba.as_mut_ptr()) } {
        return Err("无法读取原图".into());
    }
    Ok(Image { size, rgba })
}

#[cfg(not(target_os = "macos"))]
pub fn decode(path: &Path, size: [u32; 2]) -> Result<Image, String> {
    use image::{DynamicImage, ImageDecoder};
    let len = byte_count(size)?;
    let (mut decoder, _) = crate::media::platform::decoder(path)?;
    let orientation = decoder.orientation().map_err(|_| "无法读取方向")?;
    let (w, h) = decoder.dimensions();
    let expected = if orientation.to_exif() >= 5 {
        [h, w]
    } else {
        [w, h]
    };
    if expected != size || decoder.total_bytes() > BUDGET as u64 {
        return Err("原图尺寸无效".into());
    }
    #[cfg(windows)]
    let icc = decoder.icc_profile().ok().flatten();
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| "无法读取原图")?;
    image.apply_orientation(orientation);
    let mut rgba = image.into_rgba8().into_raw();
    if rgba.len() != len {
        return Err("原图尺寸无效".into());
    }
    #[cfg(windows)]
    if let Some(profile) = icc.and_then(|p| moxcms::ColorProfile::new_from_slice(&p).ok()) {
        let transform = profile
            .create_in_place_transform_8bit(
                moxcms::Layout::Rgba,
                &moxcms::ColorProfile::new_srgb(),
                Default::default(),
            )
            .map_err(|_| "无法读取色彩配置")?;
        transform.transform(&mut rgba).map_err(|_| "无法转换色彩")?;
    }
    for pixel in rgba.chunks_exact_mut(4) {
        let a = u16::from(pixel[3]);
        if a < 255 {
            for c in &mut pixel[..3] {
                *c = ((u16::from(*c) * a + 127) / 255) as u8;
            }
        }
    }
    Ok(Image { size, rgba })
}
#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    #[test]
    fn checked_budget_and_eviction() {
        assert!(byte_count([9504, 6336]).is_ok());
        for size in [[0, 10], [u32::MAX, u32::MAX], [65536, 65536]] {
            assert!(byte_count(size).is_err());
        }
        let mut cache = Cache::default();
        for key in ["a", "b", "c"] {
            cache.insert(
                key.into(),
                Image {
                    size: [1, 1],
                    rgba: vec![0; 4],
                },
            );
        }
        cache.get("a").unwrap();
        cache.reserve(BUDGET - 8);
        assert!(cache.get("b").is_none());
        assert!(cache.get("a").is_some());
        assert!(cache.get("c").is_some());
    }

    #[test]
    fn srgb_premultiplied_rgba_in_top_down_order() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("透明.png");
        let mut im = RgbaImage::new(1, 2);
        im.put_pixel(0, 0, Rgba([255, 0, 0, 128]));
        im.put_pixel(0, 1, Rgba([0, 0, 255, 255]));
        im.save(&path).unwrap();
        let data = decode(&path, [1, 2]).unwrap();
        assert_eq!(&data.rgba, [128, 0, 0, 128, 0, 0, 255, 255].as_slice());
        assert!(decode(&path, [2, 1]).is_err());
    }
}
