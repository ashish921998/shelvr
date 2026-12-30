import ShelvrKit
import SwiftUI

struct LibraryPlaceEditor: View {
  let id: String
  var finding: String?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var edits: PlaceEdits?
  @State private var city = ""
  @State private var query = ""
  @State private var replacing: Int?
  @State private var matches: [PlaceMatches.Match] = []
  @State private var busy = false
  @State private var message = ""
  @State private var attempt = 0
  @State private var gate = SocialOperation(placement: "edit_places")

  var body: some View {
    ScrollViewReader { reader in
      editor.task(id: replacing) {
        guard replacing != nil else { return }
        await Task.yield()
        reader.scrollTo("replacing", anchor: .top)
      }
    }
  }

  private var editor: some View {
    Group {
      if let edits {
        PaletteForm {
          Section {
            let unmapped = SaveSpotReveal.unmappedRows(edits.places)
            ForEach(Array(edits.places.enumerated()), id: \.offset) { index, place in
              VStack(alignment: .leading) {
                Text(place.name)
                if let city = place.city { Text(city).font(.caption) }
                if unmapped[index] { Text(copy("spots.notOnMap")).font(.caption).foregroundStyle(palette.muted) }
                HStack {
                  Button(copy("placeCorrection.replace")) { replace(place, at: index) }
                  Button(copy("placeCorrection.remove"), role: .destructive) {
                    self.edits?.places.remove(at: index)
                    clearSearch()
                  }
                }.buttonStyle(.borderless)
              }
            }
          } footer: { Text(copy("placeCorrection.hint")) }
          Section {
            if let replacing {
              Text(copy("placeCorrection.replacing", ["name": edits.places[replacing].name])).font(.subheadline.weight(.semibold)).id("replacing")
            }
            TextField(copy("placeCorrection.city"), text: $city)
            TextField(copy("placeCorrection.search"), text: $query)
            Button(copy("placeCorrection.search")) { Task { await search() } }
              .disabled(city.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || query.trimmingCharacters(in: .whitespacesAndNewlines).count < 2)
            ForEach(Array(matches.enumerated()), id: \.offset) { _, match in
              Button {
                var place = match.place
                place.city = city.trimmingCharacters(in: .whitespacesAndNewlines)
                if let index = replacing { self.edits?.places[index] = place } else { self.edits?.places.append(place) }
                clearSearch()
              } label: {
                VStack(alignment: .leading) {
                  Text(match.place.name)
                  if let area = match.area { Text(area).font(.caption) }
                }
              }
            }
            if replacing != nil { Button(copy("common.cancel")) { clearSearch() } }
          }
          Button(copy("placeCorrection.save")) { Task { await commit(edits) } }
            .disabled(!edits.changed)
          if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
        }.disabled(busy)
      } else if !message.isEmpty {
        VStack { Text(message); Button(copy("common.retry")) { attempt += 1 } }
      } else { ProgressView() }
    }
    .navigationTitle(copy("placeCorrection.title"))
    .socialOperation(gate, failure: copy("errors.retrySoon"), close: copy("common.close"))
    .onChange(of: city) { matches = [] }
    .onChange(of: query) { matches = [] }
    .task(id: attempt) {
      message = ""
      do {
        for try await value in backend.placesForSave(id) {
          guard !Task.isCancelled else { return }
          guard let value, value.ready else {
            message = copy(value == nil ? "common.unavailable" : "placeCorrection.wait")
            return
          }
          edits = PlaceEdits(value)
          city = value.places.first?.city ?? ""
          if let finding, let index = SaveSpotReveal.unmappedRow(named: finding, in: value.places) {
            replace(value.places[index], at: index)
          }
          return
        }
      } catch { if !Task.isCancelled { message = copy("errors.retrySoon") } }
    }
  }

  private func replace(_ place: EditablePlace, at index: Int) {
    replacing = index
    city = place.city ?? ""
    query = place.name
    matches = []
  }

  private func clearSearch() {
    query = ""
    matches = []
    replacing = nil
    message = ""
  }

  private func search() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    matches = []
    message = ""
    do {
      let result = try await backend.findPlace(query, city: city, id: id)
      matches = result.places
      if matches.isEmpty {
        message = copy(result.available ? "tripPlanner.searchEmpty" : "tripPlanner.searchUnavailable")
      }
    } catch {
      if SaveFailure(error) == .proRequired { gate.askToPurchase() }
      else { message = copy("errors.retrySoon") }
    }
  }

  private func commit(_ edits: PlaceEdits) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await backend.savePlaces(edits.places, version: edits.original.version, id: id)
      dismiss()
    } catch {
      if SaveFailure(error) == .proRequired { gate.askToPurchase() }
      else { await recover(edits) }
    }
  }

  private func recover(_ edits: PlaceEdits) async {
    guard let latest = try? await backend.readyPlaces(id, within: 8), latest.version != edits.original.version else {
      message = copy("errors.retrySoon")
      return
    }
    guard !edits.isStored(in: latest) else { return dismiss() }
    clearSearch()
    self.edits = edits.replayed(onto: latest)
    message = copy("placeCorrection.changed")
  }
}
