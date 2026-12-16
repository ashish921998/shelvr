import Foundation
import Testing
@testable import ShelvrKit

private func place(_ name: String, city: String? = nil, lat: Double? = nil, lng: Double? = nil, appleId: String? = nil) -> EditablePlace {
  EditablePlace(name: name, city: city, lat: lat, lng: lng, appleId: appleId, category: nil)
}

private func stage(_ pin: EditablePlace) -> StagedPin { SpotRemoval.stage(pin, among: []) }

private extension SpotRemoval {
  static func kept(_ places: [EditablePlace], removing removed: [EditablePlace]) -> [EditablePlace] {
    kept(places, removing: removed.map { stage($0, among: places) })
  }
}

private let taco = place("Taco Bar", city: "Austin", lat: 30.27, lng: -97.74)
private let cafe = place("Cafe", lat: 30.28, lng: -97.75, appleId: "apple-1")
private let listed = [taco, place("Cafe (renamed by Apple)", city: "Austin", lat: 30.28, lng: -97.75, appleId: "apple-1"), place("Bakery", city: "Austin")]

@Test func removalDropsOnlyTheRemovedSpotsInOrder() {
  #expect(SpotRemoval.kept(listed, removing: [taco]) == [listed[1], listed[2]])
  #expect(SpotRemoval.kept(listed, removing: [cafe]) == [listed[0], listed[2]])
  #expect(SpotRemoval.kept(listed, removing: [place("Taco Bar", city: "Austin", lat: 31, lng: -97.74)]) == listed)
}

@Test func removalNeverMatchesAnotherVenueByPointWhenEitherHasAnAppleId() {
  let bare = place("Uchi", lat: 1, lng: 2)
  let venue = place("Uchi", lat: 1, lng: 2, appleId: "venue")
  #expect(SpotRemoval.kept([bare, venue], removing: [bare]) == [venue])
  #expect(SpotRemoval.kept([bare, venue], removing: [venue]) == [bare])
}

@Test func removalDropsTheRemovedSpotsUnpinnedLabelButNotAnotherBranch() {
  let joes = place("Joe's, Carmine St", lat: 40.73, lng: -74)
  let places = [taco, place("taco bar, East Austin", city: "Austin"), place("Taco Barn"), joes, place("Joe's, Broadway"), place("Joe's, Carmine St")]
  #expect(SpotRemoval.kept(places, removing: [taco, joes]) == [places[2], places[4]])
}

@Test func removalKeepsAnotherCitysLabelWithTheSameArea() {
  let joes = place("Joe's, Broadway", city: "New York", lat: 40.76, lng: -73.98)
  let boston = place("Joe's, Broadway", city: "Boston")
  let newYork = place("Joe's, Broadway", city: "New York")
  #expect(SpotRemoval.kept([joes, boston, newYork], removing: [joes]) == [boston])
}

@Test func removalKeepsBranchLabelsAPinWithoutAnAreaCannotTellApart() {
  let joes = place("Joe's", city: "New York", lat: 40.73, lng: -74)
  let carmine = place("Joe's, Carmine St", city: "New York")
  let broadway = place("Joe's, Broadway, New York", city: "New York")
  let bare = place("Joe's", city: "New York")
  #expect(SpotRemoval.kept([joes, carmine, broadway, bare], removing: [joes]) == [carmine, broadway])
  #expect(SpotRemoval.kept([joes, carmine, bare], removing: [joes]).isEmpty)
}

@Test func removalReadsCitiesInLabels() {
  #expect(SpotRemoval.kept([taco, place("Taco Bar, Dallas")], removing: [taco]) == [place("Taco Bar, Dallas")])
  let places = [taco, place("Taco Bar, Austin"), place("Taco Bar")]
  #expect(SpotRemoval.kept(places, removing: [taco]) == [places[2]])
  let alfama = [place("Tigre, Alfama, Lisbon"), place("Tigre, Alfama, Porto"), place("Tigre, Baixa")]
  #expect(SpotRemoval.kept(alfama, removing: [place("Tigre, Alfama", city: "Lisbon", lat: 38.71, lng: -9.13)]) == [alfama[1], alfama[2]])
  #expect(SpotRemoval.kept(alfama, removing: [place("Tigre", city: "Lisbon", lat: 38.72, lng: -9.14)]) == [alfama[1], alfama[2]])
}

