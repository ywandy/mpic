import AppKit
import AVFoundation

extension LibraryModel {
    func chooseFile() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = FileAssociations.formats
        panel.prompt = "打开"
        if panel.runModal() == .OK, let url = panel.url { open(url) }
    }

    func chooseFolders() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "添加到图库"
        if panel.runModal() == .OK { add(panel.urls) }
    }

    func handleKey(_ code: UInt16) -> Bool {
        guard selection.current != nil else { return false }
        switch code {
        case 123: move(-1)
        case 124: move(1)
        case 125: move(viewing ? 1 : gridColumns)
        case 126: move(viewing ? -1 : -gridColumns)
        case 53 where viewing: viewing = false
        case 36, 76: show(selection.index)
        case 49 where !viewing: show(selection.index)
        case 49 where player != nil:
            if player?.timeControlStatus == .paused { player?.play() } else { player?.pause() }
        case 24, 69: scale(by: 1.25)
        case 27, 78: scale(by: 0.8)
        default: return false
        }
        return true
    }
}
