import Foundation
import MPicCore
import Testing
@testable import MPicMac

struct GridTests {
    private let files = (0..<5).compactMap { index in
        MediaFile(url: URL(fileURLWithPath: "/gallery/\(index).jpg", isDirectory: false))
    }

    @Test func shortestColumnAndNearestCenter() {
        let aspects = [files[0].url: 0.5]
        #expect(GalleryGrid.verticalIndex(from: 1, down: true, files: files, columns: 2, aspects: aspects) == 2)
        #expect(GalleryGrid.verticalIndex(from: 2, down: false, files: files, columns: 2, aspects: aspects) == 1)
        #expect(GalleryGrid.verticalIndex(from: 2, down: true, files: files, columns: 2, aspects: aspects) == 3)
        #expect(GalleryGrid.verticalIndex(from: 0, down: true, files: files, columns: 2, aspects: aspects) == 2)
    }

    @Test func incompleteRowAndBoundaries() {
        let aspects = [files[0].url: Double.nan, files[1].url: 0]
        #expect(GalleryGrid.verticalIndex(from: 2, down: true, files: files, columns: 3, aspects: aspects) == 4)
        #expect(GalleryGrid.verticalIndex(from: 4, down: false, files: files, columns: 3, aspects: aspects) == 1)
        #expect(GalleryGrid.verticalIndex(from: 0, down: false, files: files, columns: 3, aspects: aspects) == 0)
        #expect(GalleryGrid.verticalIndex(from: 4, down: true, files: files, columns: 3, aspects: aspects) == 4)
        #expect(GalleryGrid.verticalIndex(from: 0, down: true, files: [], columns: 0, aspects: [:]) == 0)
    }
}
