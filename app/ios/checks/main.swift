import Foundation

// Checks the parts of the widget code that don't need a phone: ticking a step in
// the snapshot, and the inbox. Run on a Mac from the app folder (CI does):
//   swiftc ios/App/UnstuckWidgets/WidgetData.swift ios/App/UnstuckWidgets/Inbox.swift ios/checks/main.swift -o /tmp/widget-checks && /tmp/widget-checks

var failed = 0
func check(_ ok: Bool, _ what: String) {
    print(ok ? "ok    \(what)" : "FAIL  \(what)")
    if !ok { failed += 1 }
}

let json = """
{"v":1,"updated":5,"focus":{"id":"a","title":"Taxes","next":"one","done":2,"total":6,"rest":["two","three"]},
 "now":[{"id":"a","title":"Taxes","next":"one","done":2,"total":6,"rest":["two","three"]},{"id":"b","title":"Bins","next":null,"done":0,"total":0,"rest":[]}],
 "nowCount":2,"timer":null}
"""
let data = try! JSONDecoder().decode(WidgetData.self, from: Data(json.utf8))

let once = data.ticking(task: "a", step: "one")
check(once?.focus?.next == "two" && once?.focus?.done == 3 && once?.focus?.rest == ["three"], "a tick moves on to the next step")
check(once?.now.first?.next == "two" && once?.now.last?.title == "Bins", "the same task moves in the Now list, others stay")
check(data.ticking(task: "a", step: "two") == nil, "a step that isn't next is refused, so a double tap counts once")
check(data.ticking(task: "zzz", step: "one") == nil, "an unknown task is refused")
let last = once?.ticking(task: "a", step: "two")?.ticking(task: "a", step: "three")
check(last?.focus?.next == nil && last?.focus?.hasMore == true, "steps past the snapshot are known to exist")

let old = """
{"v":1,"updated":5,"focus":{"id":"a","title":"Taxes","next":"one","done":0,"total":1},"now":[],"nowCount":0,"timer":null}
"""
let before = try! JSONDecoder().decode(WidgetData.self, from: Data(old.utf8))
check(before.ticking(task: "a", step: "one")?.focus?.done == 1, "a snapshot from an older version still works")

let timer = WidgetData.Timer(state: "running", endsAt: 0, left: 0, total: -5)
check(timer.span.lowerBound <= timer.span.upperBound, "a broken timer can't run backwards, which would crash the widget")

let suite = "lilypip.checks.\(UUID().uuidString)"
let store = UserDefaults(suiteName: suite)!
Inbox.add(["op": "tick", "task": "a", "step": "later"], to: store, at: Date(timeIntervalSince1970: 200))
Inbox.add(["op": "add", "text": "first"], to: store, at: Date(timeIntervalSince1970: 100))
let notes = Inbox.take(from: store)
check(notes.count == 2 && notes[0]["text"] as? String == "first" && notes[0]["at"] as? Double == 100_000, "notes come back oldest first, with their time")
check(Inbox.take(from: store).isEmpty, "reading empties the inbox")
let kept = (0..<60).filter { Inbox.add(["op": "start", "n": $0], to: store) }
check(kept.count == Inbox.maxNotes, "a note that doesn't fit is reported, not lost in silence")
check(Inbox.take(from: store).count == Inbox.maxNotes, "the inbox stops growing at its limit")
let huge = Inbox.add(["op": "add", "text": String(repeating: "x", count: Inbox.maxBytes)], to: store)
check(!huge && Inbox.take(from: store).isEmpty, "an oversized note is refused")
store.removePersistentDomain(forName: suite)

exit(failed == 0 ? 0 : 1)
