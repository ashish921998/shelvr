import ShelvrKit
import SwiftUI

struct SaveInstructions: View {
  @Environment(\.copy) private var copy

  var body: some View {
    PaletteList {
      Section(copy("siri.lead")) {
        LabeledContent(copy("siri.saveLinkTitle"), value: "Save this link to Shelvr")
        LabeledContent(copy("siri.saveNoteTitle"), value: "Save a note in Shelvr")
      }
    }
    .navigationTitle(copy("addSheet.saveWithSiri"))
  }
}
