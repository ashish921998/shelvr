import Testing
import ShelvrKit

@Test func recentSearchesKeepThreeDistinctTermsAndAllowRemoval() {
  var history = RecentSearches()
  for term in ["tea", "cafe", "garden", "museum", "  Cafe ", "  "] {
    history.record(term)
  }
  #expect(history.terms == ["Cafe", "museum", "garden"])
  history.remove("museum")
  #expect(history.terms == ["Cafe", "garden"])
}

@Test func librarySearchPreservesLegacySearchRedirectsAndRequiresPersonalAccess() throws {
  #expect(AppLink.librarySearch == AppLink("/library-search"))
  #expect(!PlanRoutes.allowedWithoutPersonalAccess(.librarySearch))
  let legacy = try #require(AppLink("/search?query=tea"))
  #expect(legacy == AppLink("/home"))
}
