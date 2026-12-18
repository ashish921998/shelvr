import Foundation

public enum SpotName {
  public static func key(_ name: String) -> String {
    let folded = name.decomposedStringWithCompatibilityMapping.folding(options: .diacriticInsensitive, locale: nil).lowercased()
    let letters = String(folded.unicodeScalars.filter(CharacterSet.alphanumerics.contains).map(Character.init))
    return letters.isEmpty ? name : letters
  }
}
