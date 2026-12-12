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

@Test func stopPhotosRejectNearbyAlternativesAndDistantNamesakes() {
  #expect(FirstPlan.matchesPhoto(name: "Jo’s Café", candidate: "JO'S CAFE", distanceInMeters: 500))
  #expect(!FirstPlan.matchesPhoto(name: "Jo’s Café", candidate: "Jo’s Café West", distanceInMeters: 200))
  #expect(!FirstPlan.matchesPhoto(name: "Bayfront Park", candidate: "Bayfront Park", distanceInMeters: 90000))
  #expect(!FirstPlan.matchesPhoto(name: "", candidate: "", distanceInMeters: 10))
}
