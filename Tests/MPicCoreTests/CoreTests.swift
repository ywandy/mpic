import Foundation
import Testing
import MPicCore

struct CoreTests {
    @Test func rawPairsRequireAUniqueSiblingAndRespectInputOrder() throws {
        let files = ["one/03.NEF", "two/03.jpg", "one/03.jpg", "one/02.jpg", "one/02.arw", "one/02.cr2", "a.mp4"].compactMap {
            MediaFile(url: URL(fileURLWithPath: $0))
        }
        let combined = Catalog.pair(files)
        #expect(combined.map(\.name) == ["03.jpg", "03.jpg", "02.jpg", "02.arw", "02.cr2", "a.mp4"])
        #expect(combined.first?.rawURL == files.first?.url)
        #expect(combined[1].rawURL == nil)
        #expect(Selection(files: combined, selected: files[0].url).current?.url == files[2].url)
        #expect(Catalog.pair(files, excluding: [files[2].url]) == files)
        #expect(Catalog.pair([files[0]]) == [files[0]])
    }

    @Test func recursiveScanIsExplicitAndDoesNotFollowLinks() throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let child = root.appendingPathComponent("album", isDirectory: true)
        try manager.createDirectory(at: child, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: root) }
        try Data().write(to: root.appendingPathComponent("1.jpg"))
        try Data().write(to: child.appendingPathComponent("2.cr3"))
        try manager.createSymbolicLink(at: child.appendingPathComponent("cycle"), withDestinationURL: root)
        #expect(try Catalog.children(of: root) == [child])
        #expect(try Catalog.scan(root).map(\.name) == ["1.jpg"])
        #expect(try Catalog.read(root, recursive: true).files.map(\.name) == ["1.jpg", "2.cr3"])
    }

    @Test func scansDirectMediaInNaturalOrder() throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try manager.createDirectory(at: root.appendingPathComponent("folder.gif"), withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: root) }
        for name in ["10.mp4", "2.JPG", "1.png", ".private.png", "说明.md", "folder.gif/3.JPG"] {
            try Data().write(to: root.appendingPathComponent(name))
        }
        let files = try Catalog.scan(root)
        #expect(files.map(\.name) == ["1.png", "2.JPG", "10.mp4"])
        #expect(files.map(\.kind) == [.image, .image, .video])
        #expect(throws: (any Error).self) { try Catalog.scan(root.appendingPathComponent("missing")) }
    }

    @Test func selectionStartsAtRequestedFileAndStopsAtEdges() throws {
        let urls = ["a.jpg", "b.HEIC", "c.mov", "d.dng"].map { URL(fileURLWithPath: $0) }
        let files = urls.compactMap { MediaFile(url: $0) }
        var selection = Selection(files: files, selected: urls[1])
        #expect(selection.current?.name == "b.HEIC")
        selection.move(by: 1)
        #expect(selection.current?.name == "c.mov")
        selection.move(by: 3)
        #expect(selection.current?.name == "d.dng")
        selection.move(by: -3)
        selection.move(by: -1)
        #expect(selection.index == 0)
        #expect(selection.current?.name == "a.jpg")
    }

    @Test func emptyOrMissingSelectionIsSafe() {
        var empty = Selection()
        empty.move(by: 1)
        #expect(empty.current == nil)
        let files = ["短片.M4V", "a.avif", "a.WEBP", "a.TiFF", "skip.txt"].compactMap {
            MediaFile(url: URL(fileURLWithPath: $0))
        }
        #expect(files.count == 4)
        let missing = Selection(files: files, selected: URL(fileURLWithPath: "gone.jpg"))
        #expect(missing.current?.name == "短片.M4V")
    }
}
