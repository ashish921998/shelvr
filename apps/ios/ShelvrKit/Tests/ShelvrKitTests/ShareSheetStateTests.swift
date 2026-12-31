import Foundation
import Synchronization
import Testing
@testable import ShelvrInbox

private let operationID = "share:9D0E3013-8D29-4666-B899-863BCDF1C61A"

struct ShareSheetStateTests {
  private let checking = ShareSheetState.checking(operationID: operationID)
  private let keys = Copy(locale: "en", messages: [:])

  private func result(_ json: String) throws -> ShareResult {
    try JSONDecoder().decode(ShareResult.self, from: Data(json.utf8))
  }

  private func preview() throws -> ShareSheetState {
    checking.received(try result(#"{"status":"processing","previewNames":["Park"]}"#))
  }

  @Test func failedReadDiscardsPreviewsAndNeverBecomesSuccess() throws {
    let state = try preview().received(result(#"{"status":"failed","places":["Park"]}"#))
    guard case .failed = state else { Issue.record("Expected a failed read"); return }
    #expect(state.title(keys) == "homePlaces.reviewFailed")
    #expect(state.detail(keys, pinsChecked: false) == "share.readFailedHelp")
    #expect(state.action == .done)
    #expect(state.pollingID == nil)
    #expect(state.result == nil)
    #expect(!state.autoCloses(voiceOver: false))
    #expect(state.atDeadline.title(keys) == "homePlaces.reviewFailed")
  }

  @Test func processingAtDeadlineStaysPendingWithOrWithoutPreviews() throws {
    for progress in [try preview(), checking.received(try result(#"{"status":"processing"}"#))] {
      #expect(progress.pollingID == operationID)
      #expect(progress.action == .done)
      #expect(progress.title(keys) == "capture.linkSaved")
      let state = progress.atDeadline
      guard case .pending = state else { Issue.record("Expected pending"); return }
      #expect(state.title(keys) == "capture.linkSaved")
      #expect(state.action == .checkAgain(operationID))
      #expect(state.pollingID == nil)
      #expect(state.result == nil)
      #expect(!state.autoCloses(voiceOver: false))
    }
  }

  @Test func lostOrUnrecognizedProgressDoesNotPromiseProcessing() throws {
    let states = [checking.received(nil), try preview().received(nil), checking.atDeadline,
      checking.received(try result(#"{"status":"new_status"}"#))]
    for state in states {
      guard case .unknown = state else { Issue.record("Expected unknown progress"); return }
      #expect(state.atDeadline.title(keys) == "share.statusUnknown")
      #expect(state.detail(keys, pinsChecked: false) == "share.savedLinkHelp")
      #expect(state.action == .checkAgain(operationID))
      #expect(state.pollingID == nil)
      #expect(state.result == nil)
      #expect(!state.autoCloses(voiceOver: false))
    }
  }

  @Test func onlyReadyWithoutPlacesIsEmpty() throws {
    let state = try preview().received(result(#"{"status":"ready","places":[]}"#))
    guard case .empty = state else { Issue.record("Expected no places"); return }
    #expect(state.title(keys) == "homePlaces.noPlaceNone")
    #expect(state.detail(keys, pinsChecked: false) == "share.savedNoPlaces")
    #expect(state.action == .done)
    #expect(!state.autoCloses(voiceOver: false))
  }

  @Test func confirmedPlacesReplacePreviewsAndRespectDismissalRules() throws {
    let progress = try preview()
    #expect(progress.result?.skeletonCount == 2)
    let found = try progress.received(result(#"{"status":"ready","places":["Garden","Museum"]}"#))
    #expect(found.atDeadline.result?.spots.map(\.name) == ["Garden", "Museum"])
    #expect(found.title(keys) == "spots.count")
    #expect(found.autoCloses(voiceOver: false))
    #expect(!found.autoCloses(voiceOver: true))
    #expect(found.pollingID == nil)
    #expect(found.action == .done)
    let more = try checking.received(result(#"{"status":"ready","places":["A","B","C","D"]}"#))
    #expect(more.result?.hiddenCount == 1)
    #expect(!more.autoCloses(voiceOver: false))
  }

  @Test func aSkippedPartialSaveOffersRetry() throws {
    let partial = checking.received(try result(#"{"status":"ready","places":[],"partial":true,"placesSkipped":true}"#))
    guard case .failed = partial else { Issue.record("Expected an incomplete read"); return }
    #expect(partial.detail(keys, pinsChecked: false) == "share.readFailedHelp")
    let whole = checking.received(try result(#"{"status":"ready","places":[],"placesSkipped":true}"#))
    guard case .skipped = whole else { Issue.record("Expected skipped places"); return }
  }

  @Test func partialResultsAdviseRetry() throws {
    for progress in [checking, try preview()] {
      let none = progress.received(try result(#"{"status":"ready","places":[],"partial":true}"#))
      guard case .failed = none else { Issue.record("Expected an incomplete read"); return }
      #expect(none.title(keys) == "homePlaces.reviewFailed")
      #expect(none.detail(keys, pinsChecked: false) == "share.readFailedHelp")
      #expect(!none.autoCloses(voiceOver: false))
      let some = progress.received(try result(#"{"status":"ready","places":["Park"],"partial":true}"#))
      guard case .found = some else { Issue.record("Expected found places"); return }
      #expect(some.detail(keys, pinsChecked: false) == "share.partialFound share.readFailedHelp")
      #expect(!some.autoCloses(voiceOver: false))
    }
  }

  @Test func partialReadWithoutPlacesNeverClaimsNoPlaces() throws {
    for progress in [checking, try preview()] {
      let state = progress.received(try result(#"{"status":"ready","places":[],"partial":true}"#))
      guard case .failed = state else { Issue.record("Expected an incomplete read"); return }
      #expect(state.title(keys) == "homePlaces.reviewFailed")
      #expect(state.detail(keys, pinsChecked: false) == "share.readFailedHelp")
      #expect(state.action == .done)
      #expect(state.pollingID == nil)
      #expect(state.result == nil)
      #expect(!state.autoCloses(voiceOver: false))
      #expect(state.atDeadline.title(keys) == "homePlaces.reviewFailed")
    }
  }

  @Test func partialReadWithPlacesShowsThemButStaysOpen() throws {
    let state = try preview().received(result(#"{"status":"ready","places":["Garden"],"partial":true}"#))
    guard case .found(let found) = state else { Issue.record("Expected places"); return }
    #expect(found.spots.map(\.name) == ["Garden"])
    #expect(found.partial)
    #expect(state.title(keys) == "spots.count")
    #expect(state.detail(keys, pinsChecked: false) == "share.partialFound share.readFailedHelp")
    #expect(!state.autoCloses(voiceOver: false))
    #expect(!state.autoCloses(voiceOver: true))
  }

  @Test(arguments: [
    #"{"status":"ready","places":[]}"#, #"{"status":"ready","places":[],"partial":false}"#,
  ])
  func responsesWithoutPartialKeepTheirOldMeaning(json: String) throws {
    let state = checking.received(try result(json))
    guard case .empty = state else { Issue.record("Expected no places"); return }
    let found = checking.received(try result(#"{"status":"ready","places":["Garden"]}"#))
    #expect(found.result?.partial == false)
    #expect(found.detail(keys, pinsChecked: false) == nil)
    #expect(found.autoCloses(voiceOver: false))
  }

  @Test(arguments: [
    #"{"status":"ready","places":[],"placesSkipped":true}"#,
  ])
  func skippedPlacesNeverClaimNoPlacesOrOfferRetry(json: String) throws {
    for progress in [checking, try preview()] {
      let state = progress.received(try result(json))
      guard case .skipped = state else { Issue.record("Expected skipped places"); return }
      #expect(state.title(keys) == "share.success")
      #expect(state.detail(keys, pinsChecked: false) == "share.placesSkipped")
      #expect(state.action == .done)
      #expect(state.pollingID == nil)
      #expect(state.result == nil)
      #expect(!state.autoCloses(voiceOver: false))
      #expect(state.atDeadline.title(keys) == "share.success")
    }
  }

  @Test func onlyAReadySaveCanSkipPlaces() throws {
    #expect(!(try result(#"{"status":"processing","placesSkipped":true}"#)).placesSkipped)
    #expect(!(try result(#"{"status":"failed","placesSkipped":true}"#)).placesSkipped)
    #expect(try result(#"{"status":"ready","places":[]}"#).placesSkipped == false)
  }

  @Test func onlyAReadySaveCanBePartial() throws {
    let processing = try result(#"{"status":"processing","previewNames":["Park"],"partial":true}"#)
    #expect(!processing.partial)
    #expect(checking.received(processing).pollingID == operationID)
    #expect(!(try result(#"{"status":"failed","partial":true}"#)).partial)
  }

  @Test func onlyLocalInputFailureCanReadTheAttachmentAgain() {
    #expect(ShareSheetState.reading.action == nil)
    #expect(ShareSheetState.sending.action == nil)
    #expect(ShareSheetState.inputFailed.action == .retryInput)
    #expect(ShareSheetState.confirm(signedIn: true).action == .publish)
    #expect(ShareSheetState.queued(signedIn: false).action == .done)
    #expect(ShareSheetState.failed.action == .done)
  }

  @Test func spotsShowTheirPinCategoryEmojiAndFallBackWithoutOne() throws {
    let ready = try result(#"""
      {"status":"ready","places":["Blue Bottle","Nakazawa","Diner","Corner Pharmacy","Sushi Bar"],"placePins":[
        {"name":"Blue Bottle","lat":1,"lng":1,"category":"Cafe"},
        {"name":"Nakazawa","lat":2,"lng":2,"category":"Restaurant","cuisine":"sushi"},
        {"name":"Diner","lat":3,"lng":3,"category":"Restaurant"},
        {"name":"Corner Pharmacy","lat":4,"lng":4,"category":"Pharmacy"}]}
      """#)
    #expect(ready.spots.map(\.emoji) == ["☕", "🍣", "🍽️", nil, nil])
    #expect(try preview().result?.spots.map(\.emoji) == [nil])
  }

  @Test func aSpotFoundUnderTwoNamesCountsOnceAndUnpinnedSpotsAreNamed() throws {
    let names = (0..<17).map { "Spot \($0)" }
    let pins = (0..<12).map { #"{"name":"Spot \#($0)","lat":1,"lng":\#($0),"appleId":"\#($0 == 11 ? "a7" : "a\($0)")"}"# }
    let ready = try result(#"{"status":"ready","places":[\#(names.map { "\"\($0)\"" }.joined(separator: ","))],"placePins":[\#(pins.joined(separator: ","))]}"#)
    let copy = Copy(bundle: try #require(Bundle(url: CopyTests.locales)), preferredLanguages: ["en"])
    let found = checking.received(ready)
    #expect(ready.spots.count == 16)
    #expect(ready.unmappedCount == 5)
    #expect(found.title(copy) == "11 places on the map")
    #expect(found.detail(copy, pinsChecked: false) == "5 aren\u{2019}t on the map yet")
    let waiting = checking.received(try result(#"{"status":"ready","places":["A","B"]}"#))
    #expect(waiting.result?.unmappedCount == 2)
    #expect(waiting.detail(copy, pinsChecked: false) == nil)
    #expect(waiting.detail(copy, pinsChecked: true) == "2 aren\u{2019}t on the map yet")
  }

  @Test func mappedCountsAndTheCityTitleComeOnlyFromPins() throws {
    let waiting = try result(#"{"status":"ready","places":["Cafe","Park","Bar","Pier"],"cities":["Seoul"]}"#)
    #expect(waiting.mappedCount == 0)
    #expect(ShareSheetState.found(waiting).title(keys) == "spots.count")
    #expect(waiting.visibleSpots(expanded: true).map(\.name) == ["Cafe", "Park", "Bar", "Pier"])
    let located = try result(#"""
      {"status":"ready","places":["Cafe","Park","Bar","Pier"],"cities":["Seoul"],"placePins":[
        {"name":"Park","lat":1,"lng":1,"city":"seoul","category":"Park"},
        {"name":"Cafe","lat":2,"lng":2,"city":"Seoul","category":"Cafe"}]}
      """#)
    #expect(located.mappedCount == 2)
    #expect(located.mappedCity == "Seoul")
    #expect(located.visibleSpots(expanded: false).map(\.name) == ["Cafe", "Park", "Bar"])
    #expect(located.visibleSpots(expanded: true).map(\.category) == ["Cafe", "Park", nil, nil])
    let pinnedLast = try result(#"""
      {"status":"ready","places":["Bar","Cafe"],"placePins":[{"name":"Cafe","lat":2,"lng":2}]}
      """#)
    #expect(pinnedLast.visibleSpots(expanded: true).map(\.name) == ["Cafe", "Bar"])
    let state = ShareSheetState.found(located)
    #expect(state.title(keys) == "share.placesIn")
    let english = Copy(bundle: try #require(Bundle(url: CopyTests.locales)), preferredLanguages: ["en"])
    #expect(state.title(english) == "2 places in Seoul")
    let twoCities = try result(#"""
      {"status":"ready","places":["Cafe","Pier"],"placePins":[
        {"name":"Cafe","lat":2,"lng":2,"city":"Seoul"},{"name":"Pier","lat":3,"lng":3,"city":"Busan"}]}
      """#)
    #expect(twoCities.mappedCity == nil)
    #expect(ShareSheetState.found(twoCities).title(english) == "2 places on the map")
  }

  @MainActor @Test func aFreeLimitRefusalNeverSaysTheLinkWasAddedAndKeepsItQueued() async throws {
    try await withShareInbox { inbox in
      let (failure, link) = try await failedSave(in: inbox) { (402, #"{"error":"pro_required"}"#) }
      let state = ShareSheetState(saveFailure: failure, operationID: link.operationID)
      #expect(state.title(keys) == "share.itemFailure")
      #expect(state.detail(keys, pinsChecked: false) == "freePlan.leftBody share.linkWaiting")
      #expect(state.action == .seePlans(link.operationID))
      #expect(state.action?.label(keys) == "freePlan.seePlans")
      #expect(!state.autoCloses(voiceOver: false))
      var waiting: [String] = []
      _ = try await inbox.drain(owner: "first") { if !$0.confirmed { waiting.append($0.operationID) } }
      #expect(waiting == [link.operationID])
    }
  }

  @MainActor @Test func seePlansLeavesTheSheetOpenUntilTheAppOpens() throws {
    let session = ShareSheetSession(voiceOver: { false }, onClose: {})
    session.state = .needsPro(operationID: operationID)
    var asked: [String] = []
    session.dispatch(try #require(session.button), publish: { Issue.record("Replayed save") },
      retryInput: { Issue.record("Reread attachment") }, seePlans: { asked.append($0) })
    #expect(asked == [operationID])
    #expect(!session.closed)
  }

  @MainActor @Test func plansThatCannotOpenSayToOpenShelvrAndLeaveOnlyDone() throws {
    var closes = 0
    let session = ShareSheetSession(voiceOver: { false }, onClose: { closes += 1 })
    session.state = .needsPro(operationID: operationID)
    session.plansOpened(false, for: operationID)
    #expect(session.detail(keys) == "freePlan.leftBody share.linkWaiting share.openForPlans")
    #expect(!session.closed)
    let button = try #require(session.button)
    #expect(button.action == .done)
    session.dispatch(button, publish: { Issue.record("Replayed save") },
      retryInput: { Issue.record("Reread attachment") }, seePlans: { _ in Issue.record("Opened plans") })
    #expect(closes == 1)
  }

  @MainActor @Test func plansThatOpenCloseTheSheetOnce() {
    var closes = 0
    let session = ShareSheetSession(voiceOver: { false }, onClose: { closes += 1 })
    session.state = .needsPro(operationID: operationID)
    session.plansOpened(true, for: operationID)
    session.plansOpened(false, for: operationID)
    #expect(session.closed)
    #expect(closes == 1)
    #expect(session.detail(keys) == "freePlan.leftBody share.linkWaiting")
  }

  @Test func theRefusalIsTranslatedInEveryLanguage() throws {
    let bundle = try #require(Bundle(url: CopyTests.locales))
    let english = Copy(bundle: bundle, preferredLanguages: ["en"])
    for locale in Copy.supportedLocales {
      let copy = Copy(bundle: bundle, preferredLanguages: [locale])
      let detail = try #require(ShareSheetState.needsPro(operationID: operationID, openFailed: true).detail(copy, pinsChecked: false))
      for key in ["share.linkWaiting", "share.openForPlans"] {
        #expect(copy(key) != key)
        #expect(detail.contains(copy(key)))
        #expect(locale == "en" || copy(key) != english(key), "\(locale) has English for \(key)")
      }
    }
  }

  @Test(arguments: [401, 429, 500, nil] as [Int?])
  func everyOtherFailedSaveStaysQueued(code: Int?) async throws {
    try await withShareInbox { inbox in
      let (failure, link) = try await failedSave(in: inbox) {
        guard let code else { throw URLError(.notConnectedToInternet) }
        return (code, #"{"error":"failed"}"#)
      }
      #expect(ShareSheetState(saveFailure: failure, operationID: link.operationID).title(keys) == "share.queued")
    }
  }

  private func failedSave(in inbox: ShareInbox,
    reply: @escaping @Sendable () throws -> (Int, String)) async throws -> (failure: any Error, link: InboxPayload) {
    let link = InboxPayload(kind: .link, value: "https://www.instagram.com/reel/example/")
    try inbox.publish([link], in: inbox.stage(owner: "first"))
    let client = ShareLinkClient(deployment: try #require(URL(string: "https://example.org")), inbox: inbox, owner: "first",
      token: { _ in "fixture" }, invalidate: { _, _ in }) { request in
      let (code, json) = try reply()
      let url = try #require(request.url)
      let response = try #require(HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: nil))
      return (Data(json.utf8), response)
    }
    let failure = await #expect(throws: (any Error).self) { try await client.save(link) }
    return (try #require(failure), link)
  }

  @Test func recoveryUsesLocalizedLibraryAndRetryLabels() throws {
    let bundle = try #require(Bundle(url: CopyTests.locales))
    for locale in Copy.supportedLocales {
      let copy = Copy(bundle: bundle, preferredLanguages: [locale])
      let skipped = try #require(ShareSheetState.skipped.detail(copy, pinsChecked: false))
      #expect(skipped != "share.placesSkipped")
      #expect(!skipped.contains(copy("common.retry")))
      #expect(ShareSheetState.skipped.title(copy) != "share.success")
      let help = try #require(ShareSheetState.failed.detail(copy, pinsChecked: false))
      #expect(help.contains(copy("common.retry")))
      #expect(help.contains(copy("navigation.library")))
      #expect(help.contains(copy("homePlaces.allSaves")))
      #expect(!help.contains("%{"))
      let unavailable = ShareSheetState.progressUnavailable
      #expect(unavailable.title(copy) != "share.progressUnavailable")
      let guidance = try #require(unavailable.detail(copy, pinsChecked: false))
      #expect(guidance.contains(copy("navigation.library")))
      #expect(guidance.contains(copy("homePlaces.allSaves")))
      #expect(!guidance.contains("%{"))
      #expect(!guidance.contains(copy("common.retry")))
    }
  }
}

private actor ProgressServer {
  enum Reply: Sendable {
    case http(Int), timeout, processing, ready, located, partial, skipped, suspended(Gate, Gate), suspendedPartial(Gate, Gate)
    case previewing(Gate, Gate, [String]), readyPair, locatedOneOfPair
  }

  private var replies: [Reply]
  private(set) var requests = 0

  init(_ replies: [Reply]) { self.replies = replies }

  func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
    requests += 1
    let url = try #require(request.url)
    #expect(url.path == "/share/progress")
    #expect(request.httpMethod == "POST")
    let body = try #require(request.httpBody)
    let args = try JSONDecoder().decode([String: String].self, from: body)
    #expect(args == ["operationId": operationID])
    try #require(!replies.isEmpty)
    let status: Int
    let json: String
    switch replies.removeFirst() {
    case .http(let code): status = code; json = "{}"
    case .timeout: throw URLError(.timedOut)
    case .processing:
      status = 200
      json = #"{"status":"processing","previewNames":["Park"]}"#
    case let .previewing(entered, release, names):
      entered.open()
      await release.wait()
      status = 200
      json = #"{"status":"processing","previewNames":\#(String(decoding: try JSONEncoder().encode(names), as: UTF8.self))}"#
    case .suspended(let entered, let release):
      entered.open()
      await release.wait()
      status = 200
      json = #"{"status":"ready","places":["Late"]}"#
    case .suspendedPartial(let entered, let release):
      entered.open()
      await release.wait()
      status = 200
      json = #"{"status":"ready","places":[],"partial":true}"#
    case .ready:
      status = 200
      json = #"{"status":"ready","places":["Garden"]}"#
    case .located:
      status = 200
      json = #"{"status":"ready","places":["Garden"],"placePins":[{"name":"Garden","lat":1,"lng":2,"category":"Park"}]}"#
    case .readyPair:
      status = 200
      json = #"{"status":"ready","places":["Garden","Bodhi"]}"#
    case .locatedOneOfPair:
      status = 200
      json = #"{"status":"ready","places":["Garden","Bodhi"],"placePins":[{"name":"Garden","lat":1,"lng":2,"category":"Park"}]}"#
    case .partial:
      status = 200
      json = #"{"status":"ready","places":[],"partial":true}"#
    case .skipped:
      status = 200
      json = #"{"status":"ready","places":[],"placesSkipped":true}"#
    }
    let response = try #require(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
    return (Data(json.utf8), response)
  }
}

@MainActor private final class SheetClock {
  var now = ContinuousClock.now
  private(set) var deadline = Gate()
  let waitingForDeadline = Gate()
  let interval = Gate()
  let waitingForInterval = Gate()
  private(set) var intervalDuration: Duration?
  let dismissal = Gate()
  let waitingForDismissal = Gate()
  var voiceOver = true
  var closes = 0

  func session() -> ShareSheetSession {
    ShareSheetSession(voiceOver: { self.voiceOver }, onClose: { self.closes += 1 },
      now: { self.now }, sleepUntil: { instant in
        try Task.checkCancellation()
        let gate: Gate
        let duration = self.now.duration(to: instant)
        switch duration {
        case ...Duration.milliseconds(500):
          self.intervalDuration = duration
          self.waitingForInterval.open()
          gate = self.interval
        case .seconds(4):
          self.waitingForDismissal.open()
          gate = self.dismissal
        default:
          gate = Gate()
          self.deadline = gate
          self.waitingForDeadline.open()
        }
        await withTaskCancellationHandler { await gate.wait() } onCancel: { gate.open() }
        try Task.checkCancellation()
      })
  }
}

@MainActor struct ShareSheetSessionTests {
  private func start(_ inbox: ShareInbox, _ server: ProgressServer, clock: SheetClock = SheetClock(),
    hasToken: Bool = true, invalidate: @escaping @Sendable (String, String) -> Void = { _, _ in }) throws -> ShareSheetSession {
    let url = try #require(URL(string: "https://example.org"))
    let client = ShareLinkClient(deployment: url, inbox: inbox, owner: "first",
      token: { _ in hasToken ? "fixture" : nil }, invalidate: invalidate) { request in try await server.send(request) }
    let session = clock.session()
    session.state = .sending
    session.accepted(operationID, client: client)
    return session
  }

  private func tap(_ button: ShareSheetSession.Button, on session: ShareSheetSession) {
    session.dispatch(button, publish: { Issue.record("Replayed save") }, retryInput: { Issue.record("Reread attachment") },
      seePlans: { _ in Issue.record("Opened plans") })
  }

  @Test(arguments: [[], ["A"], ["A", "B"]])
  func waitingForTheFirstTwoNamesDoesNotAddTheResponseTime(names: [String]) async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let server = ProgressServer([.previewing(entered, release, names)])
      let session = try start(inbox, server, clock: clock)
      await entered.wait()
      clock.now += .milliseconds(180)
      release.open()
      await clock.waitingForInterval.wait()
      #expect(session.state.result?.spots.map(\.name) == names)
      #expect(clock.intervalDuration == .milliseconds(names.count < 2 ? 320 : 500))
      session.close()
      await session.polling?.value
      #expect(await server.requests == 1)
    }
  }

  @Test(.timeLimit(.minutes(1))) func aSlowResponseIsFollowedByOneCheckAndTheFasterChecksEndAfterTwoSeconds() async throws {
    try await withShareInbox { inbox in
      let first = Gate(), slow = Gate(), second = Gate(), late = Gate(), clock = SheetClock()
      let server = ProgressServer([.previewing(first, slow, []), .previewing(second, late, ["A"])])
      let session = try start(inbox, server, clock: clock)
      await first.wait()
      clock.now += .milliseconds(800)
      #expect(await server.requests == 1)
      slow.open()
      await second.wait()
      clock.now += .milliseconds(1200)
      late.open()
      await clock.waitingForInterval.wait()
      #expect(clock.intervalDuration == .milliseconds(500))
      session.close()
      await session.polling?.value
      #expect(await server.requests == 2)
    }
  }

  @Test(arguments: [400, 401, 403, 404, 410, nil] as [Int?])
  func unavailableProgressDoesNotOfferRepeatedChecks(code: Int?) async throws {
    try await withShareInbox { inbox in
      let server = ProgressServer(code.map { [.http($0)] } ?? [])
      let session = try start(inbox, server, hasToken: code != nil)
      await session.polling?.value
      guard case .progressUnavailable = session.state else { Issue.record("Expected unavailable progress"); return }
      #expect(session.button?.action == .done)
      #expect(!session.state.autoCloses(voiceOver: false))
      #expect(await server.requests == (code == nil ? 0 : 1))
    }
  }

  @Test(arguments: [400, 401, 403, 404, 410])
  func onlyUnauthorizedProgressInvalidatesTheCredential(code: Int) async throws {
    try await withShareInbox { inbox in
      let invalidated = Mutex<[[String]]>([])
      let session = try start(inbox, ProgressServer([.http(code)]),
        invalidate: { token, owner in invalidated.withLock { $0.append([token, owner]) } })
      await session.polling?.value
      #expect(invalidated.withLock { $0 } == (code == 401 ? [["fixture", "first"]] : []))
    }
  }

  @Test func closedSheetIgnoresALateAttachmentFailure() {
    let clock = SheetClock()
    let session = clock.session()
    session.close()
    session.state = .inputFailed
    guard case .reading = session.state else { Issue.record("Closed sheet changed state"); return }
    #expect(session.button == nil)
    #expect(clock.closes == 1)
  }

  @Test func partialResultSettlesWithoutAutoClosingEvenWithoutVoiceOver() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      clock.voiceOver = false
      let session = try start(inbox, ProgressServer([.processing, .partial]), clock: clock)
      await clock.waitingForInterval.wait()
      clock.interval.open()
      await session.polling?.value
      guard case .failed = session.state else { Issue.record("Expected an incomplete read"); return }
      #expect(session.timeout?.isCancelled == true)
      #expect(session.button?.action == .done)
      #expect(!session.closed)
      #expect(clock.closes == 0)
    }
  }

  @Test func skippedResultSettlesWithoutAutoClosingOrRecheck() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      clock.voiceOver = false
      let session = try start(inbox, ProgressServer([.skipped]), clock: clock)
      await session.polling?.value
      guard case .skipped = session.state else { Issue.record("Expected skipped places"); return }
      #expect(session.timeout?.isCancelled == true)
      #expect(session.button?.action == .done)
      #expect(!session.closed)
      #expect(clock.closes == 0)
    }
  }

  @Test func partialReplyAtDeadlineCannotWin() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let session = try start(inbox, ProgressServer([.processing, .suspendedPartial(entered, release)]), clock: clock)
      await clock.waitingForInterval.wait()
      clock.interval.open()
      await entered.wait()
      clock.now = clock.now.advanced(by: .seconds(20))
      release.open()
      await session.polling?.value
      guard case .pending = session.state else { Issue.record("Expected pending at the deadline"); return }
      #expect(session.button?.action == .checkAgain(operationID))
    }
  }

  @Test func ownerChangeBeforeAPartialReplyClosesWithoutShowingIt() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let session = try start(inbox, ProgressServer([.suspendedPartial(entered, release)]), clock: clock)
      await entered.wait()
      try inbox.activate("second")
      release.open()
      await session.polling?.value
      #expect(session.closed)
      #expect(clock.closes == 1)
      guard case .checking = session.state else { Issue.record("Closed sheet showed a result"); return }
    }
  }

  @Test func repeatedTapsCannotCloseOrRestartARecheck() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate()
      let server = ProgressServer([.timeout, .http(429), .http(503), .suspended(entered, release)])
      let session = try start(inbox, server)
      await session.polling?.value
      for _ in 0..<2 {
        let button = try #require(session.button)
        #expect(button.action == .checkAgain(operationID))
        tap(button, on: session)
        tap(button, on: session)
        await session.polling?.value
        tap(button, on: session)
        #expect(session.button?.action == .checkAgain(operationID))
      }
      let button = try #require(session.button)
      tap(button, on: session)
      await entered.wait()
      tap(button, on: session)
      #expect(!session.closed)
      release.open()
      await session.polling?.value
      #expect(await server.requests == 4)
      #expect(session.state.result?.spots.map(\.name) == ["Late"])
      #expect(!session.closed)
    }
  }

  @Test func cancellationDiscardsAnInFlightResponse() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let server = ProgressServer([.suspended(entered, release)])
      let session = try start(inbox, server, clock: clock)
      await entered.wait()
      let done = try #require(session.button)
      tap(done, on: session)
      tap(done, on: session)
      release.open()
      await session.polling?.value
      await session.timeout?.value
      #expect(session.closed)
      #expect(clock.closes == 1)
      #expect(session.state.result == nil)
      #expect(session.button == nil)
    }
  }

  @Test func deadlineCancelsOutstandingPollAndOldReplyCannotOverwriteRecheck() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let server = ProgressServer([.processing, .suspended(entered, release), .ready, .located])
      let session = try start(inbox, server, clock: clock)
      let old = try #require(session.polling)
      await clock.waitingForInterval.wait()
      #expect(session.state.result?.spots.first?.name == "Park")
      clock.interval.open()
      await entered.wait()
      await clock.waitingForDeadline.wait()
      clock.now = clock.now.advanced(by: .seconds(20))
      clock.deadline.open()
      await session.timeout?.value
      #expect(old.isCancelled)
      guard case .pending = session.state else { release.open(); Issue.record("Expected pending"); return }
      let button = try #require(session.button)
      tap(button, on: session)
      await session.polling?.value
      release.open()
      await old.value
      await session.pinCheck?.value
      #expect(session.state.result?.spots.map(\.name) == ["Garden"])
      #expect(await server.requests == 4)
    }
  }

  @Test func responseAtDeadlineCannotWinEvenIfTimerHasNotRun() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let session = try start(inbox, ProgressServer([.suspended(entered, release)]), clock: clock)
      await entered.wait()
      clock.now = clock.now.advanced(by: .seconds(20))
      release.open()
      await session.polling?.value
      guard case .unknown = session.state else { Issue.record("Expected unknown without a confirmed read"); return }
      #expect(session.button?.action == .checkAgain(operationID))
      #expect(!session.closed)
    }
  }

  @Test func ownerChangeWhileRecheckingClosesWithoutShowingResults() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      let session = try start(inbox, ProgressServer([.timeout, .suspended(entered, release)]), clock: clock)
      await session.polling?.value
      tap(try #require(session.button), on: session)
      await entered.wait()
      try inbox.activate("second")
      release.open()
      await session.polling?.value
      #expect(session.closed)
      #expect(clock.closes == 1)
      #expect(session.state.result == nil)
    }
  }

  @Test(arguments: [true, false])
  func responseBeforeDeadlineRespectsVoiceOverAtDismissal(enableVoiceOver: Bool) async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      clock.voiceOver = false
      let entered = Gate(), release = Gate()
      let session = try start(inbox, ProgressServer([.suspended(entered, release)]), clock: clock)
      await entered.wait()
      clock.now = clock.now.advanced(by: .seconds(20) - .milliseconds(1))
      release.open()
      await clock.waitingForDismissal.wait()
      #expect(session.timeout?.isCancelled == true)
      clock.voiceOver = enableVoiceOver
      clock.dismissal.open()
      await session.polling?.value
      #expect(session.state.result?.spots.first?.name == "Late")
      #expect(session.closed == !enableVoiceOver)
      #expect(clock.closes == (enableVoiceOver ? 0 : 1))
    }
  }

  @Test func pinsThatLandDuringTheCountdownSwapInTheirEmoji() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      clock.voiceOver = false
      let server = ProgressServer([.ready, .ready, .located])
      let session = try start(inbox, server, clock: clock)
      await clock.waitingForDismissal.wait()
      #expect(session.state.result?.spots.map(\.emoji) == [nil])
      await clock.waitingForInterval.wait()
      clock.interval.open()
      try await eventually { session.state.result?.spots.first?.emoji == "🌳" }
      #expect(!session.closed)
      clock.dismissal.open()
      await session.polling?.value
      #expect(session.closed)
      #expect(clock.closes == 1)
      #expect(await server.requests == 3)
    }
  }

  @Test func anInFlightPinCheckNeverHoldsTheSheetOpen() async throws {
    try await withShareInbox { inbox in
      let entered = Gate(), release = Gate(), clock = SheetClock()
      clock.voiceOver = false
      let server = ProgressServer([.ready, .suspended(entered, release)])
      let session = try start(inbox, server, clock: clock)
      await clock.waitingForInterval.wait()
      clock.interval.open()
      await entered.wait()
      clock.dismissal.open()
      try await eventually { session.closed }
      #expect(clock.closes == 1)
      release.open()
      await session.polling?.value
      #expect(session.state.result?.spots.map(\.name) == ["Garden"])
      #expect(await server.requests == 2)
    }
  }

  @Test func aSheetThatStaysOpenStillSwapsInPinsAndSaysWhatIsUnmapped() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      let server = ProgressServer([.readyPair, .readyPair, .locatedOneOfPair])
      let session = try start(inbox, server, clock: clock)
      await session.polling?.value
      #expect(!session.pinsChecked)
      await clock.waitingForInterval.wait()
      clock.interval.open()
      await session.pinCheck?.value
      #expect(session.state.result?.spots.map(\.name) == ["Garden", "Bodhi"])
      #expect(session.state.result?.unmappedCount == 1)
      #expect(!session.pinsChecked)
      #expect(!session.closed)
      #expect(await server.requests == 3)
    }
  }

  @Test func anOpenSheetWhoseSpotsNeverGetPinsSaysSoWhenItStopsChecking() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      let server = ProgressServer([.readyPair])
      let session = try start(inbox, server, clock: clock)
      await session.polling?.value
      #expect(!session.pinsChecked)
      await clock.waitingForInterval.wait()
      clock.now = clock.now.advanced(by: .seconds(16))
      clock.interval.open()
      await session.pinCheck?.value
      #expect(session.pinsChecked)
      #expect(session.state.result?.unmappedCount == 2)
      #expect(!session.closed)
      #expect(await server.requests == 1)
    }
  }

  @Test func aFailedPinCheckRequestDoesNotEndTheCheck() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      let server = ProgressServer([.readyPair, .timeout, .locatedOneOfPair])
      let session = try start(inbox, server, clock: clock)
      await session.polling?.value
      await clock.waitingForInterval.wait()
      clock.interval.open()
      await session.pinCheck?.value
      #expect(session.state.result?.unmappedCount == 1)
      #expect(await server.requests == 3)
    }
  }

  @Test func closingTheSheetStopsItsPinChecks() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      let server = ProgressServer([.readyPair])
      let session = try start(inbox, server, clock: clock)
      await session.polling?.value
      await clock.waitingForInterval.wait()
      session.close()
      await session.pinCheck?.value
      #expect(session.pinCheck?.isCancelled == true)
      #expect(await server.requests == 1)
    }
  }

  @Test func pinChecksStopWhenTheCountdownEnds() async throws {
    try await withShareInbox { inbox in
      let clock = SheetClock()
      clock.voiceOver = false
      let server = ProgressServer([.ready])
      let session = try start(inbox, server, clock: clock)
      await clock.waitingForInterval.wait()
      await clock.waitingForDismissal.wait()
      clock.now = clock.now.advanced(by: .seconds(4))
      clock.interval.open()
      clock.voiceOver = true
      clock.dismissal.open()
      await session.polling?.value
      #expect(!session.closed)
      #expect(session.state.result?.spots.map(\.emoji) == [nil])
      #expect(await server.requests == 1)
    }
  }
}
