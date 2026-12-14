import Foundation
import MPicCore
import Testing
import UniformTypeIdentifiers
@testable import MPicMac

struct IntegrationTests {
    @Test func finderAssociationsMatchSupportedTypes() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("Resources/Info.plist"))
        let plist = try #require(try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
        let types = try #require(plist["CFBundleDocumentTypes"] as? [[String: Any]])
        #expect(types.allSatisfy { $0["CFBundleTypeRole"] as? String == "Viewer" && $0["LSHandlerRank"] as? String == "Alternate" })
        let declared = Set(types.flatMap { $0["LSItemContentTypes"] as? [String] ?? [] })
        let expected = try (MediaKind.images + MediaKind.videos).map { suffix in
            try #require(UTType(filenameExtension: suffix)).identifier
        }
        #expect(declared == Set(expected))
        #expect(Set(FileAssociations.formats.map(\.identifier)) == declared)
        for type in FileAssociations.formats {
            for suffix in type.tags[.filenameExtension] ?? [] {
                #expect(MediaKind(extension: suffix) != nil, "Missing alias .\(suffix)")
            }
        }
    }

    @MainActor @Test func requestsOnlyChosenFormatAndReportsCancellation() async {
        var requests: [UTType] = []
        let settings = FileAssociations { _, type in
            requests.append(type)
            throw CocoaError(.userCancelled)
        }
        #expect(requests.isEmpty)
        await settings.apply(.png)
        #expect(requests == [.png])
        #expect(settings.message == "已取消更改。")
    }
}
