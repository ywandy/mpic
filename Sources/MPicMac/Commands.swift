import AppKit
import AVFoundation

extension LibraryModel {
    func chooseFile() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = FileAssociations.formats
        panel.allowsMultipleSelection = true
        panel.prompt = "打开"
        if panel.runModal() == .OK { openFiles(panel.urls) }
    }

    func chooseFolders() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "添加到图库"
        if panel.runModal() == .OK { add(panel.urls) }
    }

    func handleKey(_ code: UInt16, extending: Bool = false) -> Bool {
        guard selection.current != nil else { return false }
        if !viewing, [123, 124, 125, 126].contains(code) {
            let next: Int
            if waterfall && (code == 125 || code == 126) {
                next = GalleryGrid.verticalIndex(from: selection.index, down: code == 125, files: selection.files,
                                                 columns: gridColumns, aspects: aspects)
            } else {
                let offset = code == 123 ? -1 : code == 124 ? 1 : code == 125 ? gridColumns : -gridColumns
                next = min(selection.files.count - 1, max(0, selection.index + offset))
            }
            select(next, extending: extending, toggling: false)
            return true
        }
        if extending { return false }
        switch code {
        case 123, 126: move(-1)
        case 124, 125: move(1)
        case 53 where immersive: immersive = false
        case 53 where viewing: leaveViewer()
        case 53: clearSelection()
        case 49 where player != nil:
            if player?.timeControlStatus == .paused { player?.play() } else { player?.pause() }
        case 36, 76, 49:
            guard !viewing else { return false }
            openSelected()
        case 3 where viewing: immersive.toggle()
        case 6 where viewing: peeking = true
        case 35: mark(.favorite)
        case 7: mark(.rejected)
        case 32: mark(.none)
        case 18...23, 29:
            guard let stars = [18: 1, 19: 2, 20: 3, 21: 4, 23: 5, 29: 0][Int(code)] else { return false }
            rate(stars)
        case 24, 69: scale(by: 1.25)
        case 27, 78: scale(by: 0.8)
        default: return false
        }
        return true
    }
}
