import AppKit
import SwiftUI

@main @MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = LibraryModel()
    private var window: MainWindow?

    static func main() {
        let application = NSApplication.shared
        let delegate = AppDelegate()
        application.setActivationPolicy(.regular)
        application.delegate = delegate
        withExtendedLifetime(delegate) { application.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()
        let window = MainWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 740),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.model = model
        window.title = "mpic"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = true
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.minSize = NSSize(width: 800, height: 520)
        let hosting = NSHostingView(rootView: RootView(model: model))
        hosting.safeAreaRegions = []
        window.contentView = hosting
        window.center()
        window.setFrameAutosaveName("mpic.main")
        self.window = window
        model.restore()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func application(_ sender: NSApplication, open urls: [URL]) {
        model.openFiles(urls)
        window?.makeKeyAndOrderFront(nil)
    }

    func applicationWillResignActive(_ notification: Notification) { model.peeking = false }

    func applicationWillTerminate(_ notification: Notification) {
        model.rememberPosition()
        model.discardClipboard()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    private func makeMenu() -> NSMenu {
        let bar = NSMenu()
        func section(_ title: String) -> NSMenu {
            let menu = NSMenu(title: title)
            bar.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = menu
            return menu
        }
        let app = section("mpic")
        app.addItem(withTitle: "关于 mpic", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(withTitle: "设置与默认打开方式…", action: #selector(settings), keyEquivalent: ",")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 mpic", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 mpic", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = section("文件")
        file.addItem(withTitle: "打开文件…", action: #selector(openFile), keyEquivalent: "o")
        file.addItem(withTitle: "添加文件夹…", action: #selector(addFolder), keyEquivalent: "O")
        file.addItem(withTitle: "刷新目录", action: #selector(refresh), keyEquivalent: "r")
        file.addItem(withTitle: "导出副本…", action: #selector(exportFiles), keyEquivalent: "e")
        file.addItem(.separator())
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = section("编辑")
        edit.addItem(withTitle: "撤销", action: #selector(MainWindow.undo(_:)), keyEquivalent: "z")
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "复制路径", action: #selector(copyPath), keyEquivalent: "C")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        edit.addItem(withTitle: "查找文件名", action: #selector(search), keyEquivalent: "f")
        let view = section("显示")
        view.addItem(withTitle: "返回图库", action: #selector(gallery), keyEquivalent: "1")
        view.addItem(withTitle: "显示或隐藏信息", action: #selector(inspect), keyEquivalent: "i")
        view.addItem(.separator())
        view.addItem(withTitle: "放大", action: #selector(zoomIn), keyEquivalent: "=")
        view.addItem(withTitle: "缩小", action: #selector(zoomOut), keyEquivalent: "-")
        view.addItem(withTitle: "适合窗口", action: #selector(fit), keyEquivalent: "0")
        view.addItem(withTitle: "原始像素 100%", action: #selector(actualSize), keyEquivalent: "2")
        view.addItem(withTitle: "切换沉浸模式", action: #selector(immersion), keyEquivalent: "")
        view.addItem(withTitle: "显示或隐藏侧栏", action: #selector(sidebar), keyEquivalent: "s").keyEquivalentModifierMask = [.control, .command]
        view.addItem(withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]
        let windows = section("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        NSApp.windowsMenu = windows
        return bar
    }

    @objc private func settings() { model.settingsVisible = true }
    @objc private func openFile() { model.chooseFile() }
    @objc private func addFolder() { model.chooseFolders() }
    @objc private func refresh() { model.refresh() }
    @objc private func gallery() { model.leaveViewer() }
    @objc private func search() {
        model.leaveViewer()
        model.focusSearch = true
    }
    @objc private func exportFiles() { if !model.actionFiles.isEmpty { model.exportVisible = true } }
    @objc private func copyPath() { model.copySelection(pathsOnly: true) }
    @objc private func actualSize() { if model.viewing { model.actualSize = true } }
    @objc private func immersion() { if model.viewing { model.immersive.toggle() } }
    @objc private func sidebar() { model.sidebarVisible.toggle() }
    @objc private func inspect() {
        guard model.selection.current != nil else { return }
        model.immersive = false
        if model.viewing { model.inspecting.toggle() }
        else { model.show(model.selection.index); model.inspecting = true }
    }
    @objc private func zoomIn() { model.scale(by: 1.25) }
    @objc private func zoomOut() { model.scale(by: 0.8) }
    @objc private func fit() { model.fit() }
}

private final class MainWindow: NSWindow {
    weak var model: LibraryModel?

    @objc func copy(_ sender: Any?) { model?.copySelection() }
    @objc func paste(_ sender: Any?) { model?.paste() }
    @objc func undo(_ sender: Any?) { model?.undoMark() }
    override func selectAll(_ sender: Any?) { model?.selectAll() }

    override func resignKey() {
        model?.peeking = false
        super.resignKey()
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyUp && event.keyCode == 6 { model?.peeking = false }
        if event.type == .keyDown, isKeyWindow, attachedSheet == nil, !(firstResponder is NSText),
           event.modifierFlags.intersection([.command, .control, .option]).isEmpty {
            if event.isARepeat && [3, 7, 32, 35, 49, 53].contains(event.keyCode) { return }
            if model?.handleKey(event.keyCode, extending: event.modifierFlags.contains(.shift)) == true { return }
        }
        super.sendEvent(event)
    }
}
