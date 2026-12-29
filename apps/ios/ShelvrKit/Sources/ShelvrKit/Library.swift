import ShelvrInbox
import Combine
import ConvexMobile
import Foundation

public protocol HasCover {
  var imageUrl: String? { get }
  var heroImageUrl: String? { get }
}

extension HasCover {
  public var coverSource: String? { imageUrl ?? heroImageUrl }
  public var coverURL: URL? { coverSource.flatMap(URL.init(string:)) }
}

public struct LibrarySave: Decodable, Identifiable, Sendable, HasCover {
  public let _id: String
  public let _creationTime: Double
  public let fixtureKey: String?
  public let title: String?
  public let siteName: String?
  public let url: String?
  public let cities: [String]?
  public let places: [String]?
  public let type: String?
  public let status: String
  public let imageUrl: String?
  public let heroImageUrl: String?
  public let failureReason: String?
  public let enrichment: String?
  public let placesSkipped: Bool?
  public let description: String?
  public let content: String?
  public let note: String?
  public let processingStartedAt: Double?
  public let products: [LibraryProduct]?
  public let media: [LibraryMedia]?
  public let articleMedia: [LibraryMedia]?
  public let placePins: [EditablePlace]?

  public var id: String { _id }
  public var created: Date { Date(timeIntervalSince1970: _creationTime / 1000) }
  public var needsReview: Bool {
    status == "failed" || (status == "ready" && (cities ?? []).isEmpty)
  }

  public func name(copy: Copy) -> String {
    [title, siteName, url.flatMap { URL(string: $0)?.host }].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .first { !$0.isEmpty } ?? copy("homePlaces.untitled")
  }

