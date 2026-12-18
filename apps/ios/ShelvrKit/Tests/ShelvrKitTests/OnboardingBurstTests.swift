import Testing
@testable import ShelvrKit

@Test func onboardingBurstIsLocalAndFinishes() {
  for piece in OnboardingBurst.pieces {
    #expect(piece.frame(at: 0) == nil)
    #expect(piece.frame(at: OnboardingBurst.duration) == nil)
    #expect(piece.frame(at: 0.4) != nil)
    for step in 0...90 {
      guard let frame = piece.frame(at: Double(step) / 60) else { continue }
      #expect(abs(frame.x) < 114 && abs(frame.y) < 114)
      #expect((0...1).contains(frame.opacity))
    }
  }
}
