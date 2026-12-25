import Foundation
import Testing
@testable import ShelvrKit

@Test func resolvesInstalledAppLinks() {
  let cases: [([String], [String])] = [
    (["/", "shelvr://", "shelvr:///", "/map/", "/(map)", "/(app)/(tabs)/(map)"], ["map"]),
    (["/space/abc", "/digest/d1?from=push", "/(app)/(tabs)/(spaces)", "/(tabs)/(search)",
      "/new-space", "/manage-spaces?itemId=1", "/camera", "/trip/abc", "/plan/abc",
      "/(app)/plan/abc", "shelvr://space/abc", "shelvr-dev:///digest/d1?x=1",
      "shelvr://save-with-siri", "shelvr://SAVE-WITH-SIRI", "/Plan/abc"], ["home"]),
    (["/passport", "/(passport)", "/(app)/(tabs)/(passport)"], ["passport"]),
    (["shelvr://auth/callback?code=test", "shelvr-preview:///auth/callback?code=test",
      "https://tryshelvr.app/auth/callback", "https://shelvr-web.vercel.app/auth/callback"], ["sign-in"]),
    (["https://tryshelvr.app/l/token/", "shelvr:///l/token", "shelvr://list-invite/token"], ["list-invite", "token"]),
    (["https://shelvr-web.vercel.app/passport/token", "shelvr://passport-invite/token"], ["passport-invite", "token"]),
    (["shelvr://expo-sharing"], ["share"]),
    (["/trip-plan/abc"], ["trip-plan", "abc"]),
    (["/passport/abc"], ["passport", "abc"]),
    (["/city/New%20York"], ["city", "New York"]),
    (["/item/abc"], ["item", "abc"])
  ]
  for (inputs, expected) in cases {
    for input in inputs { #expect(AppLink(input)?.path == expected) }
  }
  for name in ["spaceship", "maple", "planner", "add", "passport-card", "date-plan", "plan-gate"] {
    #expect(AppLink("/" + name)?.path == [name])
  }
  #expect(AppLink("shelvr-preview://plans?operation=share:9D0E")?.plansOperation == "share:9D0E")
  #expect(AppLink("shelvr-preview://map?operation=share:9D0E")?.plansOperation == nil)
  #expect(AppLink("shelvr://expo-sharing", onboarded: false)?.path == ["onboarding"])
}

@Test func carriesNavigationParametersOnly() {
  #expect(AppLink("/?city=A%2BB&city=Lisbon#x")?.query == [
    URLQueryItem(name: "city", value: "A+B"), URLQueryItem(name: "city", value: "Lisbon")
  ])
  #expect(AppLink("/#x")?.fragment == "x")
  #expect(AppLink("shelvr://auth/callback?code=test")?.query == [])
  #expect(AppLink("shelvr://digest/abc?from=push")?.query == [])
  for input in ["https://example.com/auth/callback", "http://tryshelvr.app/l/t", "//example.com", "random"] {
    #expect(AppLink(input) == nil)
  }
}

@Test func passportAndListActionLinksKeepTheirDestinationArguments() {
  let routes = ["already-been", "next-to-stamp", "city-stamps", "city-card", "add-list-place"]
  for route in routes {
    let link = AppLink("shelvr-preview:///" + route + "?city=New%20York&listId=ref")
    #expect(link?.path == [route])
    #expect(link?.query.first { $0.name == "city" }?.value == "New York")
    #expect(link?.query.first { $0.name == "listId" }?.value == "ref")
  }
}

@Test func builtLinksMatchTheLinksTheScreensUsedToSpellOut() throws {
  let day = try #require(PlanDay("2026-12-05"))
  #expect(AppLink.item("k17abc") == AppLink("/item/k17abc"))
  #expect(AppLink.item("k17abc", from: "home") == AppLink("/item/k17abc?from=home"))
  for name in ["Barcelona", "New York", "Málaga", "São Paulo", "Rock/Roll", "Zürich 2", "Saint-Étienne"] {
    let encoded = try #require(name.addingPercentEncoding(withAllowedCharacters: .alphanumerics))
    #expect(AppLink.city(name) == AppLink("/city/" + encoded))
    #expect(AppLink.city(name).path == ["city", name])
  }
  func spelled(_ path: String, _ items: [(String, String)]) -> AppLink? {
    var parts = URLComponents()
    parts.path = path
    parts.queryItems = items.map { URLQueryItem(name: $0.0, value: $0.1) }
    return parts.string.flatMap { AppLink($0) }
  }
  for city in ["Barcelona", "New York", "Málaga", "Rock/Roll"] {
    #expect(AppLink.datePlan(city: city, date: day) == spelled("/date-plan", [("city", city), ("date", "2026-12-05")]))
    #expect(AppLink.goOut(city: city) == spelled("/go-out", [("city", city)]))
  }
  #expect(AppLink.goOut(date: day) == spelled("/go-out", [("date", "2026-12-05")]))
}

@Test func planStartsOpenTheDatePlannerForAnEveningAndTheTripSetupForDays() throws {
  let day = try #require(PlanDay("2026-12-05"))
  #expect(AppLink.plan(.evening(day), city: "New York") == AppLink("/date-plan?city=New%20York&date=2026-12-05"))
  #expect(AppLink.plan(.trip(nil), city: "Kyoto") == AppLink("/new-trip?city=Kyoto"))
  #expect(AppLink.plan(.evening(day), city: "Kyoto", listID: "l1") == AppLink("/date-plan?city=Kyoto&date=2026-12-05&listId=l1"))
  #expect(AppLink.plan(.trip(nil), city: "Kyoto", listID: "l1") == AppLink("/new-trip?city=Kyoto&listId=l1"))
}
