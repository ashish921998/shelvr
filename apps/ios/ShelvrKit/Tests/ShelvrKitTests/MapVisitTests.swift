import Testing
@testable import ShelvrKit

private func pin(_ item: String, _ name: String, lat: Double = 1, apple: String? = nil) -> MapPlace {
  MapPlace(source: .saved(itemID: item), name: name, lat: lat, lng: 2, appleId: apple,
    city: nil, category: nil, cuisine: nil, kinds: [.coffee])
}

@Test func aSaveKeepsItsScopeWhileWaitingForPlacesAndVisits() {
  let filters = MapFilters(went: .want, scope: .save("one"))
  let tea = pin("one", "Tea")
  let coffee = pin("one", "Coffee")
  let saved = [tea, coffee, pin("two", "Cake")]
  let mark = MapVisit(key: "tea", name: nil, spots: nil)

  #expect(filters.effective(saved: nil, visits: [mark]) == MapFilters(scope: .save("one")))
  #expect(filters.effective(saved: [], visits: [mark]) == MapFilters())

  let waiting = MapScene(saved: saved, discover: [], visits: [], filters: filters)
  #expect(waiting.filters == MapFilters(scope: .save("one")))
  #expect(!waiting.showsWentSwitch)
  #expect(waiting.visible == [tea, coffee])

  let loaded = MapScene(saved: saved, discover: [], visits: [mark], filters: filters)
  #expect(loaded.filters == filters)
  #expect(loaded.visited == [tea.id])
  #expect(loaded.visible == [coffee])
}

@Test func aVisitMatchesTheNearestBranchBeforeTheSaveFilterIsApplied() {
  let far = pin("one", "Tea", lat: 1.002)
  let near = pin("two", "Tea", lat: 1.001)
  let saved = [far, near]
  let visits = [MapVisit(key: "tea", name: nil, spots: [.init(lat: 1.0009, lng: 2, appleId: nil)])]
  let filters = MapFilters(went: .went, scope: .save("one"))
  let scoped = MapScene(saved: saved, discover: [], visits: visits, filters: filters)
  #expect(scoped.filters == MapFilters(scope: .save("one")))
  #expect(scoped.visited.isEmpty)
  #expect(scoped.visible == [far])

  let missing = filters.scoped(.save("removed"))
  let fallback = MapScene(saved: saved, discover: [], visits: visits, filters: missing)
  #expect(fallback.filters == MapFilters(went: .went))
  #expect(fallback.visited == [near.id])
  #expect(fallback.visible == [near])
}

@Test func aVisitFollowsTheSameVenueIDAcrossSavesButNeverIntoDiscover() {
  let original = pin("one", "Tea", apple: "A")
  let renamed = pin("two", "Tea Room", apple: "A")
  let saved = [original, renamed]
  let visits = [MapVisit(key: "tea", name: nil, spots: nil)]
  let filters = MapFilters(went: .went, scope: .save("two"))
  let scoped = MapScene(saved: saved, discover: [], visits: visits, filters: filters)
  #expect(scoped.visited == [renamed.id])
  #expect(scoped.filters == filters)
  #expect(scoped.visible == [renamed])

  let discover = MapScene(saved: saved, discover: [], visits: visits, filters: filters.scoped(.discover))
  #expect(discover.visited.isEmpty)
  #expect(discover.filters == MapFilters(scope: .discover))
}
