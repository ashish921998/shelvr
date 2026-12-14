import ShelvrKit
import SwiftUI

struct LibraryCitiesView: View {
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var cities: [LibraryCity]?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if failed { Button(copy("common.retry")) { attempt += 1 } }
      else if let cities {
        if cities.isEmpty {
          ContentUnavailableView(copy("homePlaces.emptyTitle"), systemImage: "building.2",
            description: Text(copy("homePlaces.emptyBody")))
        } else {
          ScrollView {
            LazyVGrid(columns: typeSize.isAccessibilitySize ? [GridItem(.flexible())] : [.init(.adaptive(minimum: 150), spacing: ShelvrStyle.Space.row)], spacing: ShelvrStyle.Space.screen) {
              ForEach(cities) { city in
                let link = AppLink.city(city.city)
                NavigationLink(value: link) {
                  VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
                    palette.frame.aspectRatio(1, contentMode: .fit)
                      .overlay { LibraryCityPhoto(city: city) }
                      .overlay { if LibraryCityPhoto.candidates(for: city).isEmpty { ClayArtwork(icon: .city, side: 64) } }
                      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
                      .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                      Text(city.city).font(.headline).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                      if let count = city.placeCount {
                        Text(copy("passport.placesCount", count: count)).font(.subheadline).foregroundStyle(palette.muted)
                      }
                    }
                    .accessibilityElement(children: .combine)
                  }
                }.buttonStyle(HomeChromePressStyle())
              }
            }
            .padding(.horizontal, ShelvrStyle.Space.screen).padding(.vertical, ShelvrStyle.Space.row)
          }
        }
      } else { SkeletonCityGrid() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(palette.background.ignoresSafeArea())
    .navigationTitle(copy("homePlaces.cities"))
    .task(id: attempt) {
      failed = false
      do {
        for try await cities in backend.libraryCities() { self.cities = cities }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}
