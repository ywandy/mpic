import AppKit
import MPicCore
import Testing
@testable import MPicMac

struct TransferTests {
    private let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)

    @Test func countsEachPairedOriginalInSelectionOrder() throws {
        let urls = ["02.jpg", "02.ARW", "01.JPG", "01.nef", "03.mov"].map { root.appending(path: $0) }
        let files = try [
            #require(MediaFile(url: urls[0], rawURL: urls[1])),
            #require(MediaFile(url: urls[2], rawURL: urls[3])),
            #require(MediaFile(url: urls[4]))
        ]
        #expect(MediaTransfer.urls(for: files, originals: false) == [urls[0], urls[2], urls[4]])
        #expect(MediaTransfer.urls(for: files, originals: true) == urls)
    }

    @Test func concurrentCopiesNeverReplaceExistingFiles() async throws {
        let destination = root.appending(path: "副本", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let source = root.appending(path: "海岸.jpg")
        let existing = destination.appending(path: source.lastPathComponent)
        let bytes = Data(repeating: 99, count: 1_100_000)
        try bytes.write(to: source)
        try Data([42]).write(to: existing)
        let snapshot = await ExportSource.capture([source])[0]
        #expect(try await snapshot.copy(to: destination, conflict: .skip) == nil)
        async let first = snapshot.copy(to: destination, conflict: .number)
        async let second = snapshot.copy(to: destination, conflict: .number)
        let copies = try await [first, second].compactMap { $0 }
        #expect(Set(copies.map(\.lastPathComponent)) == ["海岸 2.jpg", "海岸 3.jpg"])
        for copy in copies { #expect(try Data(contentsOf: copy) == bytes) }
        #expect(try Data(contentsOf: source) == bytes)
        #expect(try Data(contentsOf: existing) == Data([42]))
        #expect(try FileManager.default.contentsOfDirectory(atPath: destination.path).count == 3)
    }

    @Test func rejectsChangedSourcesAndRetriesMissingDestination() async throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let destination = root.appending(path: "副本", directoryHint: .isDirectory)
        let stable = root.appending(path: "原件.jpg")
        let changed = root.appending(path: "已变更.raw")
        let missing = root.appending(path: "离线.mov")
        for source in [stable, changed, missing] { try Data([1]).write(to: source) }
        let snapshots = await ExportSource.capture([stable, changed, missing])
        await #expect(throws: Error.self) { try await snapshots[0].copy(to: destination, conflict: .number) }
        try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: false)
        try Data([2]).write(to: changed, options: .atomic)
        try FileManager.default.removeItem(at: missing)
        for snapshot in snapshots.dropFirst() {
            await #expect(throws: Error.self) { try await snapshot.copy(to: destination, conflict: .number) }
        }
        let cancelled = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await snapshots[0].copy(to: destination, conflict: .number)
        }
        await #expect(throws: CancellationError.self) { try await cancelled.value }
        #expect(try FileManager.default.contentsOfDirectory(atPath: destination.path).isEmpty)
        let result = try await snapshots[0].copy(to: destination, conflict: .number, name: "另存.jpg")
        #expect(result?.lastPathComponent == "另存.jpg")
        #expect(try Data(contentsOf: stable) == Data([1]))
    }

    @MainActor
    @Test func copiesFullImageAndPastesTemporaryPNG() throws {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let source = root.appending(path: "大图.png")
        let bitmap = try #require(NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: 7001, pixelsHigh: 3, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0
        ))
        let data = try #require(bitmap.representation(using: .png, properties: [:]))
        try data.write(to: source)
        let suite = "mpic.transfer.\(UUID())"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let model = LibraryModel(defaults: defaults)
        model.openClipboard(source)
        model.copySelection(pasteboard: board)
        #expect(board.data(forType: .fileURL) == nil)
        let receiver = LibraryModel(defaults: defaults)
        receiver.paste(from: board)
        let temporary = try #require(receiver.displayFile?.url)
        defer { try? FileManager.default.removeItem(at: temporary) }
        #expect(temporary != source)
        receiver.copySelection(pathsOnly: true, pasteboard: board)
        #expect(board.string(forType: .string) == temporary.path)
        let result = try #require(NSBitmapImageRep(data: Data(contentsOf: temporary)))
        #expect(result.pixelsWide == 7001)
        #expect(result.pixelsHigh == 3)
        #expect(try Data(contentsOf: source) == data)
    }

    @MainActor
    @Test func preservesPathOrderAndPrefersReferencesOverImage() throws {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let urls = [root.appending(path: "乙 2.jpg"), root.appending(path: "甲.mov")]
        try MediaTransfer.write(urls, pathsOnly: true, to: board)
        #expect(board.string(forType: .string) == urls.map(\.path).joined(separator: "\n"))
        try MediaTransfer.write(urls, to: board)
        #expect(try MediaTransfer.read(from: board) == .files(urls))
        let item = NSPasteboardItem()
        item.setString(urls[0].absoluteString, forType: .fileURL)
        item.setData(Data([1]), forType: .png)
        board.clearContents()
        #expect(board.writeObjects([item]))
        #expect(try MediaTransfer.read(from: board) == .files([urls[0]]))
    }
}
