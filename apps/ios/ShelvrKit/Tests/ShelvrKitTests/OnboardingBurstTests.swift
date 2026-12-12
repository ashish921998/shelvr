import Testing
@testable import ShelvrKit

@Test func onboardingBurstIsLocalAndFinishesWithoutCoveringTheHeading() {
  for piece in OnboardingBurst.pieces {
    #expect(piece.frame(at: 0, besideTitle: false) == nil)
    #expect(piece.frame(at: OnboardingBurst.duration, besideTitle: false) == nil)
    #expect(piece.frame(at: 0.4, besideTitle: false) != nil)
    for step in 0...90 {
      guard let frame = piece.frame(at: Double(step) / 60, besideTitle: true) else { continue }
      #expect(abs(frame.x) < 114 && abs(frame.y) < 114)
      #expect((0...1).contains(frame.opacity))
      #expect(frame.opacity == 0 || frame.x > -18 || frame.y < -30)
      #expect(frame.opacity == 0 || (-58...26).contains(frame.y))
      if let chart = piece.frame(at: Double(step) / 60, besideTitle: false) {
        #expect(abs(chart.x) < 114 && abs(chart.y) < 114)
      }
    }
  }
}
