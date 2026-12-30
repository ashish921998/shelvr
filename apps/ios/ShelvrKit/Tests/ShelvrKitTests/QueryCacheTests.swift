import Combine
import ConvexMobile
import Foundation
import Testing

@testable import ShelvrKit

struct QueryCacheTests {
  let directory = URL.temporaryDirectory.appending(path: "query-cache-\(UUID().uuidString)", directoryHint: .isDirectory)

  @Test func keysIgnoreArgumentAndFieldOrder() throws {
    let first: [String: ConvexEncodable?] = ["paginationOpts": ["numItems": 30.0, "cursor": nil] as [String: ConvexEncodable?], "city": "Austin"]
    let second: [String: ConvexEncodable?] = ["city": "Austin", "paginationOpts": ["cursor": nil, "numItems": 30.0] as [String: ConvexEncodable?]]
    #expect(QueryCache.key("items:listItemsPage", args: first) == QueryCache.key("items:listItemsPage", args: second))
    #expect(QueryCache.key("items:listItemsPage", args: first) != QueryCache.key("items:listCitySaves", args: first))
    #expect(QueryCache.key("items:listCitySaves", args: ["city": "Austin"]) != QueryCache.key("items:listCitySaves", args: ["city": "Paris"]))
  }

  @Test func readsBackOnlyTheAccountThatWroteIt() throws {
    let cache = QueryCache(directory: directory)
    let key = try #require(QueryCache.key("items:listCities", args: [:]))
    cache.write(Data("[1]".utf8), account: "alice", key: key)
    cache.flush()
    #expect(cache.read(account: "alice", key: key) == Data("[1]".utf8))
    #expect(cache.read(account: "bob", key: key) == nil)
  }

  @Test func keepingOneAccountRemovesTheOthers() throws {
    let cache = QueryCache(directory: directory)
    let key = try #require(QueryCache.key("items:listCities", args: [:]))
    cache.write(Data("[1]".utf8), account: "alice", key: key)
    cache.write(Data("[2]".utf8), account: "bob", key: key)
    cache.keep(only: "bob")
    cache.flush()
    #expect(cache.read(account: "alice", key: key) == nil)
    #expect(cache.read(account: "bob", key: key) == Data("[2]".utf8))
    cache.keep(only: nil)
    cache.flush()
    #expect(cache.read(account: "bob", key: key) == nil)
  }

