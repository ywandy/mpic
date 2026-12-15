import Foundation
import MPicCore
import Observation

enum PhotoMark: String, Codable, Sendable {
    case none, favorite, rejected
}

struct PhotoRecord: Codable, Equatable, Sendable {
    var mark: PhotoMark = .none
    var stars = 0
}

private struct FileIdentity: Hashable, Codable {
    let volume: String
    let number: UInt64
    let created: Date

    init(_ url: URL) throws {
        let fresh = URL(fileURLWithPath: url.path, isDirectory: false)
        let values = try fresh.resourceValues(forKeys: [
            .volumeUUIDStringKey, .fileIdentifierKey, .creationDateKey, .isRegularFileKey
        ])
        guard values.isRegularFile == true, let volume = values.volumeUUIDString,
              let number = values.fileIdentifier, let created = values.creationDate else {
            throw CocoaError(.fileReadUnknown, userInfo: [NSURLErrorKey: url])
        }
        self.volume = volume
        self.number = number
        self.created = created
    }
}

@MainActor @Observable
final class PhotoRecords {
    private enum RecordError: LocalizedError {
        case invalidStars, conflictingPair, replaced

        var errorDescription: String? {
            switch self {
            case .invalidStars: "评分应为 0 至 5 星。"
            case .conflictingPair: "两份原件的标记不同，请分开标记。"
            case .replaced: "原文件已更改或离线，请刷新后重新选择。"
            }
        }
    }

    private struct Entry: Codable, Equatable {
        var url: URL
        var record: PhotoRecord
    }

    private struct Location: Codable, Equatable {
        let identity: FileIdentity
        var url: URL
        var rawURL: URL?
        var rawIdentity: FileIdentity?
    }

    private let defaults: UserDefaults
    private let storeURL: URL
    private var loadError: Error?
    private var entries: [FileIdentity: Entry] = [:]
    private var verified: [URL: FileIdentity] = [:]
    private var history: [Location] = []
    private var changes: [(focus: FileIdentity, before: [FileIdentity: Entry])] = []

    convenience init(defaults: UserDefaults) {
        let key = "photoRecordsID"
        let identifier = defaults.string(forKey: key).flatMap(UUID.init(uuidString:)) ?? UUID()
        defaults.set(identifier.uuidString, forKey: key)
        let directory = URL.applicationSupportDirectory.appending(path: "mpic", directoryHint: .isDirectory)
        self.init(defaults: defaults, storeURL: directory.appending(path: "\(identifier).plist"))
    }

    init(defaults: UserDefaults, storeURL: URL) {
        self.defaults = defaults
        self.storeURL = storeURL
        let decoder = PropertyListDecoder()
        do {
            entries = try decoder.decode([FileIdentity: Entry].self, from: Data(contentsOf: storeURL))
        } catch CocoaError.fileReadNoSuchFile {
        } catch {
            loadError = error
        }
        if let data = defaults.data(forKey: "photoRecent") {
            history = (try? decoder.decode([Location].self, from: data)) ?? []
        }
        for url in Set(entries.values.map(\.url) + history.map(\.url)) {
            verified[url] = try? FileIdentity(url)
        }
    }

    var canUndo: Bool { !changes.isEmpty }
    var favorites: [URL] { urls { $0.mark == .favorite } }
    var rated: [URL] { urls { $0.stars > 0 } }
    var recent: [URL] { history.compactMap { verified[$0.url] == $0.identity ? $0.url : nil } }
    var recentMembers: [URL] {
        var seen = Set<URL>()
        var urls = [URL]()
        for visit in history where verified[visit.url] == visit.identity {
            if seen.insert(visit.url).inserted { urls.append(visit.url) }
            if let raw = visit.rawURL, let expected = visit.rawIdentity,
               (try? FileIdentity(raw)) == expected, seen.insert(raw).inserted { urls.append(raw) }
        }
        return urls
    }

    private func urls(matching predicate: (PhotoRecord) -> Bool) -> [URL] {
        entries.compactMap { identity, entry in
            verified[entry.url] == identity && predicate(entry.record) ? entry.url : nil
        }.sorted { $0.path < $1.path }
    }

    private func stored(_ url: URL) -> PhotoRecord? {
        verified[url].flatMap { entries[$0]?.record }
    }

    func record(for file: MediaFile) -> PhotoRecord {
        stored(file.url) ?? file.rawURL.flatMap(stored) ?? PhotoRecord()
    }

    func conflicts(_ primary: URL, _ raw: URL) -> Bool {
        guard let first = stored(primary), let second = stored(raw) else { return false }
        return first != second
    }

