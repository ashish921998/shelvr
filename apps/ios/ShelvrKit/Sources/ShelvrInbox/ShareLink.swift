import Foundation
import Security

public enum ShareAccess {
  private static var query: [String: Any]? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "ShelvrAppGroup") as? String else { return nil }
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccessGroup as String: group,
      kSecAttrService as String: "app.shelvr.share.access"
    ]
  }

  private struct Credential: Codable {
    let subject: String
    let token: String
  }

  public static func clear() {
    guard let item = query else { return }
    SecItemDelete(item as CFDictionary)
  }

  public static func store(token: String, owner: String, subject: String) throws {
    guard var item = query, subject.hasPrefix(owner + "|") else { throw URLError(.userAuthenticationRequired) }
    let data = try JSONEncoder().encode(Credential(subject: subject, token: token))
    item[kSecAttrAccount as String] = owner
    let fields: [String: Any] = [
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecValueData as String: data
    ]
    var status = SecItemUpdate(item as CFDictionary, fields as CFDictionary)
    if status == errSecItemNotFound { status = SecItemAdd(item.merging(fields) { $1 } as CFDictionary, nil) }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
  }

  public static func token(for owner: String, subject: String? = nil) -> String? {
    guard var item = query else { return nil }
    item[kSecAttrAccount as String] = owner
    item[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data, let record = try? JSONDecoder().decode(Credential.self, from: data),
      record.subject.hasPrefix(owner + "|"), subject == nil || subject == record.subject else { return nil }
    return record.token
  }

  static func invalidate(token: String, owner: String) {
    guard var item = query, Self.token(for: owner) == token else { return }
    item[kSecAttrAccount as String] = owner
    SecItemDelete(item as CFDictionary)
  }
}

extension InboxPayload {
  public static func socialLink(in payloads: [Self]) -> Self? {
    guard payloads.count == 1, let link = payloads.first, link.kind == .link,
      let host = URL(string: link.value)?.host?.lowercased(),
      ["instagram.com", "tiktok.com"].contains(where: { host == $0 || host.hasSuffix("." + $0) })
    else { return nil }
    return link
  }
}

public struct ShareResult: Decodable, Sendable {
  public static let previewLimit = 3
  public var hiddenCount: Int { max(0, spots.count - Self.previewLimit) }

  public func visibleSpots(expanded: Bool) -> ArraySlice<Spot> {
    let rows = awaitsPins ? spots : spots.filter(\.isMapped) + spots.filter { !$0.isMapped }
    return rows.prefix(expanded ? rows.count : Self.previewLimit)
  }

  public var mappedCount: Int { spots.count(where: \.isMapped) }

  public var mappedCity: String? {
    let cities = spots.filter(\.isMapped).map(\.city)
    guard let first = cities.first ?? nil,
      cities.allSatisfy({ $0?.caseInsensitiveCompare(first) == .orderedSame }) else { return nil }
    return first
  }

  public struct Spot: Decodable, Sendable {
    public let name: String
    public let city: String?
    fileprivate var appleId: String?
    fileprivate var lat: Double?
    fileprivate var lng: Double?
    public private(set) var category: String?
    fileprivate var cuisine: String?

    public var isMapped: Bool { lat != nil }
    public var emoji: String? { PlaceGlyph.emoji(category: category, cuisine: cuisine) }

