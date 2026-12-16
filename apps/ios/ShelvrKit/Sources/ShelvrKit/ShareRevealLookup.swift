import Foundation

extension SaveSpotReveal {
  @MainActor public static func lookUp<Share: Sendable>(_ newestFirst: [Share], deadline: Duration,
    attempt: @escaping @MainActor (Share, _ open: @MainActor () -> Bool) async throws -> Void, failed: () -> Void,
    settled: @escaping @MainActor (Share) -> Void) async {
    for share in newestFirst {
      let claim = RevealClaim()
      let work = Task {
        try await attempt(share) {
          guard !Task.isCancelled, !claim.taken else { return false }
          claim.taken = true
          settled(share)
          return true
        }
      }
      let timer = Task { try? await Task.sleep(for: deadline); work.cancel() }
      await withTaskCancellationHandler {
        do { try await work.value }
        catch { if !work.isCancelled { failed() } }
      } onCancel: { work.cancel() }
      timer.cancel()
      if !claim.taken, !Task.isCancelled { settled(share) }
      if Task.isCancelled { return }
    }
  }
}

@MainActor private final class RevealClaim {
  var taken = false
}
