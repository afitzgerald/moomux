import Foundation
import Network
import XCTest

// Runs inside the physical UI-test runner, so localhost is the phone itself.
// No LAN listener, Mac relay, real core, or subprocess.
final class RotationCore {
    let name = "Rotation-" + UUID().uuidString.prefix(8)
    let word = "rotation_paste_47" // one selectable terminal word
    let queue = DispatchQueue(label: "private.rotation.core")
    let listener: NWListener
    private var peers: [NWConnection] = []
    private var attaches = 0, received = Data()
    private var watches = 0, attachRequests = 0, inputBytes = 0
    var refreshCounts: (watches: Int, attaches: Int, inputBytes: Int) {
        queue.sync { (watches, attachRequests, inputBytes) }
    }
    private var unexpected = false
    var receivedFinalMarker: Bool { queue.sync { unexpected || received.count == expected.count } }
    private var expected: Data {
        Data(("k\u{1b}\t\u{1b}[D\u{1b}[B\u{1b}[A\u{1b}[C\u{7f}\u{1b}[1;5A\u{1b}[1;3C"+word+"xk").utf8)
    }
    init() throws {
        let p = NWParameters.tcp
        p.requiredInterfaceType = .loopback
        p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using:p)
    }
    func start() throws -> URL {
        let ready = XCTestExpectation(description:"phone loopback listener")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { c in
            self.peers.append(c); c.start(queue:self.queue); self.request(c, Data())
        }
        listener.start(queue:queue)
        XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:5),.completed)
        let port = try XCTUnwrap(listener.port)
        return URL(string:"moomux://connect?host=127.0.0.1&port=\(port.rawValue)&name=\(name)")!
    }
    func stop() {
        queue.sync { listener.cancel(); for c in peers { c.cancel() }; peers.removeAll() }
    }
    func verify() {
        let matched = queue.sync { attaches == 1 && !unexpected && received == expected }
        XCTAssertTrue(matched,"Expected one AttachExisting and exact ordered fixture bytes")
        if matched {
            print("WIRE attachment=AttachExisting id=0 count=1 bytes=" + expected.map{String(format:"%02x",$0)}.joined())
        }
    }
    private func input(_ c: NWConnection) {
        c.receive(minimumIncompleteLength:1,maximumLength:4096) { data,_,end,err in
            if let data {
                self.inputBytes += data.count
                // Never retain or log unrecognized bytes (including clipboard data).
                if !self.unexpected && self.expected.dropFirst(self.received.count).starts(with:data) {
                    self.received.append(data)
                } else { self.unexpected = true }
            }
            if !end && err == nil { self.input(c) }
        }
    }
    private func request(_ c: NWConnection, _ prefix: Data) {
        c.receive(minimumIncompleteLength:1,maximumLength:8192) { data,_,end,err in
            let line = prefix + (data ?? Data())
            guard line.count <= 8192 else { c.cancel(); return }
            guard let nl = line.firstIndex(of:10) else {
                if !end && err == nil { self.request(c,line) } else { c.cancel() }; return
            }
            guard let r = (try? JSONSerialization.jsonObject(with:line[..<nl])) as? [String:Any],
                  let method = r["method"] as? String else { c.cancel(); return }
            var reply: [String:Any]
            if method == "Attach" || method == "AttachExisting" { self.attachRequests += 1 }
            switch method {
            case "Watch":
                self.watches += 1
                reply = ["sessions":[["id":"0","project":"Fixture","name":self.name]],
                         "views":["0":["state":"needs-input","label":"needs input"]]]
            case "AttachExisting":
                guard (r["args"] as? [String:Any])?["id"] as? String == "0" else { c.cancel(); return }
                self.attaches += 1
                reply = ["result":["ok":true,"attach":"rotation-fixture"]]
            case "Config": reply = ["result":["cfg":["projects":["Fixture":["agent":"claude"]]]]]
            case "Themes": reply = ["result":["themes":[]]]
            case "ResizeAttach","GhosttyConfig": reply = ["result":[:]]
            default: reply = ["err":"Unsupported fixture call"]
            }
            var bytes = (try! JSONSerialization.data(withJSONObject:reply)) + Data([10])
            if method == "AttachExisting" {
                bytes.append(Data(("\u{1b}[2J\u{1b}[H"+self.word+"\u{1b}[1;10H").utf8))
            }
            c.send(content:bytes,completion:.contentProcessed { _ in
                if method == "AttachExisting" { self.input(c) }
                else if method != "Watch" { c.cancel() }
            })
        }
    }
}