private func list(_ version: String, _ places: [EditablePlace], ready: Bool = true) throws -> SavePlaces {
  let json = try JSONEncoder().encode(places)
  let body = "{\"version\":\"\(version)\",\"ready\":\(ready),\"places\":\(String(decoding: json, as: UTF8.self))}"
  return try JSONDecoder().decode(SavePlaces.self, from: Data(body.utf8))
}

private actor Writes {
  var calls: [(places: [String], version: String)] = []
  var saved: [[EditablePlace]] = []
  var failures: Int
  init(failing: Int) { failures = failing }
  func record(_ places: [EditablePlace], _ version: String) throws {
    calls.append((places.map(\.name), version))
    saved.append(places)
    if failures > 0 { failures -= 1; throw CancellationError() }
  }
}

@Test func removalWriteRetriesOnceAgainstAFreshList() async throws {
  let lists = [try list("v1", listed), try list("v2", listed + [place("Late")])]
  var reads = 0
  let writes = Writes(failing: 1)
  let ok = await SpotRemoval.write([stage(taco)], list: { defer { reads += 1 }; return lists[reads] }, save: { try await writes.record($0, $1) })
  #expect(ok)
  let calls = await writes.calls
  #expect(calls.map(\.version) == ["v1", "v2"])
  #expect(calls.last?.places == ["Cafe (renamed by Apple)", "Bakery", "Late"])
}

@Test func removalWriteReportsFailureAfterTwoAttemptsAndSkipsUnchangedOrBusyLists() async throws {
  let writes = Writes(failing: 2)
  #expect(!(await SpotRemoval.write([stage(taco)], list: { try list("v1", listed) }, save: { try await writes.record($0, $1) })))
  #expect(await writes.calls.count == 2)
  let idle = Writes(failing: 0)
  #expect(await SpotRemoval.write([stage(place("Gone", lat: 0, lng: 0))], list: { try list("v1", listed) }, save: { try await idle.record($0, $1) }))
  #expect(!(await SpotRemoval.write([stage(taco)], list: { try list("v1", listed, ready: false) }, save: { try await idle.record($0, $1) })))
  #expect(!(await SpotRemoval.write([stage(taco)], list: { nil }, save: { try await idle.record($0, $1) })))
  #expect(await idle.calls.isEmpty)
}

@Test func removalWriteStopsWhenCancelled() async {
  let task = Task {
    var reads = 0
    let ok = await SpotRemoval.write([stage(taco)], list: {
      reads += 1
      withUnsafeCurrentTask { $0?.cancel() }
      throw CancellationError()
    }, save: { _, _ in })
    return (ok, reads)
  }
  let (ok, reads) = await task.value
  #expect(!ok)
  #expect(reads == 1)
}

@Test func removalFollowsAPinThatGainsAnAppleIdButNotAnotherVenueAtThePoint() async {
  let bare = place("Uchi", city: "Austin", lat: 30.26, lng: -97.75)
  let other = place("Uchi", city: "Austin", lat: 30.26, lng: -97.75, appleId: "venue-b")
  let staged = SpotRemoval.stage(bare, among: [bare, other])
  let identified = place("Uchi", city: "Austin", lat: 30.26, lng: -97.75, appleId: "venue-a")
  #expect(SpotRemoval.samePin(identified, staged))
  #expect(!SpotRemoval.samePin(other, staged))
  let writes = Writes(failing: 0)
  let ok = await SpotRemoval.write([staged], list: { try list("v2", [identified, other]) }, save: { try await writes.record($0, $1) })
  #expect(ok)
  #expect(await writes.saved == [[other]])
}

@Test func removalMatchesASingleCitySavesCitylessPinToItsFilledInCity() {
  let shown = place("Cafe", lat: 1, lng: 1)
  let listed = [place("Cafe", city: "Lisbon", lat: 1, lng: 1), place("Bar", city: "Lisbon", lat: 1, lng: 2)]
  #expect(SpotRemoval.kept(listed, removing: [SpotRemoval.stage(shown, among: [shown])]) == [listed[1]])
}
