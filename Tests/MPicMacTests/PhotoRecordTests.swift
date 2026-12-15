import Foundation
import MPicCore
import Testing
@testable import MPicMac

@MainActor
struct PhotoRecordTests {
    private let suite = "mpic.records.\(UUID())"
    private let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    private var store: URL { root.appending(path: "records.plist") }

    private func withRecords(_ test: (PhotoRecords, UserDefaults) throws -> Void) throws {
        let defaults = try #require(UserDefaults(suiteName: suite))
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: root)
        }
        try test(PhotoRecords(defaults: defaults, storeURL: store), defaults)
    }

    private func photo(_ path: String) throws -> MediaFile {
        let url = root.appending(path: path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data([42]).write(to: url)
        return try #require(MediaFile(url: url))
    }

    @Test func independentMarksAndRatingsSurviveRestart() throws {
        try withRecords { records, defaults in
            let first = try photo("one/photo.jpg")
            let second = try photo("two/photo.jpg")
            try records.change([first], mark: .favorite, stars: 5)
            try records.change([first], mark: .rejected)
            #expect(records.record(for: first) == PhotoRecord(mark: .rejected, stars: 5))
            try records.change([first], mark: PhotoMark.none)
            try records.change([second], mark: .favorite, stars: 2)
            try records.change([second], stars: 0)
            let restored = PhotoRecords(defaults: defaults, storeURL: store)
            #expect(restored.record(for: first) == PhotoRecord(mark: .none, stars: 5))
            #expect(restored.favorites == [second.url])
            #expect(restored.rated == [first.url])
            #expect(restored.recent.isEmpty)
            #expect(!restored.canUndo)
            #expect(try Data(contentsOf: first.url) == Data([42]))
            #expect(try FileManager.default.contentsOfDirectory(atPath: first.url.deletingLastPathComponent().path) == ["photo.jpg"])
        }
    }

    @Test func undoRestoresEachMemberAndBatchFocus() throws {
        try withRecords { records, defaults in
            let jpeg = try photo("photo.jpg")
            let raw = try photo("photo.dng")
            let pair = try #require(MediaFile(url: jpeg.url, rawURL: raw.url))
            let other = try photo("other.jpg")
            try records.change([raw], stars: 3)
            try records.change([other], mark: .rejected)
            #expect(!records.conflicts(jpeg.url, raw.url))
            #expect(records.record(for: pair).stars == 3)
            try records.change([pair, other, pair], mark: .favorite)
            #expect(records.record(for: jpeg) == PhotoRecord(mark: .favorite, stars: 3))
            #expect(records.record(for: raw) == records.record(for: jpeg))
            #expect(records.canUndo)
            #expect(try records.undo() == jpeg.url)
            let restored = PhotoRecords(defaults: defaults, storeURL: store)
            #expect(restored.record(for: jpeg) == PhotoRecord())
            #expect(restored.record(for: raw) == PhotoRecord(mark: .none, stars: 3))
            #expect(restored.record(for: other).mark == .rejected)
            try restored.change([jpeg], stars: 5)
            #expect(restored.conflicts(jpeg.url, raw.url))
            try restored.change([jpeg], stars: 3)
            #expect(!restored.conflicts(jpeg.url, raw.url))
            try restored.change([raw], mark: .rejected)
            #expect(restored.conflicts(jpeg.url, raw.url))
        }
    }

    @Test func replacementCannotInheritRecordsAndRelocationRecoversThem() throws {
        try withRecords { records, defaults in
            let original = try photo("old/photo.jpg")
            try records.change([original], mark: .favorite, stars: 4)
            records.visit(original)
            let moved = root.appending(path: "new/photo.jpg")
            try FileManager.default.createDirectory(at: moved.deletingLastPathComponent(), withIntermediateDirectories: true)
            try FileManager.default.moveItem(at: original.url, to: moved)
            let replacement = try photo("old/photo.jpg")
            records.reconcile([replacement])
            #expect(records.record(for: replacement) == PhotoRecord())
            #expect(records.favorites.isEmpty)
            #expect(records.recent.isEmpty)
            let restored = PhotoRecords(defaults: defaults, storeURL: store)
            let relocated = try #require(MediaFile(url: moved))
            restored.reconcile([replacement, relocated])
            #expect(restored.favorites == [moved])
            #expect(restored.rated == [moved])
            #expect(restored.recent == [moved])
            #expect(restored.record(for: replacement) == PhotoRecord())
            #expect(PhotoRecords(defaults: defaults, storeURL: store).favorites == [moved])
        }
    }

    @Test func failedBatchAndFailedUndoLeaveStateIntact() throws {
        try withRecords { records, defaults in
            let first = try photo("first.jpg")
            let second = try photo("second.jpg")
            try records.change([first], stars: 4)
            let backup = root.appending(path: "backup.plist")
            try FileManager.default.moveItem(at: store, to: backup)
            try FileManager.default.createDirectory(at: store, withIntermediateDirectories: false)
            #expect(throws: (any Error).self) { try records.change([first, second], mark: .favorite) }
            #expect(throws: (any Error).self) { try records.undo() }
            #expect(records.favorites.isEmpty)
            #expect(records.record(for: first).stars == 4)
            #expect(records.canUndo)
            try FileManager.default.removeItem(at: store)
            try FileManager.default.moveItem(at: backup, to: store)
            #expect(try records.undo() == first.url)
            #expect(!records.canUndo)
            #expect(PhotoRecords(defaults: defaults, storeURL: store).rated.isEmpty)
        }
    }

    @Test func undoAfterClearingDoesNotMarkAReplacement() throws {
        try withRecords { records, defaults in
            let original = try photo("photo.jpg")
            try records.change([original], mark: .favorite)
            try records.change([original], mark: PhotoMark.none)
            try FileManager.default.removeItem(at: original.url)
            let replacement = try photo("photo.jpg")
            records.reconcile([replacement])
            #expect(try records.undo() == nil)
            #expect(records.record(for: replacement) == PhotoRecord())
            #expect(records.favorites.isEmpty)
            #expect(PhotoRecords(defaults: defaults, storeURL: store).favorites.isEmpty)
        }
    }

    @Test func missingMemberAndInvalidRatingDoNotPartiallyApply() throws {
        try withRecords { records, defaults in
            let first = try photo("first.jpg")
            let jpeg = try photo("pair.jpg")
            let pair = try #require(MediaFile(url: jpeg.url, rawURL: root.appending(path: "pair.dng")))
            #expect(throws: (any Error).self) { try records.change([first, pair], mark: .favorite) }
            #expect(throws: (any Error).self) { try records.change([first], stars: 6) }
            #expect(!records.canUndo)
            #expect(records.favorites.isEmpty)
            #expect(PhotoRecords(defaults: defaults, storeURL: store).favorites.isEmpty)
        }
    }

    @Test func recentIsExplicitBoundedAndRemovable() throws {
        try withRecords { records, defaults in
            let files = try (0...100).map { try photo("\($0).jpg") }
            records.reconcile(files)
            #expect(records.recent.isEmpty)
            for file in files { records.visit(file) }
            records.visit(files[1])
            #expect(records.recent.count == 100)
            #expect(records.recent.prefix(2) == [files[1].url, files[100].url])
            #expect(!records.recent.contains(files[0].url))
            records.forgetRecent(files[100].url)
            let restored = PhotoRecords(defaults: defaults, storeURL: store)
            #expect(restored.recent == records.recent)
            #expect(restored.recent.count == 99)
            restored.clearRecent()
            #expect(PhotoRecords(defaults: defaults, storeURL: store).recent.isEmpty)
        }
    }
}
