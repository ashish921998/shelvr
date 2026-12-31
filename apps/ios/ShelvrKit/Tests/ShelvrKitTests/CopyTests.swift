import Foundation
import Testing

@testable import ShelvrInbox

struct CopyTests {
  static let locales = URL(filePath: #filePath)
    .deletingLastPathComponent().appending(path: "../../../../../locales").standardized

  @Test(arguments: [
    (["en-US"], "en"),
    (["fr-CA"], "fr-CA"),
    (["fr-BE"], "fr"),
    (["pt-PT"], "pt-BR"),
    (["es-419"], "es"),
    (["zh-Hans-CN", "de-AT"], "de"),
    (["ja_JP"], "ja"),
    (["en-US-u-ca-gregory"], "en"),
    (["zh-Hant-TW"], "en"),
  ])
  func resolvesLikeTheExpoApp(tags: [String], locale: String) {
    #expect(Copy.resolve(tags) == locale)
  }

  @Test func namesAPlaceCategoryOnlyWhenTheCatalogHasIt() {
    let copy = Copy(locale: "en", messages: ["placeCategory.cafe": "Café"])
    #expect(copy.placeCategory("Cafe") == "Café")
    #expect(copy.placeCategory("cafe") == "Café")
    #expect(copy.placeCategory("Spaceport") == nil)
    #expect(copy.placeCategory("") == nil)
    #expect(copy.placeCategory(nil) == nil)
  }

  @Test func fillsNamedValues() {
    let copy = Copy(locale: "en", messages: ["legal.consent": "Agree to %{terms} and %{privacy}."])
    #expect(copy("legal.consent", ["terms": "Terms", "privacy": "Privacy"]) == "Agree to Terms and Privacy.")
    #expect(copy("missing.key") == "missing.key")
  }

  @Test func everyCatalogTheAppShipsIsReadable() throws {
    for locale in Copy.supportedLocales {
      let data = try Data(contentsOf: Self.locales.appending(path: "\(locale).json"))
      let catalog = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
      #expect(catalog["account.apple"] is String, "\(locale) has no account.apple")
    }
  }

  @Test func everyKeyTheAppUsesIsInTheEnglishCatalog() throws {
    let english = try #require(
      try JSONSerialization.jsonObject(with: Data(contentsOf: Self.locales.appending(path: "en.json")))
        as? [String: Any])
    let app = Self.locales.appending(path: "../apps/ios/Shelvr").standardized
    let files = try #require(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
      .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
    #expect(files.isEmpty == false)
    for file in files {
      let source = try String(contentsOf: file, encoding: .utf8)
      for match in source.matches(of: /copy\("([A-Za-z0-9_.]+)"/) {
        #expect(english[String(match.1)] != nil, "\(file.lastPathComponent) uses missing key \(match.1)")
      }
    }
  }
}

@Test func rendersPluralFormsFromTheShippedCatalogs() throws {
  let bundle = try #require(Bundle(url: CopyTests.locales))
  for locale in Copy.supportedLocales {
    let copy = Copy(bundle: bundle, preferredLanguages: [locale], formattingLocale: Locale(identifier: locale))
    let key = "homePlaces.spotCount"
    let forms = try #require(Copy.catalog(locale, in: bundle)[key]?.forms)
    for (count, base) in [(0, "other"), (1, "one"), (2, "other"), (1_000_000, "other")] {
      let form = switch locale {
      case "ja", "ko": "other"
      case "fr", "fr-CA", "pt-BR": count == 0 ? "one" : base
      default: base
      }
      let million = ["es", "es-MX", "fr", "fr-CA", "pt-BR"].contains(locale) && count == 1_000_000
      let expected = try #require(forms[million ? "many" : form])
      let formatted = count.formatted(.number.locale(Locale(identifier: locale)))
      #expect(copy(key, count: count) == expected.replacingOccurrences(of: "%{formattedCount}", with: formatted))
    }
  }
}

@Test func keepsIndianNumberGroupingWhenFallingBackToEnglish() throws {
  let copy = Copy(bundle: try #require(Bundle(url: CopyTests.locales)), preferredLanguages: ["hi-IN"])
  #expect(copy("homePlaces.spotCount", count: 1_234_567) == "12,34,567 places")
}

@Test func spanishMillionUsesTheDistinctManyForm() throws {
  let bundle = try #require(Bundle(url: CopyTests.locales))
  let copy = Copy(bundle: bundle, preferredLanguages: ["es-ES"])
  let forms = try #require(Copy.catalog("es", in: bundle)["reminder.tripEveBody"]?.forms)
  #expect(forms["other"] != forms["many"])
  let expected = try #require(forms["many"])
  let values = ["city": "Madrid"]
  #expect(copy("reminder.tripEveBody", count: 1_000_000, values) == expected
    .replacingOccurrences(of: "%{formattedCount}", with: 1_000_000.formatted(.number.locale(Locale(identifier: "es-ES"))))
    .replacingOccurrences(of: "%{city}", with: "Madrid"))
}

@Test(arguments: [0, 3, 5])
func voteSelectionShowsTheCurrentCountAndLimit(_ selected: Int) throws {
  let bundle = try #require(Bundle(url: CopyTests.locales))
  let copy = Copy(bundle: bundle, preferredLanguages: ["en"])
  #expect(copy("plan.askSelected", ["selected": String(selected), "limit": "5"]) == "\(selected) of 5 selected")
}

@Test func theWaitingMessageCountsOneLinkAndSeveral() throws {
  let copy = Copy(bundle: try #require(Bundle(url: CopyTests.locales)), preferredLanguages: ["en-US"])
  #expect(copy("share.linksWaiting", count: 1) == "1 link is waiting")
  #expect(copy("share.linksWaiting", count: 9) == "9 links are waiting")
  #expect(copy("share.itemsWaiting", count: 1) == "1 item is waiting")
  #expect(copy("share.itemsWaiting", count: 9) == "9 items are waiting")
}
