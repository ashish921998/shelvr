import Foundation

enum PlaceIdentity {
  static func key(_ name: String) -> String {
    let trimmed = name.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    let clipped = trimmed.utf16.count > 80 ? String(decoding: trimmed.utf16.prefix(79), as: UTF16.self) : trimmed
    return String(lower(String(unmarked(clipped))).unicodeScalars.filter(letterOrNumber))
  }

  static func words(_ name: String) -> [String] {
    let normalized = lower(String(unmarked(name))).replacing(/['’ʼ]/, with: "")
    return normalized.unicodeScalars.split(whereSeparator: { !letterOrNumber($0) }).map(String.init)
  }

  static func km(_ lat: Double, _ lng: Double, _ otherLat: Double, _ otherLng: Double) -> Double {
    let r = Double.pi / 180
    let h = pow(sin((otherLat - lat) * r / 2), 2) +
      cos(lat * r) * cos(otherLat * r) * pow(sin((otherLng - lng) * r / 2), 2)
    return 12742 * asin(min(1, sqrt(h)))
  }

  static func nameWithin(_ name: String, _ other: String) -> Bool {
    let a = words(name), b = words(other)
    let (short, long) = a.count <= b.count ? (a, b) : (b, a)
    guard !short.isEmpty else { return false }
    return (0...(long.count - short.count)).contains { long[$0..<($0 + short.count)].elementsEqual(short) }
  }

  static func nearNamesake(_ name: String, _ lat: Double, _ lng: Double,
    _ otherName: String, _ otherLat: Double, _ otherLng: Double) -> Bool {
    guard km(lat, lng, otherLat, otherLng) <= 0.3 else { return false }
    return key(name) == key(otherName) || nameWithin(name, otherName)
  }

  private static func lower(_ text: String) -> String {
    text.replacing("\0", with: " ").lowercased(with: nil)
  }

  private static func unmarked(_ text: String) -> String.UnicodeScalarView {
    String.UnicodeScalarView(text.decomposedStringWithCompatibilityMapping.unicodeScalars.filter {
      !CharacterSet.nonBaseCharacters.contains($0)
    })
  }

  private static func letterOrNumber(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
      .decimalNumber, .letterNumber, .otherNumber: true
    default: false
    }
  }
}
