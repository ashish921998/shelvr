import ShelvrKit
import SwiftUI

struct SharedListsView: View {
  var collections = false
  @Environment(\.copy) private var copy

  var body: some View {
    SocialQuery(query: "sharedLists:listSharedLists", type: [SharedListSummary].self) { rows in
      PaletteList { ForEach(rows) { row in
        if let link = AppLink("/shared-list/" + row.id) {
          NavigationLink(value: link) {
            VStack(alignment: .leading) {
              Text(row.name).font(.headline)
              Text(row.cities.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            }
          }.badge(row.newCount)
        }
      } }
      .overlay {
        if rows.isEmpty { ContentUnavailableView(copy("sharedLists.title"), systemImage: "person.2",
          description: Text(copy("sharedLists.hint"))) }
      }
    }
    .navigationTitle(copy(collections ? "homePlaces.collections" : "sharedLists.title"))
    .toolbar {
      if let route = AppLink("/new-shared-list") {
        NavigationLink(value: route) { Label(copy(collections ? "homePlaces.newCollection" : "sharedLists.newList"), systemImage: "plus") }
      }
    }
  }
}

struct SharedPlanCityPicker: View {
  let cities: PlanRoutes.ListCities
  let listID: String
  let start: AppLink.PlanStart
  @Environment(\.copy) private var copy

  var body: some View {
    switch cities {
    case .gone:
      ContentUnavailableView(copy("sharedLists.goneTitle"), systemImage: "person.2",
        description: Text(copy("sharedLists.goneBody")))
    case .empty:
      ContentUnavailableView(copy("sharedLists.emptyTitle"), systemImage: "mappin",
        description: Text(copy("sharedLists.emptyBody")))
    case let .available(choices):
      PaletteList {
        ForEach(choices, id: \.self) { city in
          NavigationLink(city, value: AppLink.plan(start, city: city, listID: listID))
        }
      }
    }
  }
}

struct JoinListView: View {
  let token: String
  var requestJoin: (() -> Void)?
  let open: (String) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var busy = false
  @State private var failed = false
  @State private var expired = false

  var body: some View {
    SocialQuery(query: "sharedLists:invitePreview", arguments: ["token": token], type: ListInvite?.self) { invite in
      if let invite, !expired {
        PaletteList {
          Section {
            Text(invite.name).font(.title.bold())
            Text(invite.cities.joined(separator: " · "))
            ForEach(invite.placeNames.indices, id: \.self) { index in Text(invite.placeNames[index]) }
          } header: {
            Text(invite.inviterName.map { copy("sharedLists.joinTitle", ["name": $0]) } ?? copy("sharedLists.joinTitleNoName"))
          }
          Section {
            Button(copy("sharedLists.join")) {
              Analytics.capture("shared_list_join_tapped", ["signed_in": backend.status == .signedIn])
              if let requestJoin { requestJoin(); return }
              guard !busy else { return }
              busy = true
              Task {
                defer { busy = false }
                do {
                  let listID = try await backend.joinList(token: token)
                  Analytics.capture("shared_list_joined", ["joined": listID != nil,
                    "onboarded_before": UserDefaults.standard.bool(forKey: "swift.onboarded." + (backend.userID ?? ""))])
                  if let id = listID { open("/shared-list/" + id + "?joined=1") }
                  else { expired = true }
                } catch { failed = true }
              }
            }.disabled(busy)
          } footer: { Text(copy("sharedLists.joinFree")) }
        }
      } else {
        ContentUnavailableView(copy("sharedLists.deadTitle"), systemImage: "link",
          description: Text(copy("sharedLists.deadBody")))
      }
    }
    .alert(copy("sharedLists.joinFailed"), isPresented: $failed) { Button(copy("common.close")) {} }
    .navigationTitle(copy("sharedLists.invite"))
  }
}

struct SharedListView: View {
  let id: String
  var joined = false
  @Environment(MemberNamePrompts.self) private var prompts
  @State private var askingName = false
  @State private var reported = false
  @State private var selectedCity: String?
  @State private var presentedNewPlaces: Set<String> = []
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var failed = false
  @State private var writing: Set<String> = []
  @State private var add = false
  @State private var removal: Removal?
  @State private var operation = SocialOperation(placement: "shared_list")
  @Environment(\.dismiss) private var dismiss

  private struct Removal {
    let title, message, confirm: String
    let apply: @MainActor () async throws -> Void
  }

