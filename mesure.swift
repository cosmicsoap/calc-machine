import Cocoa
import WebKit
// Même montage que tao et wry : vue parente de taille nulle, page dedans, sous la barre de titre.
let app = NSApplication.shared
app.setActivationPolicy(.regular)
final class D: NSObject, WKNavigationDelegate {
  func webView(_ v: WKWebView, didFinish n: WKNavigation!) { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { measure("fenetre") } }
}
let win = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 1200, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
let parent = NSView(frame: .zero)
parent.autoresizingMask = [.width, .height]
let web = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
web.autoresizingMask = [.width, .height]
parent.addSubview(web)
win.contentView = parent
let d = D(); web.navigationDelegate = d
win.makeKeyAndOrderFront(nil); app.activate(ignoringOtherApps: true)
web.loadHTMLString("<!doctype html><body style='margin:0;height:100vh'><script>window.seen=null;addEventListener('mousedown',e=>seen=[e.clientX,e.clientY])</script>", baseURL: nil)
func measure(_ name: String) {
  let h = web.frame.height
  print(name, "cadre", web.frame, "contentLayoutRect", win.contentLayoutRect, "ecart", h - win.contentLayoutRect.height)
  if #available(macOS 26.0, *) { print("obscured", web.obscuredContentInsets) }
  if web.responds(to: Selector(("_topContentInset"))) { print("_topContentInset", web.value(forKey: "_topContentInset") ?? "nil") }
  let y: CGFloat = 400
  for t in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
    win.sendEvent(NSEvent.mouseEvent(with: t, location: NSPoint(x: 300, y: y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: win.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!)
  }
  DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
    web.evaluateJavaScript("JSON.stringify({seen,innerHeight,outerHeight,client:document.documentElement.clientHeight,body:document.body.offsetHeight,screenY})") { r, e in
      print("page", r ?? "nil", e ?? "", "wry annonce y =", h - y)
      exit(0)
    }
  }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("trop long"); exit(1) }
app.run()
