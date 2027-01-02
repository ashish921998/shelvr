import Foundation
import Testing

struct DesignSystemTests {
  private let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("../../..").standardizedFileURL

  private func asset(_ name: String, dark: Bool) throws -> String {
    let file = root.appendingPathComponent("Shelvr/Assets.xcassets/\(name).colorset/Contents.json")
    let data = try JSONSerialization.jsonObject(with: Data(contentsOf: file))
    let variants = try #require((data as? [String: Any])?["colors"] as? [[String: Any]])
    let entry = try #require(variants.first {
      let appearances = $0["appearances"] as? [[String: String]] ?? []
      return appearances.contains { $0["value"] == "dark" } == dark
    })
    let color = try #require(entry["color"] as? [String: Any])
    let channels = try #require(color["components"] as? [String: String])
    return try ["red", "green", "blue"].map { key in
      let component = try #require(channels[key])
      return String(component.suffix(2))
    }.joined()
  }

  private func luminance(_ hex: String) throws -> Double {
    let rgb = try #require(UInt32(hex, radix: 16))
    func linear(_ shift: Int) -> Double {
      let channel = Double((rgb >> shift) & 255) / 255
      return channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
    }
    return linear(16) * 0.2126 + linear(8) * 0.7152 + linear(0) * 0.0722
  }

  @Test(arguments: [false, true])
  func theDocumentedPaletteMatchesTheAppAndKeepsTextLegible(dark: Bool) throws {
    let guide = try String(contentsOf: root.appendingPathComponent("DESIGN.md"), encoding: .utf8)
    let chrome = try String(contentsOf: root.appendingPathComponent("Shelvr/HomeChrome.swift"), encoding: .utf8)
    let prefix = dark ? "night-" : ""
    func token(_ name: String) throws -> String {
      let start = "  " + (name == "honey" ? "" : prefix) + name + ": \"#"
      let line = try #require(guide.split(separator: "\n").first { $0.hasPrefix(start) })
      return String(line.dropFirst(start.count).prefix(6))
    }
    for (name, role) in [("Background", "paper"), ("Foreground", "text"), ("Muted", "muted"), ("AccentColor", "honey")] {
      let compiled = try asset(name, dark: dark)
      let recorded = try token(role)
      #expect(compiled == recorded, "\(name) should match DESIGN.md")
    }
    for role in ["surface", "accent-text", "border", "action", "on-action"] {
      let hex = try token(role)
      if hex != "FFFFFF" { #expect(chrome.contains("0x" + hex.lowercased())) }
    }
    let branches = try #require(chrome.firstMatch(of: /if\s+scheme\s*==\s*\.light\s*\{([^{}]+)\}\s*else\s*\{([^{}]+)\}/))
    let palette = dark ? branches.2 : branches.1
    let assignment = try #require(palette.firstMatch(of: /(?m)^\s*secondaryBorder\s*=\s*Color\(rgb:\s*0x([0-9a-fA-F]{6})\)/))
    let actual = assignment.1.uppercased()
    let documented = try token("secondary-border")
    #expect(actual == documented, "\(prefix)secondary-border should match DESIGN.md")
    let outline = try luminance(actual)
    for role in ["paper", "surface", "card"] {
      let background = try luminance(token(role))
      let ratio = (max(outline, background) + 0.05) / (min(outline, background) + 0.05)
      #expect(ratio >= 3, "\(prefix)secondary-border on \(role)")
    }
    for pair in [("text", "paper"), ("muted", "paper"), ("accent-text", "paper"),
      ("text", "surface"), ("muted", "surface"), ("accent-text", "surface"), ("action", "on-action")] {
      let a = try luminance(token(pair.0))
      let b = try luminance(token(pair.1))
      #expect((max(a, b) + 0.05) / (min(a, b) + 0.05) >= 4.5, "\(prefix)\(pair.0) on \(pair.1)")
    }
  }
}