    func change(_ files: [MediaFile], mark: PhotoMark? = nil, stars: Int? = nil) throws {
        guard let first = files.first, mark != nil || stars != nil else { return }
        guard (0...5).contains(stars ?? 0) else { throw RecordError.invalidStars }
        var before: [FileIdentity: Entry] = [:]
        var next = entries
        var identities: [URL: FileIdentity] = [:]
        for file in files {
            guard file.isCurrent else { throw RecordError.replaced }
            let members = [file.url, file.rawURL].compactMap { $0 }
            var shared: PhotoRecord?
            for url in members {
                let identity = try identities[url] ?? FileIdentity(url)
                identities[url] = identity
                if let record = entries[identity]?.record {
                    if let shared, shared != record { throw RecordError.conflictingPair }
                    shared = record
                }
            }
            var record = shared ?? PhotoRecord()
            if let mark { record.mark = mark }
            if let stars { record.stars = stars }
            for url in members {
                guard let identity = identities[url] else { continue }
                before[identity] = Entry(url: url, record: entries[identity]?.record ?? PhotoRecord())
                next[identity] = record == PhotoRecord() ? nil : Entry(url: url, record: record)
            }
        }
        if next != entries, let focus = identities[first.url] {
            try save(next)
            changes.append((focus, before))
        }
        for (url, identity) in identities {
            verify(url, identity: identity)
        }
    }

    func undo() throws -> URL? {
        guard let change = changes.last else { return nil }
        var next = entries
        var restored: [URL] = []
        var focus: URL?
        for (identity, previous) in change.before {
            let url = entries[identity]?.url ?? previous.url
            restored.append(url)
            if identity == change.focus { focus = url }
            next[identity] = previous.record == PhotoRecord() ? nil : Entry(url: url, record: previous.record)
        }
        try save(next)
        changes.removeLast()
        var result: URL?
        for url in restored {
            let identity = try? FileIdentity(url)
            if url == focus, identity == change.focus { result = url }
            verify(url, identity: identity)
        }
        return result
    }

    private func verify(_ url: URL, identity: FileIdentity?) {
        let current = identity.flatMap { candidate in
            entries[candidate]?.url == url || history.contains { $0.identity == candidate && $0.url == url } ? candidate : nil
        }
        if verified[url] != current { verified[url] = current }
    }

    private func save(_ next: [FileIdentity: Entry]) throws {
        if let loadError { throw loadError }
        let data = try PropertyListEncoder().encode(next)
        try FileManager.default.createDirectory(at: storeURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: storeURL, options: .atomic)
        entries = next
    }

    func reconcile(_ files: [MediaFile]) {
        let names = Set(entries.values.map { $0.url.lastPathComponent } + history.map { $0.url.lastPathComponent })
        guard !names.isEmpty else { return }
        var next = entries
        var visits = history
        var matched: [Location] = []
        for file in files {
            guard names.contains(file.name) || file.rawURL != nil else { continue }
            for url in [file.url, file.rawURL].compactMap({ $0 }) where names.contains(url.lastPathComponent) {
                guard let identity = try? FileIdentity(url) else {
                    verified[url] = nil
                    continue
                }
                matched.append(Location(identity: identity, url: url))
                if let previous = next[identity]?.url, previous != url { verified[previous] = nil }
                next[identity]?.url = url
                if let index = visits.firstIndex(where: { $0.identity == identity }) {
                    visits[index].url = url
                }
            }
        }
        if next != entries { try? save(next) }
        if visits != history { saveHistory(visits) }
        for location in matched { verify(location.url, identity: location.identity) }
    }

    func visit(_ file: MediaFile) {
        guard let identity = try? FileIdentity(file.url) else {
            verified[file.url] = nil
            return
        }
        verified[file.url] = identity
        let visit = Location(identity: identity, url: file.url, rawURL: file.rawURL,
                             rawIdentity: file.rawURL.flatMap { try? FileIdentity($0) })
        guard history.first != visit else { return }
        let previous = history.filter { $0.identity != identity && $0.url != file.url }
        saveHistory([visit] + previous.prefix(99))
    }

    func forgetRecent(_ url: URL) {
        saveHistory(history.filter { $0.url != url })
    }

    func clearRecent() {
        saveHistory([])
    }

    private func saveHistory(_ visits: [Location]) {
        let retained = Set(visits.map(\.url))
        for visit in history where !retained.contains(visit.url) && entries[visit.identity]?.url != visit.url {
            verified[visit.url] = nil
        }
        history = visits
        defaults.set(try? PropertyListEncoder().encode(visits), forKey: "photoRecent")
    }
}
