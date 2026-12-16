import Foundation
import Testing
@testable import ShelvrKit

@Test func namesNormalizeLikeTheServer() {
  #expect(PlaceIdentity.words("Hotel ﬁore") == ["hotel", "fiore"])
  #expect(PlaceIdentity.words("Café² ①") == ["cafe2", "1"])
  #expect(PlaceIdentity.words("ร้านกาแฟ") == ["รานกาแฟ"])
  #expect(PlaceIdentity.key("Ca🅐fe") == "cafe")
  #expect(PlaceIdentity.key("ΤΑΒΕΡΝΑ ΝΙΚΟΣ") == "ταβερνανικος")
  #expect(PlaceIdentity.key("ΤΑΒΕΡΝΑ ΝΙΚΟΣ") == PlaceIdentity.key("Ταβέρνα Νίκος"))
  #expect(PlaceIdentity.words("Ab\0cd ef") == ["ab", "cd", "ef"])
  #expect(PlaceIdentity.nameWithin("ﬁore", "Hotel Fiore"))
  #expect(!PlaceIdentity.nameWithin("", "Hotel Fiore"))
}

@Test func aLigatureNamesakeIsOnePlaceForTheTripAndTheEvening() throws {
  let trip = try JSONDecoder().decode(CityTrip.self, from: Data("""
    {"city":"Lisbon","days":[[{"_id":"stop","name":"Hotel Fiore","lat":0,"lng":0}]],"unplanned":[]}
    """.utf8))
  #expect(TripEdit.alreadyOnTrip(TripSearchPlace(name: "ﬁore", lat: 0, lng: 0.0009), trip: trip))

  func stop(_ slot: String, _ name: String, _ lng: Double) -> EveningStop {
    EveningStop(slot: slot, source: "saved", itemId: nil, name: name, lat: 0, lng: lng, appleId: nil, area: nil, why: nil)
  }
  #expect(!stop("first", "Hotel Fiore", 0).pairs(with: stop("second", "ﬁore", 0.0009)))
  #expect(stop("first", "Hotel Fiore", 0).pairs(with: stop("second", "Taberna", 0.0009)))
}

@Test func aSharedListPlaceDropsSymbolsFromItsNameLikeTheServer() throws {
  let place = try JSONDecoder().decode(SharedListDetail.Place.self, from: Data("""
    {"_id":"one","name":"Ca🅐fe","city":"Lisboa","addedByYou":true,"isNew":false,"lat":38.72,"lng":-9.14}
    """.utf8))
  #expect(place.matches(name: "Cafe", lat: 38.7201, lng: -9.14, apple: nil, item: nil))
  #expect(!place.matches(name: "Cafe", lat: 38.73, lng: -9.14, apple: nil, item: nil))
}

@Test func namesSplitKeyAndMatchAsTheServerRecorded() throws {
  struct Place: Decodable { let name: String; let lat: Double; let lng: Double }
  struct Name: Decodable { let name: String; let words: [String]; let key: String }
  struct Namesake: Decodable { let a: Place; let b: Place; let same: Bool }
  struct Vectors: Decodable { let names: [Name]; let namesakes: [Namesake] }
  let url = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../TestData/place-identity.json")
  let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
  for name in vectors.names {
    #expect(PlaceIdentity.words(name.name) == name.words, "\(name.name)")
    #expect(PlaceIdentity.key(name.name) == name.key, "\(name.name)")
  }
  for pair in vectors.namesakes {
    #expect(PlaceIdentity.nearNamesake(pair.a.name, pair.a.lat, pair.a.lng, pair.b.name, pair.b.lat, pair.b.lng) == pair.same,
      "\(pair.a.name) / \(pair.b.name)")
  }
}
