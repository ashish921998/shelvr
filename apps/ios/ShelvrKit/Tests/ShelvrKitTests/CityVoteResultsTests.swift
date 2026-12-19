import Testing
@testable import ShelvrKit

struct CityVoteResultsTests {
  private func results(_ voters: Int, _ scores: [(Int, Int)]) -> CityVotes {
    CityVotes(token: "fixture", voters: voters, expiresAt: 1000, places: scores.enumerated().map { index, score in
      CityVotes.Place(key: "p\(index)", name: "Place \(index)", itemId: "save", picks: score.0, passes: score.1)
    })
  }

  @Test func everyUnanimousPlaceIsShownInBallotOrder() {
    let votes = results(3, [(1, 2), (3, 0), (2, 0), (3, 0), (2, 1)])
    #expect(votes.agreed.map(\.key) == ["p1", "p3"])
    #expect(votes.remaining.map(\.key) == ["p2", "p4", "p0"])
    #expect(votes.unanswered(votes.places[2]) == 1)
    #expect(votes.unanswered(votes.places[4]) == 0)
  }

  @Test func aPartialBallotOrPassPreventsAgreement() {
    let votes = results(2, [(1, 0), (1, 1), (0, 0)])
    #expect(votes.agreed.isEmpty)
    #expect(votes.unanswered(votes.places[2]) == 2)
    #expect(votes.remaining.count == 3)
  }

  @Test func noGroupClaimForZeroOrOneVoter() {
    #expect(results(0, [(0, 0)]).agreed.isEmpty)
    #expect(results(1, [(1, 0)]).agreed.isEmpty)
    #expect(results(2, [(2, 0)]).remaining.isEmpty)
  }

  @Test func twoBranchesCannotStandInForTwoDifferentBallotEntries() {
    let votes = results(2, [(2, 0), (1, 1)])
    let first = CityPlace(itemID: "save", name: "Place 0", lat: 0, lng: 0)
    let branch = CityPlace(itemID: "save", name: "Place 0", lat: 1, lng: 1)
    let second = CityPlace(itemID: "save", name: "Place 1", lat: 2, lng: 2)
    let index = CityVoteIndex([first, branch, second])
    #expect(!votes.sameSelection([first, branch], among: index))
    #expect(votes.sameSelection([second, branch], among: index))
  }

  @Test func photosMatchBothTheSaveAndThePlace() {
    let votes = results(3, [(3, 0)])
    let other = CityPlace(itemID: "other", name: "Place 0", lat: 0, lng: 0)
    let sameSave = CityPlace(itemID: "save", name: "Place 1", lat: 0, lng: 0)
    let match = CityPlace(itemID: "save", name: "Place 0", lat: 0, lng: 0)
    #expect(CityVoteIndex([other, sameSave]).pin(for: votes.places[0]) == nil)
    #expect(CityVoteIndex([other, sameSave, match]).pin(for: votes.places[0]) == match)
    let branch = CityPlace(itemID: "save", name: "Place 0", lat: 1, lng: 1)
    #expect(CityVoteIndex([match, branch]).pin(for: votes.places[0]) == nil)
    let index = CityVoteIndex([match, branch])
    #expect(votes.sameSelection([branch], among: index))
    #expect(votes.sameSelection([match], among: index))
    #expect(!votes.sameSelection([match, branch], among: index))
  }
}
