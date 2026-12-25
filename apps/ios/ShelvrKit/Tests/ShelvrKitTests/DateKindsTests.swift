import Foundation
import Testing
@testable import ShelvrKit

private let everyKind = ["classic", "lowkey", "surprise"]

@Test func dateKindsOfferNothingWhileLoadingAndEveryKindAfterAFailure() {
  #expect(everyKind.filter(DateKinds.loading.offers).isEmpty)
  #expect(everyKind.filter(DateKinds.only(["lowkey"]).offers) == ["lowkey"])
  #expect(everyKind.filter(DateKinds.only(["classic", "lowkey"]).offers) == everyKind)
  #expect(everyKind.filter(DateKinds.only([]).offers).isEmpty)
  #expect(everyKind.filter(DateKinds.all.offers) == everyKind)
}

@Test func aReviewedCityIsAddedOnlyWhenOpenAndNotAlreadyListed() throws {
  func answer(_ json: String) throws -> CuratedCity { try JSONDecoder().decode(CuratedCity.self, from: Data(json.utf8)) }
  let lisbon = try answer(#"{"open":true,"city":"Lisbon"}"#)
  #expect(lisbon.adds(to: ["Porto"]) == "Lisbon")
  #expect(lisbon.adds(to: ["lisbon"]) == nil)
  #expect(try answer(#"{"open":true,"city":null}"#).adds(to: []) == nil)
  #expect(try answer(#"{"open":false,"city":"Lisbon"}"#).adds(to: []) == nil)
}

@MainActor private final class Seen { var states: [DateKinds] = [] }

@MainActor @Test func aSlowFirstAnswerOffersNoKindUntilItArrives() async {
  let (results, answer) = AsyncThrowingStream<[String], any Error>.makeStream()
  let seen = Seen()
  let watching = Task { await DateKinds.watch(results) { seen.states.append($0) } }
  for _ in 0..<1000 where seen.states.isEmpty { await Task.yield() }
  #expect(seen.states == [.loading])
  answer.yield(["lowkey"])
  for _ in 0..<1000 where seen.states.count < 2 { await Task.yield() }
  #expect(seen.states == [.loading, .only(["lowkey"])])
  answer.finish()
  await watching.value
}

@MainActor @Test func aFailedAnswerOffersEveryKind() async {
  let (results, answer) = AsyncThrowingStream<[String], any Error>.makeStream()
  let seen = Seen()
  let watching = Task { await DateKinds.watch(results) { seen.states.append($0) } }
  answer.finish(throwing: URLError(.notConnectedToInternet))
  await watching.value
  #expect(seen.states == [.loading, .all])
}

@MainActor @Test func anErrorAfterTheAnswerKeepsTheAnswer() async {
  let (results, answer) = AsyncThrowingStream<[String], any Error>.makeStream()
  let seen = Seen()
  let watching = Task { await DateKinds.watch(results) { seen.states.append($0) } }
  answer.yield(["lowkey"])
  answer.finish(throwing: URLError(.notConnectedToInternet))
  await watching.value
  #expect(seen.states.last == .only(["lowkey"]))
}
