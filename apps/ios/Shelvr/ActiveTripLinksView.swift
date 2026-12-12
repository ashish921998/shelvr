import Combine
import ConvexMobile
import ShelvrKit
import SwiftUI

struct ActiveTripLinksView: View {
  nonisolated struct Page: Decodable {
    nonisolated struct Trip: Decodable { let _id, city: String; let name: String? }
    let page: [Trip]
    let isDone: Bool
    let continueCursor: String
  }
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var cursors: [String] = []
  @State private var page: Page?
  @State private var failed = false
  @State private var attempt = 0

  private var cursor: String? { cursors.last }

  var body: some View {
    PaletteList {
      if failed { Button(copy("common.retry")) { attempt += 1 } }
      else if let page {
        ForEach(page.page, id: \._id) { trip in
          NavigationLink(trip.name ?? trip.city) { TripRevocationView(id: trip._id).scrollContentBackground(.hidden).background(palette.background.ignoresSafeArea()) }
        }
        if !page.isDone { Button(copy("tripShare.more")) { cursors.append(page.continueCursor) } }
        if cursor != nil { Button(copy("common.back")) { _ = cursors.popLast() } }
      } else { ProgressView() }
    }
    .navigationTitle(copy("tripShare.manage"))
    .task(id: [cursor ?? "", String(attempt)]) {
      page = nil; failed = false
      let options: [String: ConvexEncodable?] = ["numItems": 25.0, "cursor": cursor]
      do {
        for try await next in backend.query("tripShares:listSharedTrips", with: ["paginationOpts": options], as: Page.self) { try Task.checkCancellation(); page = next }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}

struct TripRevocationView: View {
  let id: String
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    SocialQuery(query: "tripShares:getShareToken", arguments: ["tripId": id], type: String?.self) { token in
      if let token {
        VStack(spacing: 16) { TripLinkControls(id: id, token: token) { dismiss() } }
      } else { Text(copy("planGate.body")) }
    }
    .padding()
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

struct TripLinkControls: View {
  let id: String
  let token: String
  var revoked: () -> Void = {}
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var confirming = false
  @State private var failed = false

  var body: some View {
    Text(copy("tripShare.active"))
    Button(copy("tripShare.revoke"), role: .destructive) { confirming = true }
      .alert(copy("tripShare.revoke"), isPresented: $confirming) {
        Button(copy("common.cancel"), role: .cancel) {}
        Button(copy("tripShare.revoke"), role: .destructive) {
          failed = false
          Task {
            do {
              try await backend.client.mutation("tripShares:revokeShare", with: ["tripId": id, "token": token])
              failed = false
              revoked()
            } catch { failed = true }
          }
        }
      } message: { Text(copy("tripShare.revokeBody")) }
    if failed { Text(copy("errors.tryAgain")) }
  }
}
