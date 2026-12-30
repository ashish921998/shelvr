import Combine
import ConvexMobile
import CryptoKit
import Foundation
import Synchronization

public final class QueryCache: Sendable {
  public static let browsing: Set<String> = [
    "items:listItemsPage", "items:listCities", "items:getItem", "items:listCitySaves",
    "mapPlaces:listMapPlaces", "places:inArea",
    "placeVisits:listVisits", "placeVisits:listPassportStamps", "placeVisits:cityCompletion",
    "placeVisits:listBadgeStamps", "placeVisits:passportTogether", "cityStamps:listCityStamps",
    "tripPlannerData:listTripPlans", "tripPlannerData:getTripPlan",
    "tripPlannerData:tripSavePlaces", "tripPlannerData:listTripsStarting",
    "savedDatePlans:listDatePlansBetween", "datePlanData:listDateKinds", "planShares:cityPlanVotes",
    "sharedLists:listSharedLists",
    "users:getCurrentUser", "users:getMyFirstName",
    "subscriptions:getEntitlement", "freeSaves:getFreeSaves",
  ]

  static let pinned: Set<String> = [
    "users:getCurrentUser", "users:getMyFirstName", "subscriptions:getEntitlement", "freeSaves:getFreeSaves",
  ]
  private static let pinnedPrefix = "pinned-"

  private let directory: URL
  private let maxEntries: Int
  private let queue = DispatchQueue(label: "app.shelvr.query-cache", qos: .utility)
  private let checkedFolder = Mutex<URL?>(nil)

  public init(directory: URL, maxEntries: Int = 400) {
    self.directory = directory
    self.maxEntries = maxEntries
  }

  public static func key(_ name: String, args: [String: ConvexEncodable?]) -> String? {
    var parts = [name]
    for (field, value) in args.sorted(by: { $0.key < $1.key }) {
      guard let encoded = try? value?.convexEncode() ?? "null",
        let parsed = try? JSONSerialization.jsonObject(with: Data(encoded.utf8), options: .fragmentsAllowed),
        let canonical = try? JSONSerialization.data(withJSONObject: parsed, options: [.sortedKeys, .fragmentsAllowed])
      else { return nil }
      parts.append(field + "=" + String(decoding: canonical, as: UTF8.self))
    }
    return (pinned.contains(name) ? pinnedPrefix : "") + Self.digest(parts.joined(separator: "\u{0}"))
  }

  func read(account: String, key: String) -> Data? {
    queue.sync { try? Data(contentsOf: folder(account).appending(path: key + ".json")) }
  }

  func write(_ data: Data, account: String, key: String) {
    queue.async { [self] in
      let folder = folder(account)
      let file = folder.appending(path: key + ".json")
      let replacing = FileManager.default.fileExists(atPath: file.path)
      if !replacing { try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
      guard (try? data.write(to: file, options: Self.writing)) != nil else { return }
      if replacing || key.hasPrefix(Self.pinnedPrefix), checkedFolder.withLock({ $0 == folder }) { return }
      let checked = evict(in: folder)
      checkedFolder.withLock { $0 = checked ? folder : nil }
    }
  }

  func cached<T: Decodable>(_ type: T.Type, account: String, key: String) -> AnyPublisher<T?, Never> {
    Deferred {
      Future<T?, Never> { [self] promise in
        promise(.success(read(account: account, key: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) }))
      }
    }
    .subscribe(on: DispatchQueue.global(qos: .userInitiated))
    .eraseToAnyPublisher()
  }

  static func decoded<T: Decodable>(_ values: AnyPublisher<Data, any Error>, as type: T.Type)
    -> AnyPublisher<(value: T, data: Data), any Error> {
    values.tryMap { data -> (value: T, data: Data) in
      let decoder = JSONDecoder()
      do {
        return (try decoder.decode(type, from: data), data)
      } catch {
        guard (try? decoder.decode(JSONValue.self, from: data)) != nil else {
          throw ClientError.InternalError(msg: error.localizedDescription)
        }
        throw error
      }
    }
    .eraseToAnyPublisher()
  }

  static func live<T>(_ values: AnyPublisher<T, any Error>) -> AnyPublisher<Fetched<T>, any Error> {
    values.map { Fetched(value: $0, cached: false) }.eraseToAnyPublisher()
  }

  static func values<T>(of fetched: AnyPublisher<Fetched<T>, any Error>) -> AnyPublisher<T, any Error> {
    fetched.map { $0.value }.eraseToAnyPublisher()
  }

  public func keep(only account: String?) {
    queue.async { [self] in
      checkedFolder.withLock { $0 = nil }
      let kept = account.map(folder)?.lastPathComponent
      let folders = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
      for folder in folders where folder.lastPathComponent != kept { try? FileManager.default.removeItem(at: folder) }
    }
  }

  public func flush() { queue.sync {} }

  private func evict(in folder: URL) -> Bool {
    let keys: [URLResourceKey] = [.contentModificationDateKey]
    guard let all = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys) else { return false }
    let files = all.filter { !$0.lastPathComponent.hasPrefix(Self.pinnedPrefix) }
    guard files.count > maxEntries else { return true }
    let dated = files.map { ($0, (try? $0.resourceValues(forKeys: Set(keys)))?.contentModificationDate ?? .distantPast) }
    var removedAll = true
    for (file, _) in dated.sorted(by: { $0.1 < $1.1 }).prefix(files.count - maxEntries) {
      do { try FileManager.default.removeItem(at: file) }
      catch { removedAll = false }
    }
    return removedAll
  }

  private func folder(_ account: String) -> URL { directory.appending(path: Self.digest(account), directoryHint: .isDirectory) }

  #if os(iOS)
    private static let writing: Data.WritingOptions = [.atomic, .completeFileProtection]
  #else
    private static let writing: Data.WritingOptions = .atomic
  #endif

  private static func digest(_ text: String) -> String {
    SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
  }
}

enum JSONValue: Codable, Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSONValue])
  case object([String: JSONValue])

  init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() { self = .null }
    else if let value = try? container.decode(Bool.self) { self = .bool(value) }
    else if let value = try? container.decode(Double.self) { self = .number(value) }
    else if let value = try? container.decode(String.self) { self = .string(value) }
    else if let value = try? container.decode([JSONValue].self) { self = .array(value) }
    else { self = .object(try container.decode([String: JSONValue].self)) }
  }

  func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case let .bool(value): try container.encode(value)
    case let .number(value): try container.encode(value)
    case let .string(value): try container.encode(value)
    case let .array(value): try container.encode(value)
    case let .object(value): try container.encode(value)
    }
  }
}

public struct Fetched<Value> {
  public let value: Value
  public let cached: Bool
}

extension Fetched: Sendable where Value: Sendable {}

private enum CacheFirstSource<T> {
  case cache(T?)
  case live(T)
}

func cacheFirst<T>(cached: AnyPublisher<T?, Never>, live: AnyPublisher<T, any Error>) -> AnyPublisher<Fetched<T>, any Error> {
  cached.map(CacheFirstSource.cache).setFailureType(to: (any Error).self)
    .merge(with: live.map(CacheFirstSource.live))
    .scan((live: false, value: Fetched<T>?.none)) { state, next in
      switch next {
      case let .live(value): (true, Fetched(value: value, cached: false))
      case let .cache(value): (state.live, state.live ? nil : value.map { Fetched(value: $0, cached: true) })
      }
    }
    .compactMap(\.value)
    .eraseToAnyPublisher()
}
