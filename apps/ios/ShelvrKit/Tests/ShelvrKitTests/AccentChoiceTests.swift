import Foundation
import Testing
@testable import ShelvrKit

@Test func storedAccentFallsBackToClassic() {
  #expect(AccentChoice(stored: "coral") == .coral)
  #expect(AccentChoice(stored: nil) == .classic)
  #expect(AccentChoice(stored: "teal") == .classic)
}

@Test func onlyTheTestArmShowsTheLookStep() {
  #expect(AccentChoice.showsLookStep(flag: "test"))
  #expect(!AccentChoice.showsLookStep(flag: "control"))
  #expect(!AccentChoice.showsLookStep(flag: true))
  #expect(!AccentChoice.showsLookStep(flag: nil))
}

@Test(arguments: AccentChoice.allCases)
func accentTextIsReadableOnTheSurface(choice: AccentChoice) {
  #expect(contrast(choice.tones(dark: false).text, 0xfffdf8) >= 4.5)
  #expect(contrast(choice.tones(dark: true).text, 0x231e16) >= 4.5)
  #expect(choice.tones(dark: false).fill == choice.tones(dark: true).fill)
}

@Test func backFromTheLookStepReturnsToTheStepBeforeIt() {
  var progress = OnboardingProgress()
  progress.viewed = [.carousel, .look]
  progress.step = .look
  progress.back()
  #expect(progress.step == .carousel)
  progress.viewed = [.carousel, .notifications, .look]
  progress.step = .look
  progress.back()
  #expect(progress.step == .notifications)
}

@Test func theLookStepKeepsTheProgressBarFull() {
  var progress = OnboardingProgress()
  progress.step = .notifications
  #expect(progress.progressValue == OnboardingProgress.progressSteps)
  progress.step = .look
  progress.advance()
  #expect(progress.step == .look)
  #expect(progress.progressValue == OnboardingProgress.progressSteps)
  #expect(OnboardingProgress.stepIDs[.look] == "look")
}

private func contrast(_ first: UInt32, _ second: UInt32) -> Double {
  let lighter = max(luminance(first), luminance(second))
  let darker = min(luminance(first), luminance(second))
  return (lighter + 0.05) / (darker + 0.05)
}

private func luminance(_ rgb: UInt32) -> Double {
  let channels = [rgb >> 16, rgb >> 8, rgb].map { Double($0 & 255) / 255 }
    .map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}
