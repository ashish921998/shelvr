import Testing
@testable import ShelvrKit

@MainActor private final class LookupLog {
  var attempted: [String] = []
  var opened: [String] = []
  var settled: [String] = []
  var pending: [String] = []
  var failures = 0
}

private struct Unreachable: Error {}

@MainActor @Test func aLookupThatRunsOutOfTimeStillLetsTheOlderSharesBeLookedUp() async {
  let log = LookupLog()
  await SaveSpotReveal.lookUp(["newest", "middle", "oldest"], deadline: .milliseconds(50), attempt: { share, open in
    log.attempted.append(share)
    switch share {
    case "newest": try await Task.sleep(for: .seconds(60))
    case "middle": throw Unreachable()
    default: break
    }
    if open() { log.opened.append(share) }
  }, failed: { log.failures += 1 }, settled: { log.settled.append($0) })
  #expect(log.attempted == ["newest", "middle", "oldest"])
  #expect(log.opened == ["oldest"])
  #expect(log.settled == ["newest", "middle", "oldest"])
  #expect(log.failures == 1)
}

@MainActor @Test func aLookupPastItsDeadlineCannotOpenItsShareLate() async {
  let log = LookupLog()
  await SaveSpotReveal.lookUp(["slow"], deadline: .milliseconds(50), attempt: { share, open in
    try? await Task.sleep(for: .seconds(60))
    if open() { log.opened.append(share) }
  }, failed: { log.failures += 1 }, settled: { log.settled.append($0) })
  #expect(log.opened.isEmpty)
  #expect(log.settled == ["slow"])
  #expect(log.failures == 0)
}

@MainActor @Test func aLookupStoppedWhenTheAppLeavesKeepsTheSharesNotYetRevealed() async {
  let log = LookupLog()
  let (started, signal) = AsyncStream<Void>.makeStream()
  let lookup = Task {
    await SaveSpotReveal.lookUp(["newest", "middle", "oldest"], deadline: .seconds(60), attempt: { share, open in
      log.attempted.append(share)
      if share != "newest" {
        signal.yield()
        try await Task.sleep(for: .seconds(60))
      }
      if open() { log.opened.append(share) }
    }, failed: { log.failures += 1 }, settled: { log.settled.append($0) })
  }
  for await _ in started { break }
  lookup.cancel()
  await lookup.value
  #expect(log.attempted == ["newest", "middle"])
  #expect(log.opened == ["newest"])
  #expect(log.settled == ["newest"])
  #expect(log.failures == 0)
}

@MainActor @Test func aShareOpenedBeforeItsLookupFinishesIsNotLookedUpAgain() async {
  let log = LookupLog()
  log.pending = ["older", "opened"]
  let (revealed, signal) = AsyncStream<Void>.makeStream()
  let first = Task {
    await SaveSpotReveal.lookUp(Array(log.pending.reversed()), deadline: .seconds(60), attempt: { share, open in
      log.attempted.append(share)
      if open() { log.opened.append(share) }
      signal.yield()
      try await Task.sleep(for: .seconds(60))
    }, failed: { log.failures += 1 }, settled: { shared in log.pending.removeAll { $0 == shared } })
  }
  for await _ in revealed { break }
  #expect(log.pending == ["older"])
  first.cancel()
  await SaveSpotReveal.lookUp(Array(log.pending.reversed()), deadline: .seconds(60), attempt: { share, open in
    log.attempted.append(share)
    if open() { log.opened.append(share) }
  }, failed: { log.failures += 1 }, settled: { shared in log.pending.removeAll { $0 == shared } })
  await first.value
  #expect(log.attempted == ["opened", "older"])
  #expect(log.opened == ["opened", "older"])
  #expect(log.pending.isEmpty)
  #expect(log.failures == 0)
}