  @Test func dropsTheOldestEntriesPastTheLimit() throws {
    let cache = QueryCache(directory: directory, maxEntries: 2)
    let keys = try (0..<3).map { try #require(QueryCache.key("items:getItem", args: ["id": "\($0)"])) }
    for (index, key) in keys.enumerated() {
      cache.write(Data("\(index)".utf8), account: "alice", key: key)
      cache.flush()
      Thread.sleep(forTimeInterval: 0.02)
    }
    #expect(cache.read(account: "alice", key: keys[0]) == nil)
    #expect(cache.read(account: "alice", key: keys[1]) == Data("1".utf8))
    #expect(cache.read(account: "alice", key: keys[2]) == Data("2".utf8))
  }

  @Test func launchRowsOutliveEviction() throws {
    let cache = QueryCache(directory: directory, maxEntries: 2)
    let user = try #require(QueryCache.key("users:getCurrentUser", args: [:]))
    cache.write(Data("me".utf8), account: "alice", key: user)
    cache.flush()
    for index in 0..<4 {
      let key = try #require(QueryCache.key("items:getItem", args: ["id": "\(index)"]))
      Thread.sleep(forTimeInterval: 0.02)
      cache.write(Data("\(index)".utf8), account: "alice", key: key)
      cache.flush()
    }
    #expect(cache.read(account: "alice", key: user) == Data("me".utf8))
    #expect(cache.read(account: "alice", key: try #require(QueryCache.key("items:getItem", args: ["id": "1"]))) == nil)
    #expect(cache.read(account: "alice", key: try #require(QueryCache.key("items:getItem", args: ["id": "3"]))) == Data("3".utf8))
  }

  @Test func refreshingAnEntryMakesItNewerThanUntouchedEntries() throws {
    defer { try? FileManager.default.removeItem(at: directory) }
    let cache = QueryCache(directory: directory, maxEntries: 2)
    cache.write(Data([1]), account: "alice", key: "first")
    cache.write(Data([2]), account: "alice", key: "second")
    cache.flush()
    let folder = try #require(FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).first)
    for name in ["first", "second"] {
      let file = folder.appending(path: name + ".json")
      try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: 100)], ofItemAtPath: file.path)
    }
    cache.write(Data([3]), account: "alice", key: "first")
    cache.write(Data([4]), account: "alice", key: "third")
    #expect(cache.read(account: "alice", key: "first") == Data([3]))
    #expect(cache.read(account: "alice", key: "second") == nil)
    #expect(cache.read(account: "alice", key: "third") == Data([4]))
  }

  @Test func aPinnedWriteAtLaunchRepairsAnOverfullFolder() throws {
    defer { try? FileManager.default.removeItem(at: directory) }
    let user = try #require(QueryCache.key("users:getCurrentUser", args: [:]))
    let old = QueryCache(directory: directory, maxEntries: 3)
    for key in ["one", "two", "three", user] { old.write(Data([1]), account: "alice", key: key) }
    old.flush()
    let cache = QueryCache(directory: directory, maxEntries: 1)
    cache.write(Data([2]), account: "alice", key: user)
    #expect(cache.read(account: "alice", key: user) == Data([2]))
    let remaining = ["one", "two", "three"].compactMap { cache.read(account: "alice", key: $0) }
    #expect(remaining.count == 1)
  }

  @Test func aPurgedFolderIsRecreatedAndStaysBounded() throws {
    defer { try? FileManager.default.removeItem(at: directory) }
    let cache = QueryCache(directory: directory, maxEntries: 1)
    cache.write(Data([1]), account: "alice", key: "one")
    cache.flush()
    try FileManager.default.removeItem(at: directory)
    cache.write(Data([2]), account: "alice", key: "one")
    #expect(cache.read(account: "alice", key: "one") == Data([2]))
    cache.write(Data([3]), account: "alice", key: "two")
    let remaining = ["one", "two"].compactMap { cache.read(account: "alice", key: $0) }
    #expect(remaining.count == 1)
  }

  @Test func aRoundTripThroughJSONValueDecodesTheSameRows() throws {
    struct Row: Decodable, Equatable {
      let _id: String
      let title: String?
      let lat: Double
      let tags: [String]
      let open: Bool
      let createdAt: Double
    }
    let json = #"[{"_id":"k1","title":null,"lat":30.2672,"tags":["food","café"],"open":true,"createdAt":1765432100123.5}]"#
    let value = try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    let data = try JSONEncoder().encode(value)
    #expect(try JSONDecoder().decode([Row].self, from: data) == JSONDecoder().decode([Row].self, from: Data(json.utf8)))
  }

  @Test func theCachedValueComesFirstAndLiveValuesReplaceIt() throws {
    let live = PassthroughSubject<Int, any Error>()
    let cached = Just<Int?>(1).eraseToAnyPublisher()
    var received: [Int] = []
    var sources: [Bool] = []
    let done = cacheFirst(cached: cached, live: live.eraseToAnyPublisher())
      .sink(receiveCompletion: { _ in }, receiveValue: { received.append($0.value); sources.append($0.cached) })
    live.send(2)
    live.send(3)
    #expect(received == [1, 2, 3])
    #expect(sources == [true, false, false])
    done.cancel()
  }

  @Test func aCachedValueArrivingAfterTheLiveOneIsDropped() throws {
    let live = PassthroughSubject<Int, any Error>()
    let cached = PassthroughSubject<Int?, Never>()
    var received: [Int] = []
    let done = cacheFirst(cached: cached.eraseToAnyPublisher(), live: live.eraseToAnyPublisher())
      .sink(receiveCompletion: { _ in }, receiveValue: { received.append($0.value) })
    live.send(2)
    cached.send(1)
    live.send(3)
    #expect(received == [2, 3])
    done.cancel()
  }

  @Test func aMissingCacheWaitsForTheLiveValue() throws {
    let live = PassthroughSubject<Int, any Error>()
    var received: [Int] = []
    let done = cacheFirst(cached: Just<Int?>(nil).eraseToAnyPublisher(), live: live.eraseToAnyPublisher())
      .sink(receiveCompletion: { _ in }, receiveValue: { received.append($0.value) })
    #expect(received.isEmpty)
    live.send(2)
    #expect(received == [2])
    done.cancel()
  }
}

@MainActor private final class FirstSources {
  var cached: [String: Bool] = [:]
}

