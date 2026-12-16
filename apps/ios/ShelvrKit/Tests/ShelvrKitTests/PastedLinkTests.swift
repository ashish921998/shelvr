import ConvexMobile
import Testing
@testable import ShelvrKit

@Test func extractsTheSameLinksAsTheExpoField() {
  for (input, expected) in [
    ("https://example.com/a!", "https://example.com/a!"),
    ("  bücher.de  ", "bücher.de"),
    ("Read this https://example.org/Function_(math)).", "https://example.org/Function_(math)"),
    ("See https://example.org/x. https://example.org/y", "https://example.org/x"),
    ("See example.com or https://example.org/y", "https://example.org/y")
  ] {
    #expect(PastedLink(input)?.url == expected)
  }
  for invalid in ["see example.com later", "hello", "  "] { #expect(PastedLink(invalid) == nil) }
}

@Test func retriesOnlyReuseAnOperationForTheSameLink() throws {
  let first = try #require(PastedLink("example.com"))
  #expect(PastedLink(" example.com ", retrying: first)?.operationID == first.operationID)
  #expect(PastedLink("example.org", retrying: first)?.operationID != first.operationID)
}

@Test func distinguishesPlanDenialsFromTransientFailures() {
  #expect(SaveFailure(ClientError.ConvexError(data: #"{"code":"pro_required","message":"Pro required"}"#)) == .proRequired)
  #expect(SaveFailure(ClientError.ServerError(msg: "network")) == .other)
}

@Test func aPlanCutOffByTheConnectionIsAConnectionFailure() {
  for message in ["Connection lost while action was in flight", "Authentication changed before the request completed"] {
    #expect(PastedLink.planningFailure(ClientError.ServerError(msg: message)) == "connection")
  }
  #expect(PastedLink.planningFailure(ClientError.ServerError(msg: "network")) == "error")
  #expect(PastedLink.planningFailure(ClientError.ConvexError(data: #"{"kind":"RateLimited"}"#)) == "rate_limited")
}

@Test func aSearchCutOffByTheConnectionIsSentOnceMore() async throws {
  final class Attempts: @unchecked Sendable { var count = 0 }
  func search(failing errors: [any Error]) async throws -> (String, Int) {
    let attempts = Attempts()
    let found = try await retryingLostConnection {
      attempts.count += 1
      if attempts.count <= errors.count { throw errors[attempts.count - 1] }
      return "Lisbon"
    }
    return (found, attempts.count)
  }
  let lost = ClientError.ServerError(msg: "Connection lost while action was in flight")
  #expect(try await search(failing: []) == ("Lisbon", 1))
  #expect(try await search(failing: [lost]) == ("Lisbon", 2))
  await #expect(throws: ClientError.self) { try await search(failing: [lost, lost]) }
  await #expect(throws: ClientError.self) { try await search(failing: [ClientError.ServerError(msg: "network")]) }
}
