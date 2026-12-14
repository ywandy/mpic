import Foundation
import Testing
import MPicCore

struct CoreTests {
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
