import Testing
@testable import ShelvrInbox
@testable import ShelvrKit

@Test func anUndoStaysWhileVoiceOverOrSwitchControlRuns() {
  #expect(UndoWindow.expiry(after: 10, voiceOver: false, switchControl: false) == .seconds(10))
  #expect(UndoWindow.expiry(after: 6, voiceOver: true, switchControl: false) == nil)
  #expect(UndoWindow.expiry(after: 6, voiceOver: false, switchControl: true) == nil)
}

@Test func anUndoAnnouncementSaysWhatChangedAndThatItCanBeUndone() {
  let copy = Copy(locale: "en", messages: ["common.undo": "Undo"])
  #expect(UndoWindow.announcement("Removed Uba", copy: copy) == "Removed Uba, Undo")
}
