import ShelvrKit
import StoreKit
import SwiftUI

struct ReviewPromptObserver: ViewModifier {
  let ready: Bool
  let stillReady: () -> Bool
  @Environment(Backend.self) private var backend
  @Environment(\.requestReview) private var requestReview
  @Environment(\.scenePhase) private var phase
  @AppStorage(ReviewPrompt.promptedKey) private var prompted = false

  private var eligible: Bool { ready && phase == .active && !prompted }

  func body(content: Content) -> some View {
    content.task(id: eligible) {
      guard eligible else { return }
      do {
        for try await page in backend.libraryPage(after: nil) {
          guard let count = ReviewPrompt.readyCount(page.page) else { continue }
          try await Task.sleep(for: ReviewPrompt.settle)
          guard !Task.isCancelled, stillReady(), phase == .active, !prompted else { return }
          prompted = true
          Analytics.capture("review_prompted", ["ready_count": count])
          requestReview()
          return
        }
      } catch {}
    }
  }
}