  var body: some View {
    SocialQuery(query: "sharedLists:getSharedList", arguments: ["listId": id], type: SharedListDetail?.self) { detail in
      if let detail {
        let fresh = detail.cities.first { city in detail.places.contains { $0.isNew && PassportSection.cityKey($0.city) == PassportSection.cityKey(city) } }
        let city = selectedCity.flatMap { detail.cities.contains($0) ? $0 : nil } ?? fresh ?? detail.cities.first ?? ""
        let places = detail.places.filter { PassportSection.cityKey($0.city) == PassportSection.cityKey(city) }
        PaletteList {
          Section {
            ShareLink(item: detail.inviteURL(preview: backend.environment.variant == .development)) {
              Label(copy("sharedLists.invite"), systemImage: "person.badge.plus")
            }
            ForEach(detail.members) { member in
              let name = member.name(copy: copy)
              Text(name).swipeActions {
                if detail.isOwner && !member.isYou {
                  Button(copy("sharedLists.removeMember"), role: .destructive) {
                    removal = Removal(title: copy("sharedLists.removeMemberTitle", ["name": name]),
                      message: copy("sharedLists.removeMemberBody"), confirm: copy("sharedLists.removeMember")) {
                      try await backend.removeMember(member.id, from: id)
                    }
                  }
                }
              }
            }
          } footer: { Text(copy("sharedLists.inviteHint")) }
          if detail.cities.count > 1 {
            Picker(copy("homePlaces.cities"), selection: Binding(get: { city }, set: { selectedCity = $0 })) {
              ForEach(detail.cities, id: \.self) { Text($0).tag($0) }
            }
          }
          if !places.isEmpty {
            Section {
              NavigationLink(copy("homePlaces.planDate"), value: AppLink.goOut(city: city, listID: id))
              if places.contains(where: { !($0.wentBy?.contains { $0.isYou } ?? ($0.visitedAt != nil)) }) {
                NavigationLink(copy("homePlaces.planTrip"), value: AppLink.plan(.trip(nil), city: city, listID: id))
              }
            }
          }
          if let trips = detail.trips, !trips.isEmpty {
            Section(copy("sharedLists.trips")) {
              ForEach(trips) { trip in
                if let link = AppLink("/trip-plan/" + trip.id) {
                  NavigationLink(trip.name ?? copy("tripPlanner.tripTitle", ["city": trip.city]), value: link)
                }
              }
            }
          }
          Section(copy("sharedLists.onList")) {
            Button(copy("tripPlanner.addPlace")) { add = true }
            if places.isEmpty { Text(copy("sharedLists.emptyBody")).foregroundStyle(.secondary) }
            ForEach(places) { place in
              HStack {
                VStack(alignment: .leading) {
                  Text(place.name)
                  Text(place.city).font(.caption).foregroundStyle(.secondary)
                  if let line = place.visitors(copy: copy) { Text(line).font(.caption) }
                  if place.isNew {
                    Text(copy("sharedLists.newFrom", ["name": place.addedByName ?? copy("sharedLists.someone")])).font(.caption.bold())
                  }
                }
                Spacer()
                Button {
                  guard writing.insert(place.id).inserted else { return }
                  Task {
                    defer { writing.remove(place.id) }
                    do { try await backend.markListPlace(place.id, went: !place.went) }
                    catch { failed = true }
                  }
                } label: {
                  Image(systemName: place.went ? "checkmark.seal.fill" : "seal")
                    .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
                }.buttonStyle(.borderless).disabled(writing.contains(place.id))
                  .accessibilityLabel(copy("passport.stampPlaceLabel", ["name": place.name]))
                  .accessibilityAddTraits(place.went ? .isSelected : [])
              }
              .swipeActions {
                Button(copy("sharedLists.removeFromList"), role: .destructive) {
                  removal = Removal(title: place.name, message: copy("sharedLists.removeFromList"),
                    confirm: copy("sharedLists.removeFromList")) { try await backend.removeListPlace(place.id) }
                }
              }
            }
          }
          Button(copy("sharedLists.leave"), role: .destructive) {
            removal = Removal(title: copy("sharedLists.leaveTitle", ["name": detail.name]),
              message: copy("sharedLists.leaveBody"), confirm: copy("sharedLists.leave")) {
              try await backend.leaveList(id)
              Analytics.capture("shared_list_left", ["owner": detail.isOwner])
              dismiss()
            }
          }
        }
        .onAppear {
          guard !reported else { return }
          reported = true
          Analytics.capture("shared_list_opened", ["places": detail.places.count, "members": detail.members.count,
            "fresh": detail.places.filter(\.isNew).count])
        }
        .sheet(isPresented: $add) { AddListPlaceView(detail: detail, initialCity: city).paletteSheet() }
        .navigationTitle(detail.name)
        .onChange(of: city, initial: true) { _, value in
          if selectedCity != value { selectedCity = value }
        }
        .onChange(of: places.filter(\.isNew).map(\.id), initial: true) { _, visible in
          presentedNewPlaces.formUnion(visible)
        }
        .onDisappear {
          let newIDs = Set(detail.places.filter(\.isNew).map(\.id))
          guard !newIDs.isEmpty, newIDs.isSubset(of: presentedNewPlaces), backend.status == .signedIn else { return }
          Task { try? await backend.listSeen(detail._id) }
        }
      } else {
        ContentUnavailableView(copy("sharedLists.goneTitle"), systemImage: "person.2",
          description: Text(copy("sharedLists.goneBody")))
      }
    }
    .sheet(isPresented: $askingName) { MemberNamePrompt(kind: "joined") {}.paletteSheet() }
    .task(id: id) {
      guard joined else { return }
      do {
        for try await name in backend.query("users:getMyFirstName", as: String?.self, live: true) {
          try Task.checkCancellation()
          if name == nil { askingName = prompts.claim(for: backend.sessionGeneration) }
          break
        }
      } catch {}
    }
    .confirmationDialog(removal?.title ?? "", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }),
      titleVisibility: .visible, presenting: removal) { action in
      Button(action.confirm, role: .destructive) { operation.run(action.apply) }
      Button(copy("common.cancel"), role: .cancel) {}
    } message: { Text($0.message) }
    .socialOperation(operation, failure: copy("sharedLists.failed"), close: copy("common.close"))
    .alert(copy("sharedLists.failed"), isPresented: $failed) { Button(copy("common.close")) {} }
  }
}
