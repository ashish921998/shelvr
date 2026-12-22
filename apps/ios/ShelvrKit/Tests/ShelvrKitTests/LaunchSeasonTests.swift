import Foundation
import ImageIO
import Testing

@testable import ShelvrKit

struct LaunchSeasonTests {
  @Test func seasonsFollowLocalMonths() {
    let months = 1...12
    #expect(
      months.map { LaunchSeason.season(month: $0, southern: false) } == [
        .winter, .winter, .spring, .spring, .spring, .summer, .summer, .summer, .autumn, .autumn,
        .autumn, .winter,
      ])
    #expect(
      months.map { LaunchSeason.season(month: $0, southern: true) } == [
        .summer, .summer, .autumn, .autumn, .autumn, .winter, .winter, .winter, .spring, .spring,
        .spring, .summer,
      ])
  }

  @Test func regionUsesOppositeSeasonsWithoutLocationAccess() {
    let january = Date(timeIntervalSince1970: 1_737_331_200)
    #expect(LaunchSeason.current(date: january, region: "AU") == .summer)
    #expect(LaunchSeason.current(date: january, region: "US") == .winter)
    #expect(LaunchSeason.current(date: january, region: nil) == .winter)
  }

  @Test(arguments: ["day", "night"])
  func launchPicturesDecodeWithTheExpectedCrop(mode: String) throws {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../Shelvr/LaunchPictures").standardizedFileURL
    for (name, width, height) in [("alpine", 852, 1846), ("alpine-map", 780, 1688)] {
      let url = root.appendingPathComponent("\(name)-\(mode).webp")
      let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
      let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
      #expect(image.width == width)
      #expect(image.height == height)
    }
  }
}
