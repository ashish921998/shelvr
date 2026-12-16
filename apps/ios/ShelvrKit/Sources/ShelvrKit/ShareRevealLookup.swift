import Foundation

extension SaveSpotReveal {
  @MainActor public static func lookUp<Share: Sendable>(_ newestFirst: [Share], deadline: Duration,
    attempt: @escaping @MainActor (Share) async throws -> Bool, failed: () -> Void, settled: (Share) -> Void) async {
    for share in newestFirst {
      let work = Task { try await attempt(share) }
      let timer = Task { try? await Task.sleep(for: deadline); work.cancel() }
      let opened = await withTaskCancellationHandler {
        do { return try await work.value }
        catch {
          if !work.isCancelled { failed() }
          return false
        }
      } onCancel: { work.cancel() }
      timer.cancel()
      if opened || !Task.isCancelled { settled(share) }
      if Task.isCancelled { return }
    }
  }
}
