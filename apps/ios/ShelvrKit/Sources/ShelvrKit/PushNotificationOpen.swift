import Foundation

public struct PushNotificationOpen: Sendable {
  public let link: AppLink
  public let properties: [String: String]
  public let registrationID: String?

  public static func registrationID(in userInfo: [AnyHashable: Any]) -> String? {
    payload(userInfo)["registrationId"] as? String
  }

  private static func payload(_ userInfo: [AnyHashable: Any]) -> [AnyHashable: Any] {
    let body = userInfo["body"] as? [AnyHashable: Any]
    return body?["url"] is String ? (body ?? userInfo) : userInfo
  }

  public init?(userInfo: [AnyHashable: Any]) {
    let payload = Self.payload(userInfo)
    guard let url = payload["url"] as? String, let link = AppLink(url) else { return nil }

    let kinds: Set<String> = ["weekly_shelf", "trip_eve", "plan_vote", "read_reminder",
      "cook_reminder", "visit_reminder", "trial_reminder", "trial_nudge", "support_reply"]
    let kind = payload["kind"] as? String ?? ""
    let id = payload["notificationId"] as? String ?? ""
    let isTrial = kind == "trial_reminder" || kind == "trial_nudge"
    let isSafeID = id.wholeMatch(of: /[A-Za-z0-9_-]{1,63}/) != nil ||
      (isTrial && id.wholeMatch(of: /shelvr\.trial-[a-z0-9-]{1,40}/) != nil)
    self.link = link
    registrationID = payload["registrationId"] as? String
    properties = [
      "notification_kind": kinds.contains(kind) ? kind : "unknown",
      "notification_id": isSafeID ? id : ""
    ]
  }
}

public struct PushNotificationOpenBuffer {
  private var pending: [[String: String]] = []
  public private(set) var reconciled = false

  public init() {}

  public mutating func record(_ properties: [String: String]) -> [String: String]? {
    if reconciled { return properties }
    pending.append(properties)
    return nil
  }

  public mutating func reconcile() -> [[String: String]] {
    reconciled = true
    defer { pending.removeAll() }
    return pending
  }
}
