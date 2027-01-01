import Foundation
import Testing

struct DesignTokenGuardTests {
  static var rules: [String: Regex<Substring>] {
    [
      "rawColor": /Color\(red:/,
      "systemColor": /\.foregroundStyle\(\.(?:red|orange|black|white|gray)(?![A-Za-z])/,
      "secondary": /\.foregroundStyle\(\.secondary(?![A-Za-z])/,
      "fixedRadius": /cornerRadius: *[0-9]/,
      "fixedFontSize": /\.system\(size:/,
      "systemButton": /\.buttonStyle\(\.(?:bordered|glass)/,
    ]
  }

  static let fixes = [
    "rawColor": "a HomeChromePalette role",
    "systemColor": "a palette role such as palette.danger",
    "secondary": "palette.muted",
    "fixedRadius": "a named radius from the design system",
    "fixedFontSize": "a Dynamic Type text style or displayFont",
    "systemButton": "ShelvrPrimaryStyle or ShelvrSecondaryStyle",
  ]

  @Test(arguments: [
    ("rawColor", "Color(red: 1, green: 0.95, blue: 0.82)"),
    ("systemColor", "Text(error).foregroundStyle(.red)"),
    ("systemColor", "Text(time).foregroundStyle(.white.opacity(0.7))"),
    ("secondary", "Text(hint).foregroundStyle(.secondary.opacity(0.5))"),
    ("secondary", "Text(hint).foregroundStyle(.secondary)"),
    ("fixedRadius", "RoundedRectangle(cornerRadius: 18)"),
    ("fixedRadius", ".rect(cornerRadius:14)"),
    ("fixedFontSize", ".font(.system(size: 22, weight: .bold))"),
    ("systemButton", ".buttonStyle(.bordered)"),
    ("systemButton", ".buttonStyle(.borderedProminent)"),
  ])
  func ruleMatchesRawValue(_ rule: String, _ line: String) throws {
    let regex = try #require(Self.rules[rule])
    #expect(line.contains(regex))
  }

  @Test(arguments: ["palette.danger", ".rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)", ".font(.subheadline)"])
  func tokensPassEveryRule(_ line: String) {
    for regex in Self.rules.values { #expect(line.contains(regex) == false) }
  }

  @Test func noFileAddsRawStyleValues() throws {
    let ios = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../..").standardized
    let url = try #require(Bundle.module.url(forResource: "design-baseline", withExtension: "json"))
    let baseline = try JSONDecoder().decode([String: [String: Int]].self, from: Data(contentsOf: url))
    var counts: [String: [String: Int]] = [:]
    for dir in ["Shelvr", "ShareExtension"] {
      let files = try #require(FileManager.default.enumerator(at: ios.appending(path: dir), includingPropertiesForKeys: nil))
        .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
      #expect(files.isEmpty == false)
      for file in files {
        let text = try String(contentsOf: file, encoding: .utf8)
        for (rule, regex) in Self.rules {
          let found = text.matches(of: regex).count
          if found > 0 { counts[rule, default: [:]][file.lastPathComponent, default: 0] += found }
        }
      }
    }
    #expect(Set(baseline.keys) == Set(Self.rules.keys))
    for rule in Self.rules.keys.sorted() {
      let now = counts[rule] ?? [:]
      let allowed = baseline[rule] ?? [:]
      let over = now.keys.filter { now[$0, default: 0] > allowed[$0, default: 0] }.sorted()
      let under = allowed.keys.filter { allowed[$0, default: 0] > now[$0, default: 0] }.sorted()
      #expect(over.isEmpty, "\(over) add \(rule) values: use \(Self.fixes[rule, default: "a token"]) instead")
      let lowered = under.map { file in "\(file): \(now[file, default: 0])" }
      #expect(under.isEmpty, "\(lowered) use fewer \(rule) values: lower design-baseline.json to match")
    }
  }
}
