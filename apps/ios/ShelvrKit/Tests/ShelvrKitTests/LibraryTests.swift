import Foundation
import Testing
@testable import ShelvrKit

@Test(arguments: [
  ("https://www.instagram.com/reel/sample", LibrarySave.SocialSite.instagram),
  ("https://instagr.am/p/sample", .instagram),
  ("https://www.instagr.am/p/sample", .instagram),
  ("https://VM.TIKTOK.com/example", .tiktok),
  ("https://tiktok.com/@example/video/123", .tiktok),
  ("https://notinstagram.com/", nil),
  ("https://tiktok.com.example.org/", nil),
  ("https://example.org/instagram.com/", nil),
  ("file://instagram.com/reel", nil)
])
func libraryBadgesIdentifyOnlyTheOriginalSocialSite(url: String, expected: LibrarySave.SocialSite?) throws {
  let data = Data("""
    {"_id":"a","_creationTime":0,"status":"ready","url":"\(url)","siteName":"Instagram"}
    """.utf8)
  #expect(try JSONDecoder().decode(LibrarySave.self, from: data).socialSite == expected)
}

@Test func readsPagedSavesInDayAndReadingOrder() throws {
  let data = Data("""
    {"page":[
      {"_id":"a","_creationTime":3000,"status":"ready","cities":["City"]},
      {"_id":"b","_creationTime":2000,"status":"processing"},
      {"_id":"c","_creationTime":1000,"status":"ready"},
      {"_id":"d","_creationTime":0,"status":"failed"}
    ],"continueCursor":"next","isDone":false}
    """.utf8)
  let page = try JSONDecoder().decode(LibraryPage.self, from: data)
  #expect(!page.isDone)
  #expect(page.continueCursor == "next")
  #expect(page.page.filter(\.needsReview).map(\.id) == ["c", "d"])
  #expect(LibrarySave.days(page.page).first?.1.map(\.id) == ["b", "a", "c", "d"])
}

@Test func retryMatchesTheServerAndRespectsFreshProcessingRuns() throws {
  func save(_ fields: String) throws -> LibrarySave {
    try JSONDecoder().decode(LibrarySave.self, from: Data("{\"_id\":\"a\",\"_creationTime\":1,\(fields)}".utf8))
  }
  let now = Date(timeIntervalSince1970: 1000)
  #expect(try save(#""status":"failed","failureReason":"not_found""#).canRetry(at: now) == false)
  #expect(try save(#""status":"failed","failureReason":"image_too_large""#).canRetry(at: now) == false)
  #expect(try save(#""status":"failed","failureReason":"error""#).canRetry(at: now))
  #expect(try save(#""status":"processing","processingStartedAt":990000"#).canRetry(at: now) == false)
  #expect(try save(#""status":"processing""#).canRetry(at: now))
  #expect(try save(#""status":"ready","enrichment":"partial""#).canRetry(at: now))
  #expect(try save(#""status":"ready""#).canRetry(at: now) == false)
}

@Test func onlyARunningReadSaysTheSaveIsStillWorking() throws {
  func outcome(_ raw: String) throws -> RetryOutcome {
    try JSONDecoder().decode(RetryOutcome.self, from: Data("\"\(raw)\"".utf8))
  }
  #expect(try outcome("scheduled").messageKey == nil)
  #expect(try outcome("processing").messageKey == "item.stillWorking")
  #expect(try outcome("notRetryable").messageKey == nil)
  #expect(try outcome("somethingNew") == .notRetryable)
}

