import Testing
@testable import ShelvrKit

@MainActor private final class LookupLog {
  var attempted: [String] = []
  var settled: [String] = []
  var failures = 0
}

private struct Unreachable: Error {}

@MainActor @Test func aLookupThatRunsOutOfTimeStillLetsTheOlderSharesBeLookedUp() async {
  let log = LookupLog()
  await SaveSpotReveal.lookUp(["newest", "middle", "oldest"], deadline: .milliseconds(50), attempt: { share in
    log.attempted.append(share)
    switch share {
    case "newest": try await Task.sleep(for: .seconds(60)); return true
    case "middle": throw Unreachable()
    default: return true
    }
  }, failed: { log.failures += 1 }, settled: { log.settled.append($0) })
  #expect(log.attempted == ["newest", "middle", "oldest"])
  #expect(log.settled == ["newest", "middle", "oldest"])
  #expect(log.failures == 1)
}

@MainActor @Test func aLookupStoppedWhenTheAppLeavesKeepsTheSharesNotYetRevealed() async {
  let log = LookupLog()
  let (started, signal) = AsyncStream<Void>.makeStream()
  let lookup = Task {
    await SaveSpotReveal.lookUp(["newest", "middle", "oldest"], deadline: .seconds(60), attempt: { share in
      log.attempted.append(share)
      guard share != "newest" else { return true }
      signal.yield()
      try await Task.sleep(for: .seconds(60))
      return true
    }, failed: { log.failures += 1 }, settled: { log.settled.append($0) })
  }
  for await _ in started { break }
  lookup.cancel()
  await lookup.value
  #expect(log.attempted == ["newest", "middle"])
  #expect(log.settled == ["newest"])
  #expect(log.failures == 0)
}
