import ShelvrKit
import StoreKit
import SwiftUI
import UIKit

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
      var pending: Task<Void, Never>?
      defer { pending?.cancel() }
      do {
        for try await page in backend.libraryPage(after: nil) {
          pending?.cancel()
          guard let count = ReviewPrompt.readyCount(page.page) else { continue }
          pending = Task {
            try? await Task.sleep(for: ReviewPrompt.settle)
            guard !Task.isCancelled, stillReady(), phase == .active, !prompted, !Self.sheetShowing else { return }
            prompted = true
            Analytics.capture("review_prompted", ["ready_count": count])
            requestReview()
          }
        }
      } catch {}
    }
  }

  @MainActor private static var sheetShowing: Bool {
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    return windows.first(where: \.isKeyWindow)?.rootViewController?.presentedViewController != nil
  }
}
