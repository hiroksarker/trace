// The Mac app: a window for Trace, and the start and stop of the engine that runs it on this Mac
// (services/internal/desktop). It can also open a Trace that already runs somewhere else.
import AppKit
import WebKit

let support = ProcessInfo.processInfo.environment["TRACE_DATA_DIR"].map { URL(fileURLWithPath: $0) }
    ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Trace")

/// Where Trace runs: "local" for this Mac, or the address of another one. Nil until the person has chosen.
var place: String? {
    get { ProcessInfo.processInfo.environment["TRACE_PLACE"] ?? UserDefaults.standard.string(forKey: "place") }
    set { UserDefaults.standard.set(newValue, forKey: "place") }
}

/// Runs trace-engine and says when Trace can be opened, or why it can't.
final class Engine {
    private var process: Process?
    private var lifeline: Pipe? // the engine stops when this closes, so it never outlives the app
    private var error = ""
    var onReady: (URL) -> Void = { _ in }
    var onStop: (String) -> Void = { _ in }

    func start() {
        let p = Process(), out = Pipe(), life = Pipe()
        p.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/trace-engine")
        p.arguments = ["-resources", Bundle.main.resourcePath!, "-data", support.path]
        p.standardInput = life
        p.standardOutput = out
        do {
            try FileManager.default.createDirectory(at: support.appendingPathComponent("logs"), withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
            let log = support.appendingPathComponent("logs/engine.log")
            FileManager.default.createFile(atPath: log.path, contents: nil, attributes: [.posixPermissions: 0o600])
            p.standardError = try FileHandle(forWritingTo: log)
        } catch {
            return onStop(error.localizedDescription)
        }
        var rest = ""
        out.fileHandleForReading.readabilityHandler = { [weak self] file in
            let data = file.availableData
            if data.isEmpty { file.readabilityHandler = nil; return }
            let text = String(decoding: data, as: UTF8.self)
            DispatchQueue.main.async {
                rest += text
                while let end = rest.firstIndex(of: "\n") {
                    self?.heard(String(rest[..<end]))
                    rest = String(rest[rest.index(after: end)...])
                }
            }
        }
        p.terminationHandler = { [weak self] ended in
            // A moment later, so the last line it wrote has been read.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                guard let self, self.process === ended else { return }
                self.process = nil
                self.onStop(self.error.isEmpty ? "Trace stopped unexpectedly." : self.error)
            }
        }
        error = ""
        do { try p.run() } catch { return onStop(error.localizedDescription) }
        process = p
        lifeline = life
    }

    private func heard(_ line: String) {
        if line.hasPrefix("READY "), let url = URL(string: String(line.dropFirst(6))) { onReady(url) }
        if line.hasPrefix("ERROR ") { error = String(line.dropFirst(6)) }
    }

    var isRunning: Bool { process != nil }

