import ConvexMobile
import ShelvrInbox


public enum SaveSource: String, Sendable {
  case manualLink = "manual_link"
  case photoImport = "photo_import"
  case shareExtension = "share_extension"
  case siri
}

extension Backend {
  public func saveLink(_ url: String, operationID: String, source: SaveSource, analyticsSessionID: String? = nil,
    checkpoint: () throws -> Void = { try Task.checkCancellation() }) async throws -> String {
    try checkpoint()
    var args = ["url": url, "operationId": operationID, "saveSource": source.rawValue]
    args["analyticsSessionId"] = analyticsSessionID
    return try await client.mutation("items:createLinkItem", with: args)
  }

  public func saveNote(_ text: String, operationID: String, source: SaveSource, analyticsSessionID: String?,
    checkpoint: () throws -> Void) async throws {
    try checkpoint()
    var args = ["text": text, "operationId": operationID, "saveSource": source.rawValue]
    args["analyticsSessionId"] = analyticsSessionID
    let _: String = try await client.mutation("items:createNoteItem", with: args)
  }

  public func savePlace(_ place: PickedPlace, operationID: String, source: SaveSource?,
    checkpoint: () throws -> Void = { try Task.checkCancellation() }) async throws {
    try checkpoint()
    var args: [String: ConvexEncodable?] = ["operationId": operationID, "name": place.name, "lat": place.lat,
      "lng": place.lng, "city": place.city]
    if let source { args["saveSource"] = source.rawValue }
    if let address = place.address { args["address"] = address }
    if let category = place.category { args["category"] = category }
    let _: String = try await client.mutation("items:savePickedPlace", with: args)
  }
}
