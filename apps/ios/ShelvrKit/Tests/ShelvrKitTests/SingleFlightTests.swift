import Testing
@testable import ShelvrKit

@MainActor private final class Server {
  var sent = 0
  var replies: [CheckedContinuation<Int, Error>] = []

  func call() async throws -> Int {
    sent += 1
    return try await withCheckedThrowingContinuation { replies.append($0) }
  }

  func waitForCall(_ count: Int) async {
    while sent < count || replies.count < count { await Task.yield() }
  }
}

@MainActor @Test func aRetryAfterBackWaitsForTheRequestAlreadySent() async throws {
  let server = Server()
  let flight = SingleFlight<String, Int>()
  let abandoned = Task { await flight.run("Miami, 3 days") { try await server.call() } }
  await server.waitForCall(1)
  abandoned.cancel()
  let retry = Task { await flight.run("Miami, 3 days") { try await server.call() } }
  for _ in 0..<5 { await Task.yield() }
  #expect(server.sent == 1)
  for reply in server.replies { reply.resume(returning: 7) }
  #expect(try await retry.value.get() == 7)
  #expect(try await abandoned.value.get() == 7)
}

@MainActor @Test func aChangedFormOrAFinishedRequestSendsAgain() async throws {
  let server = Server()
  let flight = SingleFlight<String, Int>()
  let first = Task { await flight.run("Miami, 3 days") { try await server.call() } }
  await server.waitForCall(1)
  let changed = Task { await flight.run("Miami, 4 days") { try await server.call() } }
  await server.waitForCall(2)
  server.replies[0].resume(throwing: CancellationError())
  server.replies[1].resume(returning: 4)
  await #expect(throws: CancellationError.self) { try await first.value.get() }
  #expect(try await changed.value.get() == 4)
  let again = Task { await flight.run("Miami, 3 days") { try await server.call() } }
  await server.waitForCall(3)
  server.replies[2].resume(returning: 3)
  #expect(try await again.value.get() == 3)
}
