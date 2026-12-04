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
  #expect(contrast(choice.tones(dark: true).text, 0x25221d) >= 4.5)
  #expect(contrast(choice.tones(dark: true).text, 0x2e2a24) >= 4.5)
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

@Test func theLookPickSurvivesARelaunchAndIsReportedOnce() throws {
  var progress = OnboardingProgress()
  progress.enterLook(accent: "classic")
  let saved = try JSONEncoder().encode(progress)
  var relaunched = try JSONDecoder().decode(OnboardingProgress.self, from: saved)
  #expect(relaunched.step == .look)
  #expect(relaunched.takeLookPick(accent: "coral") == OnboardingProgress.LookPick(accent: "coral", changed: true))
  let reported = try JSONEncoder().encode(relaunched)
  var again = try JSONDecoder().decode(OnboardingProgress.self, from: reported)
  #expect(again.takeLookPick(accent: "coral") == nil)
  again.back()
  again.enterLook(accent: "coral")
  #expect(again.takeLookPick(accent: "blue") == nil)
}

@Test func reenteringTheLookStepKeepsTheFirstAccent() {
  var progress = OnboardingProgress()
  progress.enterLook(accent: "classic")
  progress.back()
  progress.enterLook(accent: "pink")
  #expect(progress.takeLookPick(accent: "pink") == OnboardingProgress.LookPick(accent: "pink", changed: true))
}

@Test func progressSavedBeforeTheLookStepStillDecodes() throws {
  var progress = OnboardingProgress()
  progress.step = .notifications
  var json = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(progress)) as? [String: Any])
  json.removeValue(forKey: "lookStart")
  json.removeValue(forKey: "lookReported")
  let decoded = try JSONDecoder().decode(OnboardingProgress.self, from: JSONSerialization.data(withJSONObject: json))
  #expect(decoded.step == .notifications)
  #expect(decoded.lookStart == nil)
}

private func contrast(_ first: UInt32, _ second: UInt32) -> Double {
  let lighter = max(luminance(first), luminance(second))
  let darker = min(luminance(first), luminance(second))
  return (lighter + 0.05) / (darker + 0.05)
}

private func luminance(_ rgb: UInt32) -> Double {
  let red: Double = linear(rgb >> 16)
  let green: Double = linear(rgb >> 8)
  let blue: Double = linear(rgb)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

private func linear(_ channel: UInt32) -> Double {
  let value = Double(channel & 255) / 255
  if value <= 0.03928 { return value / 12.92 }
  return pow((value + 0.055) / 1.055, 2.4)
}