@Test func aRowOnlySaysNoPlaceWhenPlacesWereLookedFor() throws {
  func save(_ fields: String) throws -> LibrarySave {
    try JSONDecoder().decode(LibrarySave.self, from: Data("{\"_id\":\"a\",\"_creationTime\":1,\(fields)}".utf8))
  }
  #expect(try save(#""status":"ready","placesSkipped":true"#).noPlaceKey == "homePlaces.noPlaceSkipped")
  #expect(try save(#""status":"ready""#).noPlaceKey == "homePlaces.noPlaceNone")
  #expect(try save(#""status":"ready","places":[]"#).noPlaceKey == "homePlaces.noPlaceNone")
  #expect(try save(#""status":"ready","enrichment":"partial","placesSkipped":true"#).noPlaceKey == "homePlaces.reviewFailed")
  #expect(try save(#""status":"failed","placesSkipped":true"#).noPlaceKey == "homePlaces.reviewFailed")
}

@Test func editingPlacesRoundTripsEveryServerFieldAndOmitsAbsentValues() throws {
  let json = #"{"version":"v1","ready":true,"places":[{"name":"Place","appleId":"id","lat":1,"lng":2,"category":"Cafe"}]}"#
  let snapshot = try JSONDecoder().decode(SavePlaces.self, from: Data(json.utf8))
  let place = try #require(snapshot.places.first)
  #expect(snapshot.version == "v1")
  let encoded = try place.convexEncode()
  let value = try #require(JSONSerialization.jsonObject(with: Data(encoded.utf8)) as? [String: Any])
  #expect(value["city"] == nil)
  #expect(value["appleId"] as? String == "id")
  #expect(value["category"] as? String == "Cafe")
  #expect(value["lat"] as? Double == 1)
}

@Test func placeSearchKeepsTheAreaForDisplayOnly() throws {
  let json = #"{"available":true,"places":[{"name":"Cafe","area":"Downtown","lat":1,"lng":2}]}"#
  let result = try JSONDecoder().decode(PlaceMatches.self, from: Data(json.utf8))
  let match = try #require(result.places.first)
  #expect(match.area == "Downtown")
  let fields = try #require(JSONSerialization.jsonObject(with: Data(try match.place.convexEncode().utf8)) as? [String: Any])
  #expect(fields["area"] == nil)
}

@Test func retryMatchesTheGeneratedExpoAndServerAnswers() throws {
  struct Vectors: Decodable { let now: Double; let saves: [LibrarySave]; let expected: [Bool] }
  let url = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../TestData/library-retry.json")
  let rows = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
  let now = Date(timeIntervalSince1970: rows.now / 1000)
  #expect(rows.saves.map { $0.canRetry(at: now) } == rows.expected)
}

@Test func searchKeepsOnlyResultsAndFailuresForTheDisplayedQuery() throws {
  let row = try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":0,"status":"ready"}"#.utf8))
  let cached = LibrarySearchState.items("coffee", [row])
  guard case let .items(found) = cached.display(for: "coffee") else { Issue.record("Lost cached results"); return }
  #expect(found.map(\.id) == ["a"])
  guard case .loading = cached.display(for: "museum") else { Issue.record("Stale results"); return }
  guard case .loading = LibrarySearchState.failure("museum").display(for: "coffee") else { Issue.record("Stale failure"); return }
  guard case .failure = LibrarySearchState.failure("coffee").display(for: "coffee") else { Issue.record("Lost error"); return }
}

