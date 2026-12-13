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

  public static func replace(token: String?, owner: String?) {
    guard var item = query else { return }
    SecItemDelete(item as CFDictionary)
    guard let token, let owner else { return }
    item[kSecAttrAccount as String] = owner
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    item[kSecValueData as String] = Data(token.utf8)
    SecItemAdd(item as CFDictionary, nil)
  }

  static func token(for owner: String) -> String? {
    guard var item = query else { return nil }
    item[kSecAttrAccount as String] = owner
    item[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data else { return nil }
    return String(data: data, encoding: .utf8)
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
    let rows = spots
    return rows.prefix(expanded ? rows.count : Self.previewLimit)
  }

  public struct Spot: Decodable, Sendable {
    public let name: String
    public let city: String?
    fileprivate var appleId: String?
    fileprivate var lat: Double?
    fileprivate var lng: Double?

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
  public var isSearching: Bool { status == "processing" }
  public var skeletonCount: Int { isSearching && !spots.isEmpty ? max(0, Self.previewLimit - spots.count) : 0 }

  private enum CodingKeys: CodingKey { case status, previewNames, places, cities, placePins }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    status = try values.decode(String.self, forKey: .status)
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
  private let deployment: URL
  private let owner: String
  private let inbox: ShareInbox
  private let token: @Sendable (String) -> String?
  private let send: @Sendable (URLRequest) async throws -> (Data, URLResponse)

  public init?(inbox: ShareInbox, owner: String) {
    guard let raw = Bundle.main.object(forInfoDictionaryKey: "ShelvrConvexURL") as? String,
      let url = URL(string: raw), url.scheme == "https" else { return nil }
    self.init(deployment: url, inbox: inbox, owner: owner, token: ShareAccess.token) {
      try await URLSession.shared.data(for: $0)
    }
  }

  init(deployment: URL, inbox: ShareInbox, owner: String, token: @escaping @Sendable (String) -> String?,
    send: @escaping @Sendable (URLRequest) async throws -> (Data, URLResponse)) {
    self.deployment = deployment
    self.token = token
    self.send = send
    self.owner = owner
    self.inbox = inbox
  }

  public func save(_ link: InboxPayload) async throws -> String {
    try await call("mutation", "items:createLinkItem", [
      "url": link.value, "operationId": link.operationID, "saveSource": "share_extension"
    ])
  }

  public func result(_ id: String) async throws -> ShareResult {
    try await call("query", "items:shareProgress", ["id": id])
  }

  private struct Reply<Value: Decodable>: Decodable {
    let status: String
    let value: Value?
  }

  private func call<Value: Decodable>(_ kind: String, _ path: String, _ args: [String: String]) async throws -> Value {
    try Task.checkCancellation()
    guard let token = token(owner), inbox.activeOwner == owner else {
      throw URLError(.userAuthenticationRequired)
    }
    var request = URLRequest(url: deployment.appending(path: "api").appending(path: kind), timeoutInterval: 4)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["path": path, "args": args, "format": "json"])
    let (data, response) = try await send(request)
    try Task.checkCancellation()
    guard inbox.activeOwner == owner else { throw ShareInboxError.ownerChanged }
    let reply = try JSONDecoder().decode(Reply<Value>.self, from: data)
    guard (response as? HTTPURLResponse)?.statusCode == 200, reply.status == "success",
      let value = reply.value else { throw URLError(.badServerResponse) }
    return value
  }
}
