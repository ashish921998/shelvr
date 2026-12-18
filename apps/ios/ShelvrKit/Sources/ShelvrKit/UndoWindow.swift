import Foundation

public enum UndoWindow {
  public static func expiry(after seconds: Int, voiceOver: Bool, switchControl: Bool) -> Duration? {
    voiceOver || switchControl ? nil : .seconds(seconds)
  }

  public static func announcement(_ message: String, copy: Copy) -> String {
    [message, copy("common.undo")].joined(separator: ", ")
  }
}
