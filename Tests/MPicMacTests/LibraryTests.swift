import Foundation
import Testing
@testable import MPicMac

@MainActor
struct LibraryTests {
    let suite = "mpic.tests.\(UUID())"
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)

    @Test func remembersFoldersWithoutChangingOriginals() async throws {
        let defaults = try #require(UserDefaults(suiteName: suite))
        let other = root.appendingPathComponent("副本", isDirectory: true)
        try FileManager.default.createDirectory(at: other, withIntermediateDirectories: true)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: root)
        }
        let source = other.appendingPathComponent("a.jpg")
        try Data([42]).write(to: source)
        let model = LibraryModel(defaults: defaults)
        model.add([root, root])
        model.add([other])
        await model.scan?.value
        #expect(model.folders == [root, other])
        #expect(model.selection.current?.url == source)
        let restored = LibraryModel(defaults: defaults)
        restored.restore()
        await restored.scan?.value
        #expect(restored.folder == other)
        restored.remove(other)
        await restored.scan?.value
        #expect(restored.folder == root)
        #expect(restored.selection.files.isEmpty)
        #expect(try Data(contentsOf: source) == Data([42]))
        restored.remove(root)
        #expect(restored.folder == nil)
        #expect(LibraryModel(defaults: defaults).folders.isEmpty)
    }

    @Test func externalOpenSelectsSiblingWithoutAddingFolder() async throws {
        let defaults = try #require(UserDefaults(suiteName: suite))
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: root)
        }
        let movie = root.appendingPathComponent("02.mov")
        let image = root.appendingPathComponent("01.png")
        try Data().write(to: movie)
        try Data().write(to: image)
        let model = LibraryModel(defaults: defaults)
        model.open(movie)
        model.restore()
        await model.scan?.value
        #expect(model.selection.current?.url == movie)
        #expect(model.selection.files.count == 2)
        #expect(model.viewing)
        #expect(model.folders.isEmpty)
        let previousReader = model.thumbnails
        model.open(movie)
        await model.scan?.value
        #expect(previousReader !== model.thumbnails)
        model.refresh()
        model.refresh()
        await model.scan?.value
        #expect(model.selection.current?.url == movie)
        #expect(model.viewing)
        model.move(-1)
        #expect(model.selection.current?.url == image)
        try FileManager.default.removeItem(at: image)
        model.refresh()
        await model.scan?.value
        #expect(model.selection.current?.url == movie)
        model.open(root.appendingPathComponent("note.txt"))
        #expect(model.errorMessage != nil)
        #expect(model.selection.current?.url == movie)
    }

    @Test func refreshKeepsExternalItemWhenFolderIsUnavailable() async throws {
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let direct = root.appendingPathComponent("shared.jpg")
        let model = LibraryModel(defaults: defaults)
        model.open(direct)
        await model.scan?.value
        #expect(model.folderError != nil)
        model.refresh()
        await model.scan?.value
        #expect(model.selection.current?.url == direct)
        #expect(model.viewing)
    }

    @Test func arrowsMoveByGridRowAndByOneInViewer() async throws {
        let defaults = try #require(UserDefaults(suiteName: suite))
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: root)
        }
        for index in 1...7 {
            try Data().write(to: root.appendingPathComponent("\(index).jpg"))
        }
        let model = LibraryModel(defaults: defaults)
        model.add([root])
        await model.scan?.value
        model.gridColumns = 3
        #expect(model.handleKey(125))
        #expect(model.selection.index == 3)
        #expect(model.handleKey(36))
        #expect(model.viewing)
        model.scale(by: 2)
        #expect(model.handleKey(126))
        #expect(model.selection.index == 2)
        #expect(model.zoom == 1)
        #expect(model.handleKey(124))
        #expect(model.selection.index == 3)
        #expect(model.handleKey(123))
        #expect(model.selection.index == 2)
        #expect(model.handleKey(53))
        #expect(!model.viewing)
        #expect(!model.handleKey(0))
    }
}
