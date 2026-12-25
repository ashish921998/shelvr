import Testing
@testable import ShelvrKit

@Test func plansOpenOnlyForTheShareThatAskedForThem() {
  #expect(PlansRequest(requested: "link", atStart: "link", refused: ["photo", "link"]) == .showPlans)
  #expect(PlansRequest(requested: "link", atStart: nil, refused: ["link"]) == .showPlans)
  #expect(PlansRequest(requested: "link", atStart: "link", refused: ["photo"]) == .showFailure)
  #expect(PlansRequest(requested: nil, atStart: nil, refused: ["photo"]) == .showFailure)
}

@Test func aPlansRequestThatArrivesMidRetryWaitsForItsOwnRetry() {
  #expect(PlansRequest(requested: "new", atStart: nil, refused: []) == .retryFirst)
  #expect(PlansRequest(requested: "new", atStart: "old", refused: ["old"]) == .retryFirst)
}