  public func heading(copy: Copy) -> String {
    name(copy: copy).replacing(/(\p{Latin})(['’])(?=\p{Latin})/) { "\($0.1)\u{2060}\($0.2)\u{2060}" }
  }

  public static func days(_ saves: [Self], calendar: Calendar = .current) -> [(Date, [Self])] {
    let groups = Dictionary(grouping: saves) { calendar.startOfDay(for: $0.created) }
    return groups.keys.sorted(by: >).map { day in
      let rows = groups[day] ?? []
      return (day, rows.filter { $0.status == "processing" } + rows.filter { $0.status != "processing" })
    }
  }
}

public struct LibraryPage: Decodable, Sendable {
  public let page: [LibrarySave]
  public let continueCursor: String
  public let isDone: Bool
}

public struct CitySearchPages {
  private var pages: [String?: LibraryPage] = [:]
  public private(set) var cursors: [String?] = [nil]
  public private(set) var matches: [LibrarySave]?

  public init() {}

  public mutating func receive(_ page: LibraryPage, after cursor: String?) throws {
    guard cursors.contains(cursor) else { return }
    pages[cursor] = page
    var wanted: [String?] = [nil]
    var visited: Set<String?> = [nil]
    var seen = Set<String>()
    var rows: [LibrarySave] = []
    matches = nil
    while let key = wanted.last, let current = pages[key] {
      rows += current.page.filter { seen.insert($0.id).inserted }
      if current.isDone || rows.count >= 50 {
        matches = Array(rows.prefix(50))
        break
      }
      guard visited.insert(current.continueCursor).inserted else { throw CocoaError(.coderReadCorrupt) }
      wanted.append(current.continueCursor)
    }
    pages = pages.filter { visited.contains($0.key) }
    cursors = wanted
  }
}

public struct LibraryCity: Decodable, Identifiable, Sendable {
  public let city: String
  public let count: Int
  public let placeCount: Int?
  public let visitedCount: Int?
  public let cover: String?
  public let photo: String?

  public var id: String { city }
}

extension LibraryCity {
  public init(named city: String) {
    self.city = city
    count = 0
    placeCount = nil
    visitedCount = nil
    cover = nil
    photo = nil
  }
}

extension [LibraryCity] {
  public var withPlaces: [LibraryCity] { filter { $0.placeCount != 0 } }
}

public enum LibrarySearchState: Sendable {
  case loading, items(String, [LibrarySave], city: String? = nil), failure(String, city: String? = nil)

  public enum Display: Sendable {
    case loading, items([LibrarySave]), failure
  }

  public func display(for query: String, city: String? = nil) -> Display {
    switch self {
    case let .items(term, rows, scope) where term == query && scope == city: .items(rows)
    case let .failure(term, scope) where term == query && scope == city: .failure
    default: .loading
    }
  }
}

extension LibrarySave {
  public enum SocialSite: String, Sendable {
    case instagram = "Instagram"
    case tiktok = "TikTok"
  }

  public var socialSite: SocialSite? {
    guard let host = sourceURL?.host?.lowercased() else { return nil }
    if host == "instagram.com" || host.hasSuffix(".instagram.com") || host == "instagr.am" || host == "www.instagr.am" {
      return .instagram
    }
    if host == "tiktok.com" || host.hasSuffix(".tiktok.com") { return .tiktok }
    return nil
  }

  public static func placeholder(title: String, city: String) -> Self {
    Self(_id: "placeholder", _creationTime: 0, fixtureKey: nil, title: title, siteName: nil, url: nil,
      cities: [city], places: nil, type: nil, status: "ready", imageUrl: nil, heroImageUrl: nil,
      failureReason: nil, enrichment: nil, placesSkipped: nil, description: nil, content: nil, note: nil, processingStartedAt: nil,
      products: nil, media: nil, articleMedia: nil, placePins: nil)
  }

  public var sourceURL: URL? {
    guard let raw = url, let url = URL(string: raw),
      ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil else { return nil }
    return url
  }

  public static func inCity(_ saves: [Self], _ city: String?) -> [Self] {
    guard let city else { return saves }
    return saves.filter { $0.inCity(city) }
  }

  public static func ranked(_ saves: [Self], for query: String) -> [Self] {
    let key = searchKey(query)
    guard !key.isEmpty else { return saves }
    func tier(_ save: Self) -> Int {
      let title = searchKey(save.title ?? "")
      return title == key ? 0 : title.hasPrefix(key) ? 1 : 2
    }
    return saves.enumerated().sorted { (tier($0.element), $0.offset) < (tier($1.element), $1.offset) }.map(\.element)
  }

  public func inCity(_ city: String) -> Bool {
    let key = PassportSection.cityKey(city)
    return cities?.contains { PassportSection.cityKey($0) == key } == true
  }

  private static func searchKey(_ text: String) -> String {
    text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
      .split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }
}

extension LibraryCity {
  public static func coverName(_ city: String) -> String {
    let name = city.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
      .lowercased().replacingOccurrences(of: "ø", with: "o").split { !$0.isLetter && !$0.isNumber }.joined(separator: "-")
    let aliases = ["nyc": "new-york", "new-york-city": "new-york", "la": "los-angeles", "sf": "san-francisco",
      "lisboa": "lisbon", "praha": "prague", "roma": "rome", "milano": "milan", "firenze": "florence",
      "kobenhavn": "copenhagen", "vegas": "las-vegas"]
    return aliases[name] ?? name
  }

  public func coverCandidates(curated: URL?) -> [URL] {
    let cover = self.cover.flatMap(URL.init(string:))
    let photo = self.photo.flatMap(URL.init(string:))
    var seen = Set<URL>()
    return [cover != photo ? cover : nil, curated, photo ?? cover].compactMap { $0 }.filter { seen.insert($0).inserted }
  }

  public func sceneryCandidates(curated: URL?) -> [URL] {
    var seen = Set<URL>()
    return [curated, photo.flatMap(URL.init(string:))].compactMap { $0 }.filter { seen.insert($0).inserted }
  }
}

extension Backend {
  public func searchLibrary(_ query: String) -> some AsyncSequence<[LibrarySave], any Error> {
    self.query("items:searchItemCards", with: ["query": query], as: [LibrarySave].self)
  }

  public func searchLibrary(_ term: String, in city: String, after cursor: String?) -> some AsyncSequence<LibraryPage, any Error> {
    var args = Self.libraryPageArgs(after: cursor)
    args["query"] = term
    args["city"] = city
    return query("items:searchCityItemsPage", with: args, as: LibraryPage.self)
  }

  public func libraryPage(after cursor: String?, live: Bool = false) -> some AsyncSequence<LibraryPage, any Error> {
    query("items:listItemsPage", with: Self.libraryPageArgs(after: cursor), as: LibraryPage.self, live: live)
  }

  public func fetchedLibraryPage(after cursor: String?) -> some AsyncSequence<Fetched<LibraryPage>, any Error> {
    fetchedQuery("items:listItemsPage", with: Self.libraryPageArgs(after: cursor), as: LibraryPage.self)
  }

  private static func libraryPageArgs(after cursor: String?) -> [String: ConvexEncodable?] {
    let options: [String: ConvexEncodable?] = ["numItems": 40.0, "cursor": cursor]
    return ["paginationOpts": options]
  }

  public func libraryCities() -> some AsyncSequence<[LibraryCity], any Error> {
    query("items:listCities", as: [LibraryCity].self)
  }

  public func fetchedLibraryCities() -> some AsyncSequence<Fetched<[LibraryCity]>, any Error> {
    fetchedQuery("items:listCities", as: [LibraryCity].self)
  }

  public func librarySave(id: String) -> some AsyncSequence<LibrarySave?, any Error> {
    query("items:getItem", with: ["id": id], as: LibrarySave?.self)
  }
}

public struct LibraryProduct: Decodable, Sendable {
  public let title: String
  public let url: String
  public let price: String?
}

public struct LibraryMedia: Decodable, Sendable {
  public let imageUrl: String
}
