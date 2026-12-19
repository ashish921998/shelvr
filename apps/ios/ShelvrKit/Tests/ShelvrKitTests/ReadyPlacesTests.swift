import Foundation
import Testing

@testable import ShelvrKit

private let unready = #"{"version":"1","ready":false,"places":[]}"#
private let ready = #"{"version":"2","ready":true,"places":[{"name":"Tasca"}]}"#

@MainActor @Test(.timeLimit(.minutes(1))) func readyPlacesSkipsAReadingThatIsNotReady() async throws {
  let backend = try offlineBackend(ffi: LiveRowsFFI(unready, ready))
  #expect(try await backend.readyPlaces("save", within: 30)?.version == "2")
}

@MainActor @Test(.timeLimit(.minutes(1))) func readyPlacesIsNilWhenNothingIsReadyInTime() async throws {
  let backend = try offlineBackend(ffi: LiveRowsFFI(unready))
  #expect(try await backend.readyPlaces("save", within: 0.3) == nil)
}

@MainActor @Test(.timeLimit(.minutes(1))) func readyPlacesIsNilWhenTheReadyReadingArrivesAfterTheDeadline() async throws {
  let backend = try offlineBackend(ffi: LiveRowsFFI(after: .seconds(2), ready))
  #expect(try await backend.readyPlaces("save", within: 0.3) == nil)
}

@MainActor @Test(.timeLimit(.minutes(1))) func readyPlacesStopsWaitingWhenItsCallerIsCancelled() async throws {
  let backend = try offlineBackend()
  let clock = ContinuousClock()
  let started = clock.now
  let waiting = Task { try await backend.readyPlaces("save", within: 10) }
  try await Task.sleep(for: .milliseconds(100))
  waiting.cancel()
  #expect(try await waiting.value == nil)
  #expect(clock.now - started < .seconds(5))
}
