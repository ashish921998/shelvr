import Foundation

public enum PlanRoutes {
  public static func listID(_ link: AppLink) -> String? {
    guard let value = link.query.first(where: { $0.name == "listId" })?.value, !value.isEmpty else { return nil }
    return value
  }

  public static func savedDateID(_ link: AppLink) -> String? {
    guard link.path == ["date-plan"], let value = link.query.first(where: { $0.name == "saved" })?.value, !value.isEmpty else { return nil }
    return value
  }

  public static func tripSetup(_ link: AppLink) -> (city: String, listID: String?)? {
    guard link.path == ["new-trip"] else { return nil }
    let city = link.query.first(where: { $0.name == "city" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let list = listID(link)
    if list != nil, city.isEmpty { return nil }
    return (city, list)
  }

  public static func needsLoadedPlan(_ link: AppLink) -> Bool {
    !allowedWithoutPersonalAccess(link)
  }

  public static func proPlacement(_ link: AppLink) -> String? {
    switch link.path {
    case ["edit-save-places"]: "edit_places"
    case ["date-plan"] where listID(link) == nil && savedDateID(link) == nil: "make_plan"
    case ["new-trip"] where listID(link) == nil: "plan_trip"
    default: nil
    }
  }

  public static func allowedWithoutPersonalAccess(_ link: AppLink) -> Bool {
    switch link.path.first {
    case "add-trip-stop", "shared-trip-links", "profile", "settings", "support", "paywall", "list-invite",
      "passport-invite", "shared-lists", "shared-list", "collections", "trip-plan":
      true
    case "date-plan", "go-out", "new-trip", "add-list-place":
      listID(link) != nil
    default: false
    }
  }
}
