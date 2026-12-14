import MPicCore
import SwiftUI

struct Inspector: View {
    let file: MediaFile
    @State private var info = MediaInfo()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("文件信息").font(.headline)
                Text(file.name).font(.system(size: 14, weight: .medium)).textSelection(.enabled)
                row("格式", file.url.pathExtension.uppercased())
                row("尺寸", info.dimensions)
                row("大小", info.size)
                row("时长", info.duration)
                if file.kind == .image {
                    Divider()
                    Text("拍摄信息").font(.headline)
                    row("相机", info.camera)
                    row("镜头", info.lens)
                    row("时间", info.taken)
                    row("光圈", info.aperture)
                    row("快门", info.shutter)
                    row("ISO", info.iso)
                    row("焦距", info.focalLength)
                    if [info.camera, info.lens, info.taken, info.aperture, info.shutter, info.iso, info.focalLength].allSatisfy({ $0 == nil }) {
                        Text("没有可显示的 EXIF 信息").foregroundStyle(Palette.muted)
                    }
                }
                Divider()
                Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([file.url]) }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(20)
        }
        .background(Palette.panel)
        .task(id: file.id) {
            info = MediaInfo()
            let result = await MediaReader.info(for: file)
            if !Task.isCancelled { info = result }
        }
    }

    @ViewBuilder
    private func row(_ label: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(label).foregroundStyle(Palette.muted).frame(width: 36, alignment: .leading)
                Text(value).monospacedDigit().textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
