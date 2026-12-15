import AVFoundation
import ImageIO
import MPicCore

actor MediaReader {
    private let cache = NSCache<NSURL, CGImage>()

    init() {
        cache.totalCostLimit = 64 * 1024 * 1024
    }

    func thumbnail(for file: MediaFile) async -> CGImage? {
        guard !Task.isCancelled else { return nil }
        let key = file.url as NSURL
        if let image = cache.object(forKey: key) { return image }
        let image: CGImage?
        switch file.kind {
        case .image:
            guard let source = CGImageSourceCreateWithURL(file.url as CFURL, nil) else { return nil }
            image = Self.decode(source, limit: 420)
        case .video:
            let generator = AVAssetImageGenerator(asset: AVURLAsset(url: file.url))
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 420, height: 420)
            image = try? await generator.image(at: .zero).image
        }
        if let image, !Task.isCancelled {
            cache.setObject(image, forKey: key, cost: image.bytesPerRow * image.height)
        }
        return image
    }

    func preview(_ url: URL, limit: Int, prefetch: Bool = false) -> PhotoPreview? {
        guard !Task.isCancelled, !prefetch || Self.canPrefetch(url), !Task.isCancelled,
              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let pixels = MediaInfo.dimensions(source), !Task.isCancelled,
              let image = Self.decode(source, limit: limit), !Task.isCancelled else { return nil }
        return PhotoPreview(image: image, pixels: pixels, limit: limit)
    }

    func original(_ url: URL, pixels: CGSize) -> CGImage? {
        guard !Task.isCancelled, PhotoPreview.canDecodeOriginal(pixels),
              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              MediaInfo.dimensions(source) == pixels, !Task.isCancelled,
              let image = Self.decode(source, limit: Int(max(pixels.width, pixels.height))),
              CGSize(width: image.width, height: image.height) == pixels, !Task.isCancelled else { return nil }
        return image
    }

    private static func canPrefetch(_ url: URL) -> Bool {
        let values = try? url.resourceValues(forKeys: [.volumeIsLocalKey, .volumeIsInternalKey,
                                                        .isUbiquitousItemKey, .isRegularFileKey])
        return values?.volumeIsLocal == true && values?.volumeIsInternal == true
            && values?.isRegularFile == true && values?.isUbiquitousItem != true
    }

    private static func decode(_ source: CGImageSource, limit: Int) -> CGImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: limit
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    static func info(for file: MediaFile) async -> MediaInfo {
        var info = MediaInfo()
        if let size = try? file.url.resourceValues(forKeys: [.fileSizeKey]).fileSize {
            info.size = ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)
        }
        if file.kind == .video {
            let asset = AVURLAsset(url: file.url)
            if let duration = try? await asset.load(.duration), duration.isNumeric {
                let total = Int(duration.seconds.rounded())
                info.duration = String(format: "%d:%02d", total / 60, total % 60)
            }
            if let track = try? await asset.loadTracks(withMediaType: .video).first,
               let (size, transform) = try? await track.load(.naturalSize, .preferredTransform) {
                let actual = size.applying(transform)
                info.dimensions = "\(Int(abs(actual.width))) × \(Int(abs(actual.height)))"
            }
        } else if let source = CGImageSourceCreateWithURL(file.url as CFURL, nil),
                  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] {
            info.read(properties)
        }
        return info
    }
}

struct MediaInfo: Sendable {
    var dimensions: String?
    var size: String?
    var duration: String?
    var camera: String?
    var lens: String?
    var taken: String?
    var iso: String?
    var shutter: String?
    var aperture: String?
    var focalLength: String?

    static func dimensions(_ source: CGImageSource) -> CGSize? {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return nil }
        return pixelSize(properties)
    }

    private static func pixelSize(_ properties: [CFString: Any]) -> CGSize? {
        guard let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
              let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0 else { return nil }
        let rotated = (properties[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
        return rotated ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
    }

    mutating func read(_ properties: [CFString: Any]) {
        if let pixels = Self.pixelSize(properties) {
            dimensions = "\(Int(pixels.width)) × \(Int(pixels.height))"
        }
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        camera = tiff?[kCGImagePropertyTIFFModel] as? String ?? tiff?[kCGImagePropertyTIFFMake] as? String
        guard let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any] else { return }
        lens = exif[kCGImagePropertyExifLensModel] as? String
        if let date = exif[kCGImagePropertyExifDateTimeOriginal] as? String {
            taken = date.prefix(10).replacingOccurrences(of: ":", with: "-") + date.dropFirst(10)
        }
        iso = (exif[kCGImagePropertyExifISOSpeedRatings] as? [NSNumber])?.first?.stringValue
        if let seconds = exif[kCGImagePropertyExifExposureTime] as? Double, seconds > 0 {
            shutter = seconds <= 0.5 ? String(format: "1/%.0f s", 1 / seconds) : String(format: "%g s", seconds)
        }
        if let number = exif[kCGImagePropertyExifFNumber] as? Double { aperture = String(format: "ƒ/%g", number) }
        if let length = exif[kCGImagePropertyExifFocalLength] as? Double { focalLength = String(format: "%g mm", length) }
    }
}