    /// Stops the engine and calls done once the database is saved and closed.
    func stop(_ done: @escaping () -> Void) {
        guard let p = process else { return done() }
        process = nil
        p.terminationHandler = { _ in DispatchQueue.main.async(execute: done) }
        if p.isRunning { p.terminate() } else { p.terminationHandler = nil; done() }
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
    private let engine = Engine()
    private var window: NSWindow!
    private var web: WKWebView!
    private var home: URL?
    private var extraWindows: [NSWindow] = []
    private var titleWatch: NSKeyValueObservation?
    private let status = NSStackView()
    private let spinner = NSProgressIndicator()
    private let headline = NSTextField(labelWithString: "")
    private let detail = NSTextField(wrappingLabelWithString: "")
    private let buttons = NSStackView()

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.mainMenu = menu()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Trace"
        window.minSize = NSSize(width: 480, height: 400)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.center()
        window.setFrameAutosaveName("Trace")

        web = webView(WKWebViewConfiguration())
        titleWatch = web.observe(\.title) { [weak self] web, _ in
            self?.window.title = web.title.flatMap { $0.isEmpty ? nil : $0 } ?? "Trace"
        }
        let content = NSView()
        window.contentView = content
        fill(content, with: web)
        buildStatus(in: content)

        engine.onReady = { [weak self] url in self?.open(url) }
        engine.onStop = { [weak self] why in
            self?.show("Trace could not run", why, [("Try Again", #selector(App.begin)), ("Show Logs", #selector(App.showLogs))])
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if place == nil { choosePlace() } else { begin() }
    }

    // MARK: Starting

    @objc private func begin() {
        guard let place else { return choosePlace() }
        if place == "local" {
            show("Starting Trace…", "The first start takes a little longer.", [], busy: true)
            engine.start()
        } else if let url = URL(string: place) {
            open(url)
        }
    }

    private func open(_ url: URL) {
        home = url
        show("Opening Trace…", url.absoluteString, [], busy: true)
        web.load(URLRequest(url: url))
    }

    /// Asks where Trace runs. On the first start there is no way around it but to quit.
    @objc private func choosePlace() {
        let first = place == nil
        let ask = NSAlert()
        ask.messageText = "Where should Trace run?"
        ask.informativeText = "On this Mac: a Trace of your own, with everything stored on this computer.\n\n"
            + "Or open a Trace that already runs, on this Mac in Docker or on your team's server, at this address:"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = place.flatMap { $0 == "local" ? nil : $0 } ?? "http://localhost:8080"
        field.setAccessibilityLabel("Address of the Trace to open")
        ask.accessoryView = field
        ask.addButton(withTitle: "Run on This Mac")
        ask.addButton(withTitle: "Open This Address")
        ask.addButton(withTitle: first ? "Quit" : "Cancel").keyEquivalent = "\u{1b}"

        let answer = ask.runModal()
        if answer == .alertThirdButtonReturn {
            if first { NSApp.terminate(nil) }
            return
        }
        var next = "local"
        if answer == .alertSecondButtonReturn {
            guard let url = address(field.stringValue) else {
                let wrong = NSAlert()
                wrong.messageText = "That is not a web address"
                wrong.informativeText = "It looks like http://localhost:8080 or https://trace.example.com."
                wrong.runModal()
                return choosePlace()
            }
            next = url.absoluteString
        }
        if next == place { return }
        place = next
        engine.stop { [weak self] in self?.begin() }
    }

    private func address(_ typed: String) -> URL? {
        var text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.contains("://") {
            text = (text.hasPrefix("localhost") || text.hasPrefix("127.") ? "http://" : "https://") + text
        }
        guard let url = URL(string: text), ["http", "https"].contains(url.scheme), url.host?.isEmpty == false else { return nil }
        return url
    }

    // MARK: The screen shown while Trace isn't

    private func buildStatus(in content: NSView) {
        spinner.style = .spinning
        headline.font = .systemFont(ofSize: 20, weight: .semibold)
        detail.textColor = .secondaryLabelColor
        detail.alignment = .center
        detail.isSelectable = true
        detail.widthAnchor.constraint(lessThanOrEqualToConstant: 480).isActive = true
        status.orientation = .vertical
        status.spacing = 14
        [spinner, headline, detail, buttons].forEach(status.addArrangedSubview)
        status.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(status)
        NSLayoutConstraint.activate([
            status.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: content.centerYAnchor),
        ])
    }

    private func show(_ title: String, _ text: String, _ actions: [(String, Selector)], busy: Bool = false) {
        web.isHidden = true
        status.isHidden = false
        headline.stringValue = title
        detail.stringValue = text
        spinner.isHidden = !busy
        if busy { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
        buttons.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for (name, action) in actions { buttons.addArrangedSubview(NSButton(title: name, target: self, action: action)) }
    }

    private func fill(_ parent: NSView, with view: NSView) {
        view.frame = parent.bounds
        view.autoresizingMask = [.width, .height]
        parent.addSubview(view)
    }

    private func webView(_ configuration: WKWebViewConfiguration) -> WKWebView {
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.uiDelegate = self
        view.navigationDelegate = self
        view.allowsBackForwardNavigationGestures = true
        return view
    }

    // MARK: Pages

    private func isOurs(_ url: URL) -> Bool {
        url.scheme == "blob" || url.scheme == "about" || (url.scheme == home?.scheme && url.host == home?.host && url.port == home?.port)
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        // A link to another site opens in the browser. Being sent to one is a company sign-in page, and stays here.
        if action.navigationType == .linkActivated, let url = action.request.url, !isOurs(url) {
            openOutside(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        guard view === web else { return }
        status.isHidden = true
        web.isHidden = false
        window.makeFirstResponder(web)
    }

    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        // Stopped by a newer page or turned into a download.
        if e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        guard view === web else { return }
        show("Trace did not answer", "\(home?.absoluteString ?? ""): \(e.localizedDescription)",
             [("Try Again", #selector(retry)), ("Change Address…", #selector(choosePlace))])
    }

    @objc private func retry() { if let home { open(home) } else { begin() } }

    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

    /// A new tab: a page of Trace gets a window, anything else goes to the browser.
    func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, !url.absoluteString.isEmpty, !isOurs(url) {
            openOutside(url)
            return nil
        }
        let page = webView(configuration)
        let extra = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 720),
                             styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        extra.title = "Trace"
        extra.isReleasedWhenClosed = false
        extra.contentView = page
        extra.delegate = self
        extra.center()
        extra.makeKeyAndOrderFront(nil)
        extraWindows.append(extra)
        return page
    }

    func webViewDidClose(_ view: WKWebView) { if view !== web { view.window?.close() } }

    func windowWillClose(_ note: Notification) { extraWindows.removeAll { $0 === note.object as? NSWindow } }

    private func openOutside(_ url: URL) {
        // Only kinds that are safe to hand on: a page must not start other programs.
        if ["http", "https", "mailto"].contains(url.scheme?.lowercased()) { NSWorkspace.shared.open(url) }
    }

    // MARK: Questions, files and downloads

    func webView(_ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.runModal()
        completionHandler()
    }

    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Cancel")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ view: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert(), field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        a.messageText = prompt
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Cancel")
        a.window.initialFirstResponder = field
        completionHandler(a.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
    }

    func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }

    /// Trace's own pages may ask for the microphone, for voice typing. macOS asks the person the first time.
    func webView(_ view: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let ours = origin.protocol == home?.scheme && origin.host == home?.host && (origin.port == 0 ? nil : origin.port) == home?.port
        decisionHandler(ours && type == .microphone ? .grant : .deny)
    }

    func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ view: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        guard panel.runModal() == .OK, let url = panel.url else { return completionHandler(nil) }
        try? FileManager.default.removeItem(at: url) // the panel has asked about replacing it
        completionHandler(url)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        NSAlert(error: error).runModal()
    }

    // MARK: Menu

    @objc private func reload() { if status.isHidden { web.reload() } else { retry() } }
    @objc private func zoomIn() { web.pageZoom = min(web.pageZoom + 0.1, 3) }
    @objc private func zoomOut() { web.pageZoom = max(web.pageZoom - 0.1, 0.5) }
    @objc private func zoomReset() { web.pageZoom = 1 }
    @objc private func openInBrowser() { if let home { NSWorkspace.shared.open(home) } }
    @objc private func showData() { NSWorkspace.shared.activateFileViewerSelecting([support]) }
    @objc private func showLogs() { NSWorkspace.shared.open(support.appendingPathComponent("logs")) }
    @objc private func showWindow() { window.makeKeyAndOrderFront(nil) }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let menu = NSMenu(title: title), holder = NSMenuItem()
            items.forEach(menu.addItem)
            holder.submenu = menu
            bar.addItem(holder)
            return menu
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ flags: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = flags
            return i
        }
        _ = add("Trace", [
            item("About Trace", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
            item("Where Trace Runs…", #selector(choosePlace)), item("Show Data in Finder", #selector(showData)), item("Show Logs", #selector(showLogs)), .separator(),
            item("Hide Trace", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(),
            item("Quit Trace", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = add("Edit", [
            item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Paste and Match Style", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        _ = add("View", [
            item("Reload", #selector(reload), "r"), .separator(),
            item("Actual Size", #selector(zoomReset), "0"), item("Zoom In", #selector(zoomIn), "+"), item("Zoom Out", #selector(zoomOut), "-"), .separator(),
            item("Open in Browser", #selector(openInBrowser)),
        ])
        NSApp.windowsMenu = add("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Close", #selector(NSWindow.performClose(_:)), "w"), .separator(),
            item("Main Window", #selector(showWindow), "1", [.command, .option]),
        ])
        return bar
    }

    // MARK: Closing and quitting

    // Trace goes on in the background with its window closed, so syncs and reminders do too.
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows visible: Bool) -> Bool {
        if !visible { showWindow() }
        return true
    }

    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        if !engine.isRunning { return .terminateNow }
        engine.stop { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
