import CryptoKit
import Foundation

public enum StarterCity {
  public static let limit = 3
  public static let fallback = "austin"

  public static func key(_ account: String) -> String { "swift.starterCity." + account }

  public static func ordered(_ ids: [String], first: String?) -> [String] {
    guard let first, ids.contains(first) else { return ids }
    return [first] + ids.filter { $0 != first }
  }

  public static func previewed(_ city: String?) -> String { city ?? fallback }

  public static func shows(saveCount: Int, cached: Bool) -> Bool { !cached && saveCount < limit }

  public static func isSaved(_ url: URL, among saved: [String?]) -> Bool {
    let target = linkKey(url.absoluteString)
    return saved.contains { $0.map(linkKey) == target }
  }

  public static func pick(_ ids: [String], stored: String?) -> String? {
    ids.first { $0 == stored }
  }

  public static func saveOperation(for reel: URL, owner: String) -> String {
    let key = owner + ":" + linkKey(reel.absoluteString)
    return "link:starter:" + SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  public static func pendingOperation(for reel: URL, handoff: Data?) -> String? {
    guard let handoff, let pending = try? JSONDecoder().decode(OnboardingHandoff.self, from: handoff),
      let link = pending.url, isSaved(reel, among: [link.absoluteString]) else { return nil }
    return pending.operation
  }

  public static func queuedOperation(for reel: URL, among queued: [(link: String, operationID: String)]) -> String? {
    queued.first { isSaved(reel, among: [$0.link]) }?.operationID
  }

  static func linkKey(_ link: String) -> String {
    guard let parts = URLComponents(string: link), let host = parts.host?.lowercased() else { return link }
    let segments = parts.path.split(separator: "/").map(String.init)
    if host == "instagram.com" || host.hasSuffix(".instagram.com") || host == "instagr.am",
      let index = segments.firstIndex(where: { ["reel", "reels", "p", "tv"].contains($0.lowercased()) }),
      index + 1 < segments.count {
      return "instagram:" + segments[index + 1]
    }
    let bare = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    let path = parts.path.hasSuffix("/") ? String(parts.path.dropLast()) : parts.path
    return bare + path
  }
}
