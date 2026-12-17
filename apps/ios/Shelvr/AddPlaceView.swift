import CoreLocation
import MapKit
import ShelvrInbox
import ShelvrKit
import SwiftUI

struct AddPlaceView: View {
  let saved: (String) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var completer = PlaceCompleter()
  @State private var chosen: [PickedPlace] = []
  @State private var operations: [PickedPlace: String] = [:]
  @State private var message: String?
  @State private var resolving = false
  @State private var saving = false
  @FocusState private var focused: Bool

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) {
        TripSearchField(prompt: copy("placeSearch.prompt"), text: $completer.query, palette: palette)
          .focused($focused)
        ForEach(chosen, id: \.self) { place in
          Button { chosen.removeAll { $0 == place } } label: {
            row(place.name, place.address ?? place.city, symbol: "checkmark.circle.fill")
          }
          .buttonStyle(HomeChromePressStyle())
          .accessibilityAddTraits(.isSelected)
        }
        if resolving { ProgressView().frame(maxWidth: .infinity).padding(.vertical, 8) }
        if let message { Text(message).font(.footnote).foregroundStyle(palette.muted) }
        ForEach(Array(completer.results.enumerated()), id: \.offset) { _, suggestion in
          Button { Task { await pick(suggestion) } } label: {
            row(suggestion.title, suggestion.subtitle, symbol: "mappin.and.ellipse")
          }
          .buttonStyle(HomeChromePressStyle())
        }
        if completer.failed { Text(copy("placeSearch.failed")).font(.footnote).foregroundStyle(palette.muted) }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      .padding(.vertical, 8)
    }
    .background(palette.background.ignoresSafeArea())
    .safeAreaInset(edge: .bottom) {
      if !chosen.isEmpty {
        Button(copy("common.save")) { Task { await save() } }
          .buttonStyle(ShelvrPrimaryStyle())
          .disabled(saving)
          .padding(.horizontal, ShelvrStyle.Space.screen).padding(.bottom, 8)
      }
    }
    .navigationTitle(copy("placeSearch.title"))
    .onAppear {
      focused = true
      completer.region = CLLocationManager().location.map {
        MKCoordinateRegion(center: $0.coordinate, latitudinalMeters: 50_000, longitudinalMeters: 50_000)
      }
    }
  }

  private func row(_ title: String, _ subtitle: String?, symbol: String) -> some View {
    TripRow(title: title, subtitle: subtitle?.isEmpty == false ? subtitle : nil, symbol: symbol, palette: palette)
  }

  private func pick(_ suggestion: MKLocalSearchCompletion) async {
    message = nil
    resolving = true
    defer { resolving = false }
    switch await PlaceSearch.resolve(suggestion) {
    case .found(let places):
      if let place = places.first, !chosen.contains(place) {
        chosen.append(place)
        operations[place] = operations[place] ?? "place:" + UUID().uuidString
      }
      completer.query = ""
    case .none: message = copy("placeSearch.none")
    case .failed: message = copy("placeSearch.failed")
    }
  }

  private func save() async {
    guard !saving, let first = chosen.first else { return }
    saving = true
    defer { saving = false }
    message = nil
    do {
      for place in chosen {
        try await backend.savePlace(place, operationID: operations[place] ?? "place:" + UUID().uuidString, source: nil)
        chosen.removeAll { $0 == place }
      }
      UINotificationFeedbackGenerator().notificationOccurred(.success)
      saved(first.city)
    } catch {
      message = copy(SaveFailure(error) == .proRequired ? "freePlan.leftBody" : "errors.tryAgain")
    }
  }
}

@Observable @MainActor private final class PlaceCompleter: NSObject, MKLocalSearchCompleterDelegate {
  var query = "" { didSet { update() } }
  var region: MKCoordinateRegion? { didSet { if let region { completer.region = region } } }
  private(set) var results: [MKLocalSearchCompletion] = []
  private(set) var failed = false
  @ObservationIgnored private let completer = MKLocalSearchCompleter()

  override init() {
    super.init()
    completer.resultTypes = .pointOfInterest
    completer.delegate = self
  }

  private func update() {
    failed = false
    guard let text = PlaceSearch.query(query) else { results = []; completer.cancel(); return }
    completer.queryFragment = text
  }

  nonisolated func completerDidUpdateResults(_: MKLocalSearchCompleter) {
    MainActor.assumeIsolated { results = Array(completer.results.prefix(8)) }
  }

  nonisolated func completer(_: MKLocalSearchCompleter, didFailWithError error: any Error) {
    MainActor.assumeIsolated {
      results = []
      failed = PlaceSearch.outcome(error) == .failed
    }
  }
}