@Test func searchPutsExactThenPrefixTitleMatchesAboveOtherMatches() throws {
  func save(_ id: String, _ title: String?) throws -> LibrarySave {
    let title = title.map { #","title":"\#($0)""# } ?? ""
    return try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"\#(id)","_creationTime":0,"status":"ready"\#(title)}"#.utf8))
  }
  let server = [
    try save("roundup", "Hidden Barcelona Gems"), try save("untitled", nil), try save("prefix", "Casa Vicens Gaudí"),
    try save("body", "Gaudí walk"), try save("exact", "  casa  vicens "),
  ]
  #expect(LibrarySave.ranked(server, for: "Casa Vicens").map(\.id) == ["exact", "prefix", "roundup", "untitled", "body"])
  #expect(LibrarySave.ranked(server, for: "gaudi").map(\.id) == ["body", "roundup", "untitled", "prefix", "exact"])
  #expect(LibrarySave.ranked(server, for: " ").map(\.id) == server.map(\.id))
}

@Test func aCityFilterIgnoresCaseAndSpacing() throws {
  let save = try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":0,"status":"ready","cities":["  New  York "]}"#.utf8))
  #expect(save.inCity("new york"))
  #expect(!save.inCity("York"))
}

@Test func cityPhotosPreferTheSaveThenTheCuratedPhotoAndDeduplicateTheServerFallback() throws {
  let own = URL(string: "https://example.com/save.jpg")!
  let remote = URL(string: "https://example.com/city.jpg")!
  let bundled = URL(fileURLWithPath: "/library-city-austin.jpg")
  func city(_ cover: URL?, _ photo: URL?) -> LibraryCity {
    .init(city: "Austin", count: 1, placeCount: 1, visitedCount: nil, cover: cover?.absoluteString, photo: photo?.absoluteString)
  }
  #expect(city(own, remote).coverCandidates(curated: bundled) == [own, bundled, remote])
  #expect(city(remote, remote).coverCandidates(curated: bundled) == [bundled, remote])
  #expect(city(own, nil).coverCandidates(curated: nil) == [own])
  #expect(city(own, remote).sceneryCandidates(curated: bundled) == [bundled, remote])
  #expect(city(own, remote).sceneryCandidates(curated: nil) == [remote])
  #expect(city(own, nil).sceneryCandidates(curated: nil).isEmpty)
  #expect(LibraryCity.coverName("København") == "copenhagen")
  #expect(LibraryCity.coverName("New York City") == "new-york")
}

@Test func aNamedCityHasNoCoverOfItsOwn() {
  let city = LibraryCity(named: "Austin")
  #expect(city.city == "Austin")
  #expect(city.coverCandidates(curated: nil).isEmpty)
}

@Test func aSavesSourceLinkIsOnlyAWebAddressWithAHost() throws {
  func source(_ url: String?) throws -> URL? {
    let field = url.map { ",\"url\":\"\($0)\"" } ?? ""
    return try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":0,"status":"ready"\#(field)}"#.utf8)).sourceURL
  }
  #expect(try source("https://www.instagram.com/reel/abc")?.host == "www.instagram.com")
  #expect(try source("HTTP://example.com")?.host == "example.com")
  #expect(try source("ftp://example.com") == nil)
  #expect(try source("https:///nohost") == nil)
  #expect(try source("not a link") == nil)
  #expect(try source(nil) == nil)
}

@Test func aCityFilterKeepsOnlySavesInThatCity() throws {
  func save(_ id: String, _ cities: String) throws -> LibrarySave {
    try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"\#(id)","_creationTime":0,"status":"ready"\#(cities)}"#.utf8))
  }
  let saves = [try save("a", #","cities":["Barcelona","Girona"]"#), try save("b", #","cities":["Lisbon"]"#), try save("c", "")]
  #expect(LibrarySave.inCity(saves, nil).map(\.id) == ["a", "b", "c"])
  #expect(LibrarySave.inCity(saves, "Girona").map(\.id) == ["a"])
  #expect(LibrarySave.inCity(saves, "Rome").isEmpty)
}

@Test func headingKeepsOnlyInWordLatinApostrophesWhole() throws {
  let copy = Copy()
  func heading(_ title: String) throws -> String {
    let json = #"{"_id":"a","_creationTime":0,"status":"ready","title":"\#(title)"}"#
    return try JSONDecoder().decode(LibrarySave.self, from: Data(json.utf8)).heading(copy: copy)
  }
  #expect(try heading("San Francisco's Prettiest") == "San Francisco\u{2060}'\u{2060}s Prettiest")
  #expect(try heading("Joe’s") == "Joe\u{2060}’\u{2060}s")
  for unchanged in ["Where to eat 'Instagrammable' brunch", "rock 'n' roll", "5'10", "東京'寿司'店", "plain"] {
    #expect(try heading(unchanged) == unchanged)
  }
}

@Test func loadingPlaceholderHasNoSourceAndNeedsNoReview() {
  let save = LibrarySave.placeholder(title: "Filler", city: "City name")
  #expect(save.id == "placeholder")
  #expect(save.status == "ready")
  #expect(!save.needsReview)
  #expect(save.sourceURL == nil)
  #expect(save.coverSource == nil)
  #expect(save.title == "Filler")
  #expect(save.cities == ["City name"])
}

@Test func citySearchFollowsEmptyPagesAndDiscardsResultsForThePreviousCity() throws {
  let row = LibrarySave.placeholder(title: "Cafe", city: "Lisbon")
  var pages = CitySearchPages()
  try pages.receive(LibraryPage(page: [], continueCursor: "more", isDone: false), after: nil)
  #expect(pages.matches == nil)
  try pages.receive(LibraryPage(page: [row], continueCursor: "end", isDone: true), after: "more")
  let rows = try #require(pages.matches)
  #expect(rows.map(\.title) == ["Cafe"])
  let state = LibrarySearchState.items("cafe", rows, city: "Lisbon")
  guard case .loading = state.display(for: "cafe", city: "Paris") else { Issue.record("Wrong city"); return }
  guard case .loading = state.display(for: "cafe") else { Issue.record("Stale filter"); return }
  guard case .items = state.display(for: "cafe", city: "Lisbon") else { Issue.record("Lost city"); return }
}

@Test func citySearchRefreshesAllPagesAndDropsObsoleteSubscriptions() throws {
  func save(_ id: Int, _ status: String = "ready") throws -> LibrarySave {
    let json = #"{"_id":"\#(id)","_creationTime":0,"status":"\#(status)"}"#
    return try JSONDecoder().decode(LibrarySave.self, from: Data(json.utf8))
  }
  var pages = CitySearchPages()
  try pages.receive(.init(page: [], continueCursor: "a", isDone: false), after: nil)
  try pages.receive(.init(page: [save(1, "processing")], continueCursor: "", isDone: true), after: "a")
  #expect(pages.matches?.first?.status == "processing")
  try pages.receive(.init(page: [save(1)], continueCursor: "", isDone: true), after: "a")
  #expect(pages.matches?.first?.status == "ready")
  try pages.receive(.init(page: [save(2)], continueCursor: "a", isDone: false), after: nil)
  #expect(pages.matches?.map(\.id) == ["2", "1"])
  try pages.receive(.init(page: [save(2)], continueCursor: "b", isDone: false), after: nil)
  #expect(pages.cursors == [nil, "b"])
  try pages.receive(.init(page: [save(3)], continueCursor: "", isDone: true), after: "a")
  #expect(pages.matches == nil)
  try pages.receive(.init(page: [save(4)], continueCursor: "", isDone: true), after: "b")
  #expect(pages.matches?.map(\.id) == ["2", "4"])
  let full = try (1...50).map { try save($0) }
  try pages.receive(.init(page: full, continueCursor: "b", isDone: false), after: nil)
  #expect(pages.cursors == [nil])
  #expect(pages.matches?.count == 50)
  try pages.receive(.init(page: [], continueCursor: "b", isDone: false), after: nil)
  #expect(pages.cursors == [nil, "b"])
  #expect(pages.matches == nil)
}

private actor OpenedSaveFFI: FakeFFI {
  private(set) var calls: [String: [String: String]] = [:]

  func mutation(name: String, args: [String: String]) async throws -> String {
    calls[name] = args
    return "null"
  }
}

@Test @MainActor func openingASaveTellsTheServerWhichOne() async throws {
  let ffi = OpenedSaveFFI()
  try await offlineBackend(ffi: ffi).markSaveOpened("save-1")
  #expect(await ffi.calls == ["notifications:markItemOpened": ["itemId": #""save-1""#]])
}
