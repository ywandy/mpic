import Foundation
import ImageIO
import MPicCore

enum QuickCollection: String, CaseIterable {
    case favorites = "收藏", recent = "最近浏览", rated = "已评分"

    var icon: String {
        switch self {
        case .favorites: "heart"
        case .recent: "clock.arrow.circlepath"
        case .rated: "star"
        }
    }
}

enum GalleryKind: String, CaseIterable {
    case all = "全部", image = "图片", raw = "RAW", video = "视频"
}

enum GalleryMark: String, CaseIterable {
    case all = "全部", favorite = "收藏", unmarked = "未标记", rejected = "淘汰"
}

enum GallerySort: String, CaseIterable {
    case name = "文件名", taken = "拍摄时间", modified = "修改时间", size = "文件大小"
}

struct GalleryDetails: Sendable {
    var bytes: Int?
    var modified: Date?
    var taken: String?
    var camera: String?
    var lens: String?
    var aspect: Double?

    static func read(_ file: MediaFile, exif: Bool) -> Self {
        var info = Self()
        let urls = [file.url, file.rawURL].compactMap { $0 }
        let values = urls.compactMap { try? $0.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]) }
        if values.count == urls.count {
            info.bytes = values.reduce(0) { $0 + ($1.fileSize ?? 0) }
            info.modified = values.compactMap(\.contentModificationDate).max()
        }
        guard exif, file.kind == .image else { return info }
        for url in urls {
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { continue }
            var metadata = MediaInfo()
            metadata.read(properties)
            info.taken = info.taken ?? metadata.taken
            info.camera = info.camera ?? metadata.camera
            info.lens = info.lens ?? metadata.lens
            if info.aspect == nil, let width = properties[kCGImagePropertyPixelWidth] as? Double,
               let height = properties[kCGImagePropertyPixelHeight] as? Double, width > 0, height > 0 {
                let rotated = (properties[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
                info.aspect = rotated ? height / width : width / height
            }
            if info.taken != nil && info.camera != nil && info.lens != nil { break }
        }
        return info
    }
}

struct GalleryQuery: Equatable {
    var text = ""
    var kind = GalleryKind.all
    var mark = GalleryMark.all
    var stars = 0
    var cameras = Set<String>()
    var lenses = Set<String>()
    var dates = Set<String>()
    var sort: GallerySort?
    var descending = false

    var activeCount: Int {
        [mark != .all, stars > 0, !cameras.isEmpty, !lenses.isEmpty, !dates.isEmpty].filter { $0 }.count
    }
    var usesExif: Bool { !cameras.isEmpty || !lenses.isEmpty || !dates.isEmpty || sort == .taken }

    func matches(_ file: MediaFile, record: PhotoRecord, details: GalleryDetails?) -> Bool {
        if !text.isEmpty && !file.name.localizedCaseInsensitiveContains(text)
            && file.rawURL?.lastPathComponent.localizedCaseInsensitiveContains(text) != true { return false }
        switch kind {
        case .image where file.kind != .image, .video where file.kind != .video: return false
        case .raw where file.rawURL == nil && !file.isRaw: return false
        default: break
        }
        switch mark {
        case .unmarked where record.mark != .none, .favorite where record.mark != .favorite,
             .rejected where record.mark != .rejected: return false
        default: break
        }
        guard record.stars >= stars else { return false }
        guard let details else { return cameras.isEmpty && lenses.isEmpty && dates.isEmpty }
        return (cameras.isEmpty || cameras.contains(details.camera ?? "未知"))
            && (lenses.isEmpty || lenses.contains(details.lens ?? "未知"))
            && (dates.isEmpty || dates.contains(details.taken.map { String($0.prefix(10)) } ?? "未知"))
    }

    func sorted(_ files: [MediaFile], details: [URL: GalleryDetails]) -> [MediaFile] {
        guard let sort else { return files }
        func compare<Value: Comparable>(_ first: Value?, _ second: Value?) -> Bool? {
            guard first != second else { return nil }
            guard let first else { return false }
            guard let second else { return true }
            return descending ? first > second : first < second
        }
        return files.sorted { first, second in
            let left = details[first.url], right = details[second.url]
            let order: Bool?
            switch sort {
            case .name: return descending ? Catalog.earlier(second, first) : Catalog.earlier(first, second)
            case .size: order = compare(left?.bytes, right?.bytes)
            case .modified: order = compare(left?.modified, right?.modified)
            case .taken: order = compare(left?.taken, right?.taken)
            }
            return order ?? Catalog.earlier(first, second)
        }
    }
}