    fileprivate var nameKey: String {
      let key = name.decomposedStringWithCompatibilityMapping.lowercased()
        .unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) && !CharacterSet.nonBaseCharacters.contains($0) }
      return key.isEmpty ? name : String(key)
    }

    fileprivate func matches(_ other: Spot) -> Bool {
      if let appleId, let otherID = other.appleId { return appleId == otherID }
      guard nameKey == other.nameKey else { return false }
      if let city, let otherCity = other.city, city.caseInsensitiveCompare(otherCity) != .orderedSame { return false }
      if let lat, let lng, let otherLat = other.lat, let otherLng = other.lng {
        return lat == otherLat && lng == otherLng
      }
      return true
    }
  }

  public let status: String
  public let spots: [Spot]
  public let partial: Bool
  public let placesSkipped: Bool
  public var isSearching: Bool { status == "processing" }
  public internal(set) var pinsChecked = false
  var awaitsPins: Bool { !pinsChecked && !spots.contains { $0.lat != nil } }
  public var unmappedCount: Int { awaitsPins ? 0 : spots.count { $0.lat == nil } }
  public var skeletonCount: Int { isSearching && !spots.isEmpty ? max(0, Self.previewLimit - spots.count) : 0 }

  private enum CodingKeys: CodingKey { case status, previewNames, places, cities, placePins, partial, placesSkipped }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    status = try values.decode(String.self, forKey: .status)
    partial = try status == "ready" && values.decodeIfPresent(Bool.self, forKey: .partial) == true
    placesSkipped = try status == "ready" && values.decodeIfPresent(Bool.self, forKey: .placesSkipped) == true
    guard status == "processing" || status == "ready" else { spots = []; return }
    let searching = status == "processing"
    let names = try values.decodeIfPresent([String].self, forKey: searching ? .previewNames : .places) ?? []
    let cities = try values.decodeIfPresent([String].self, forKey: .cities) ?? []
    let pins = searching ? [] : try values.decodeIfPresent([Spot].self, forKey: .placePins) ?? []
    let byName = Dictionary(grouping: pins, by: \.nameKey)
    var rows: [Spot] = []
    var seen = Set<String>()
    for name in names {
      let spot = Spot(name: name, city: cities.count == 1 ? cities.first : nil)
      guard seen.insert(spot.nameKey).inserted else { continue }
      for candidate in byName[spot.nameKey] ?? [spot] where !rows.contains(where: candidate.matches) {
        rows.append(candidate)
      }
    }
    for pin in pins where !seen.contains(pin.nameKey) && !rows.contains(where: pin.matches) {
      rows.append(pin)
    }
    spots = searching ? Array(rows.prefix(Self.previewLimit)) : rows
  }
}

public struct ShareLinkClient: Sendable {
  struct ProgressUnavailable: Error {}

  private let deployment: URL
  private let owner: String
  private let inbox: ShareInbox
  private let token: @Sendable (String) -> String?
  private let invalidate: @Sendable (String, String) -> Void
  private let send: @Sendable (URLRequest) async throws -> (Data, URLResponse)

  var isCurrentOwner: Bool { inbox.activeOwner == owner }

  public init?(inbox: ShareInbox, owner: String) {
    guard let raw = Bundle.main.object(forInfoDictionaryKey: "ShelvrConvexURL") as? String,
      let url = URL(string: raw), let site = Self.site(for: url) else { return nil }
    self.init(deployment: site, inbox: inbox, owner: owner, token: { ShareAccess.token(for: $0) }) {
      try await URLSession.shared.data(for: $0)
    }
  }

  static func site(for url: URL) -> URL? {
    guard let host = url.host() else { return nil }
    #if DEBUG && targetEnvironment(simulator)
    if host == "127.0.0.1", url.port == 3210 { return URL(string: "http://127.0.0.1:3211") }
    #endif
    guard url.scheme == "https", host.hasSuffix(".convex.cloud") else { return nil }
    return URL(string: "https://" + host.dropLast(".cloud".count) + ".site")
  }

  init(deployment: URL, inbox: ShareInbox, owner: String, token: @escaping @Sendable (String) -> String?,
    invalidate: @escaping @Sendable (String, String) -> Void = ShareAccess.invalidate,
    send: @escaping @Sendable (URLRequest) async throws -> (Data, URLResponse)) {
    self.deployment = deployment
    self.token = token
    self.invalidate = invalidate
    self.send = send
    self.owner = owner
    self.inbox = inbox
  }

  private struct Acceptance: Decodable { let saved: Bool }

  public func save(_ link: InboxPayload) async throws {
    let result: Acceptance = try await call("link", [
      "url": link.value, "operationId": link.operationID, "kind": "link"
    ])
    guard result.saved else { throw URLError(.badServerResponse) }
  }

  public func result(_ operationID: String) async throws -> ShareResult {
    try await call("progress", ["operationId": operationID])
  }

  private func call<Value: Decodable>(_ path: String, _ args: [String: String]) async throws -> Value {
    try Task.checkCancellation()
    guard let token = token(owner), inbox.activeOwner == owner else {
      throw URLError(.userAuthenticationRequired)
    }
    var request = URLRequest(url: deployment.appending(path: "share").appending(path: path), timeoutInterval: 4)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONEncoder().encode(args)
    let (data, response) = try await send(request)
    try Task.checkCancellation()
    guard inbox.activeOwner == owner else { throw ShareInboxError.ownerChanged }
    let status = (response as? HTTPURLResponse)?.statusCode
    if status == 401 { invalidate(token, owner) }
    if path == "progress", let status, [400, 401, 403, 404, 410].contains(status) {
      throw ProgressUnavailable()
    }
    guard status == 200 else { throw URLError(.badServerResponse) }
    return try JSONDecoder().decode(Value.self, from: data)
  }
}