@MainActor @Test func sharedListAndTripDetailsAreNeverServedFromDisk() async throws {
  let vault = MemoryVault(AuthTokens(token: jwt(lifetime: 3600, subject: "alice|s1"), refreshToken: "refresh-alice"))
  let session = AuthSession(transport: FakeTransport([.held(SignInResponse(tokens: nil), until: Gate())]), vault: vault,
    launchRefreshWait: .milliseconds(50))
  let cache = QueryCache(directory: URL.temporaryDirectory.appending(path: "query-cache-\(UUID().uuidString)"))
  let backend = try offlineBackend(session, cache: cache)
  await backend.start()
  #expect(backend.userID == "alice")
  let names = ["items:getItem", "sharedLists:getSharedList", "tripPlannerData:getSharedTripPlan"]
  for name in names {
    cache.write(Data(#"{"name":"Lisbon"}"#.utf8), account: "alice", key: try #require(QueryCache.key(name, args: ["id": "1"])))
  }
  cache.flush()
  let sources = FirstSources()
  let readers = names.map { name in
    Task {
      for try await fetched in backend.fetchedQuery(name, with: ["id": "1"], as: JSONValue.self) {
        sources.cached[name] = fetched.cached
        break
      }
    }
  }
  try await Task.sleep(for: .milliseconds(500))
  readers.forEach { $0.cancel() }
  #expect(sources.cached["items:getItem"] == true)
  #expect(sources.cached["sharedLists:getSharedList"] == nil)
  #expect(sources.cached["tripPlannerData:getSharedTripPlan"] == nil)
}

private let staleMapRows = #"[{"itemId":"old","name":"Old","lat":38.7,"lng":-9.1,"city":"Lisbon","kinds":[]}]"#
private let liveMapRows = #"[{"itemId":"new","name":"New","lat":41.1,"lng":-8.6,"city":"Porto","kinds":[]}]"#

@MainActor private func mapPlacesBackend(stale: Bool, ffi: any MobileConvexClientProtocol = OfflineFFI()) async throws -> Backend {
  let vault = MemoryVault(AuthTokens(token: jwt(lifetime: 3600, subject: "alice|s1"), refreshToken: "refresh-alice"))
  let session = AuthSession(transport: FakeTransport([.held(SignInResponse(tokens: nil), until: Gate())]), vault: vault,
    launchRefreshWait: .milliseconds(50))
  let cache = QueryCache(directory: URL.temporaryDirectory.appending(path: "query-cache-\(UUID().uuidString)"))
  let backend = try offlineBackend(session, cache: cache, ffi: ffi)
  await backend.start()
  if stale {
    cache.write(Data(staleMapRows.utf8), account: "alice", key: try #require(QueryCache.key("mapPlaces:listMapPlaces", args: [:])))
    cache.flush()
  }
  return backend
}

@MainActor @Test(.timeLimit(.minutes(1))) func currentSavedMapPlacesWaitsForTheServerOverAStaleCache() async throws {
  let backend = try await mapPlacesBackend(stale: true, ffi: LiveRowsFFI(liveMapRows))
  let fetched = try #require(try await backend.currentSavedMapPlaces(within: 30))
  #expect(fetched.cached == false)
  #expect(fetched.value.map(\.city) == ["Porto"])
}

@MainActor @Test(.timeLimit(.minutes(1))) func aLiveUpdateRetainsTheFullResponseForOtherReaders() async throws {
  struct Item: Decodable { let name: String }
  let response = #"{ "name":"café", "extra": [null, true, 9007199254740993] }"#
  let backend = try await mapPlacesBackend(stale: false, ffi: LiveRowsFFI(response))
  let fetched = try #require(try await backend.current("items:getItem", as: Item.self, within: 30))
  #expect(fetched.value.name == "café")
  let key = try #require(QueryCache.key("items:getItem", args: [:]))
  #expect(backend.cache.read(account: "alice", key: key) == Data(response.utf8))
}

@MainActor @Test(.timeLimit(.minutes(1))) func aLiveNullReplacesAnOptionalCachedValue() async throws {
  let backend = try await mapPlacesBackend(stale: false, ffi: LiveRowsFFI("null"))
  let key = try #require(QueryCache.key("users:getMyFirstName", args: [:]))
  backend.cache.write(Data(#""Alice""#.utf8), account: "alice", key: key)
  let fetched = try #require(try await backend.current("users:getMyFirstName", as: String?.self, within: 30))
  #expect(!fetched.cached)
  #expect(fetched.value == nil)
  #expect(backend.cache.read(account: "alice", key: key) == Data("null".utf8))
}

@MainActor @Test(.timeLimit(.minutes(1)), arguments: ["[", "[{}]", "null"])
func anInvalidUpdateFailsWithoutReplacingTheLastGoodData(_ response: String) async throws {
  let backend = try await mapPlacesBackend(stale: true, ffi: LiveRowsFFI(response))
  let failure = await #expect(throws: (any Error).self) {
    for try await fetched in backend.fetchedQuery("mapPlaces:listMapPlaces", as: [MapPlace.SavedRow].self) {
      #expect(fetched.cached)
    }
  }
  if response == "[" {
    #expect(failure is ClientError)
  } else {
    #expect(failure is DecodingError)
  }
  let key = try #require(QueryCache.key("mapPlaces:listMapPlaces", args: [:]))
  #expect(backend.cache.read(account: "alice", key: key) == Data(staleMapRows.utf8))
}

@MainActor @Test(.timeLimit(.minutes(1))) func currentSavedMapPlacesFallsBackToTheCacheWhenTheServerIsSilent() async throws {
  let backend = try await mapPlacesBackend(stale: true)
  let fetched = try #require(try await backend.currentSavedMapPlaces(within: 0.3))
  #expect(fetched.cached == true)
  #expect(fetched.value.map(\.city) == ["Lisbon"])
}

@MainActor @Test(.timeLimit(.minutes(1))) func currentSavedMapPlacesKeepsTheCacheWhenTheServerAnswersAfterTheDeadline() async throws {
  let backend = try await mapPlacesBackend(stale: true, ffi: LiveRowsFFI(after: .seconds(2), liveMapRows))
  let fetched = try #require(try await backend.currentSavedMapPlaces(within: 0.3))
  #expect(fetched.cached == true)
  #expect(fetched.value.map(\.city) == ["Lisbon"])
}

@MainActor @Test(.timeLimit(.minutes(1))) func currentSavedMapPlacesIsNilWithNoCacheAndNoServer() async throws {
  let backend = try await mapPlacesBackend(stale: false)
  #expect(try await backend.currentSavedMapPlaces(within: 0.3) == nil)
}
