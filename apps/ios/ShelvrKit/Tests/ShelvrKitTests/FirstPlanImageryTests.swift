import Foundation
import Testing
@testable import ShelvrKit

@Test func coverFollowsBothTheCityAndTheChosenActivity() throws {
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("../../../Shelvr/PlanPictures")
  var progress = OnboardingProgress()
  progress.choose(goal: "date")
  progress.city = "miami"
  #expect(FirstPlan(progress).coverImages == ["plan-coffee", "library-city-miami"])
  for style in FirstPlan.Style.allCases {
    progress.style = style
    let pictures = FirstPlan(progress).coverImages
    #expect(pictures == ["plan-" + style.rawValue, "library-city-miami"])
    let data = try Data(contentsOf: folder.appendingPathComponent(pictures[0] + ".jpg"))
    #expect(data.starts(with: [0xff, 0xd8, 0xff]))
  }
  progress.choose(goal: "travel")
  #expect(FirstPlan(progress).coverImages == ["library-city-austin", "plan-sights"])
  progress.city = "miami"
  for focus in FirstPlan.Focus.allCases {
    progress.focus = focus
    let plan = FirstPlan(progress)
    let restored = try JSONDecoder().decode(FirstPlan.self, from: JSONEncoder().encode(plan))
    #expect(restored.coverImages == ["library-city-miami", "plan-" + focus.rawValue])
    let data = try Data(contentsOf: folder.appendingPathComponent(restored.coverImages[1] + ".jpg"))
    #expect(data.starts(with: [0xff, 0xd8, 0xff]))
  }
}

@Test func stopArtworkBelongsToTheItineraryAndShipsOffline() throws {
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("../../../Shelvr")
  let data = try Data(contentsOf: folder.appendingPathComponent("FirstPlans.json"))
  let cities = try JSONDecoder().decode([String: FirstPlan.City].self, from: data)
  let pictures = folder.appendingPathComponent("StopPictures")
  var used = Set<String>()
  for (city, plan) in cities {
    let stops = Set(plan.days.flatMap { $0 } + [plan.dinner, plan.drinks, plan.dessert, plan.walk,
      plan.lunch, plan.supper, plan.brunch, plan.coffee])
    for (name, image) in plan.photos ?? [:] {
      #expect(stops.contains(name) && plan.icons?[name] == nil, "\(city): \(name)")
      let file = image + ".jpg"
      let bytes = try Data(contentsOf: pictures.appendingPathComponent(file))
      #expect(bytes.starts(with: [0xff, 0xd8, 0xff]))
      used.insert(file)
    }
    for (name, icon) in plan.icons ?? [:] {
      #expect(stops.contains(name) && MapPlace.stopIcon(icon) != nil, "\(city): \(name)")
    }
  }
  let bundled = try FileManager.default.contentsOfDirectory(atPath: pictures.path).filter { $0.hasSuffix(".jpg") }
  #expect(used == Set(bundled))
  let miami = try #require(cities["miami"])
  #expect(miami.photos?["Wynwood Walls"] == "stop-wynwood-walls")
  #expect(FirstPlan.Stop("onboarding.sceneLunch", "Coyo Taco Wynwood").icon(in: miami) == "🌮")
  #expect(miami.photos?["Pérez Art Museum Miami"] == "stop-pamm")
}
