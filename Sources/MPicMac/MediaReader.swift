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
            image = Self.decode(file.url, limit: 420)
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

    static func preview(_ url: URL) async -> CGImage? {
        guard !Task.isCancelled else { return nil }
        return Self.decode(url, limit: 6144)
    }

    private static func decode(_ url: URL, limit: Int) -> CGImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: limit
        ]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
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

    mutating func read(_ properties: [CFString: Any]) {
        if let width = properties[kCGImagePropertyPixelWidth] as? Int,
           let height = properties[kCGImagePropertyPixelHeight] as? Int {
            let rotated = (properties[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
            dimensions = rotated ? "\(height) × \(width)" : "\(width) × \(height)"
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
