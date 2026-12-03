import ShelvrKit
import SwiftUI

struct LibraryItemView: View {
  let id: String
  var from: String?
  @Environment(\.scenePhase) private var phase
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.colorScheme) private var scheme
  @AppStorage("swift.appearance") private var appearance = "system"
  @State private var confirmingDelete = false
  @State private var busy = false
  @State private var message = ""
  @State private var save: LibrarySave?
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0
  @State private var recorded = false
  @State private var retryGate = SocialOperation(placement: "item_detail")

  private var openable: Bool { save?.status == "ready" && phase == .active }

  private var back: some View {
    Button { dismiss() } label: { ItemRoundButton(symbol: "chevron.left").frame(minWidth: 44, minHeight: 44) }
      .buttonStyle(HomeChromePressStyle())
      .foregroundStyle(.primary)
      .accessibilityLabel(copy("common.back"))
  }

  var body: some View {
    let palette = HomeChromePalette(scheme, appearance: appearance)
    Group {
      if failed { Button(copy("common.retry")) { attempt += 1 } }
      else if let save { detail(save, palette: palette) }
      else if loaded { ContentUnavailableView(copy("common.unavailable"), systemImage: "bookmark.slash") }
      else { ProgressView() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(palette.background.ignoresSafeArea())
    .overlay(alignment: .topLeading) { back.padding(.leading, 12) }
    .overlay(alignment: .topTrailing) { if let save { more(save).padding(.trailing, 12) } }
    .toolbar(.hidden, for: .navigationBar)
    .background { SwipeBackWhenBarHidden() }
    .socialOperation(retryGate, failure: copy("errors.retryTitle"), close: copy("common.close"))
    .confirmationDialog(copy("item.deleteTitle"), isPresented: $confirmingDelete, titleVisibility: .visible) {
      Button(copy("item.deleteEverywhere"), role: .destructive) { Task { await remove() } }
      Button(copy("common.cancel"), role: .cancel) {}
    } message: { Text(copy("item.deleteBody")) }
    .onAppear(perform: recordOpen)
    .onDisappear { recorded = false }
    .onChange(of: openable) { recordOpen() }
    .task(id: "\(id)-\(attempt)") {
      save = nil; loaded = false; failed = false
      do {
        for try await save in backend.librarySave(id: id) {
          guard !Task.isCancelled else { return }
          self.save = save; loaded = true
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func sourceURL(_ save: LibrarySave) -> URL? {
    guard let raw = save.url, let url = URL(string: raw),
      ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil else { return nil }
    return url
  }

  private func detail(_ save: LibrarySave, palette: HomeChromePalette) -> some View {
    let pins = save.placePins ?? []
    let cover = (save.imageUrl ?? save.heroImageUrl).flatMap(URL.init(string:))
    return ScrollView {
      VStack(spacing: 16) {
        if let cover {
          SavePhotoPreview(url: cover, title: save.name(copy: copy), aspect: 1, corner: 24)
            .frame(width: 252)
            .shadow(color: palette.shadow.opacity(0.18), radius: 18, y: 8)
            .id(cover).padding(.top, 8)
        }
        else { Color.clear.frame(height: 48) }
        VStack(spacing: 8) {
          Text(save.name(copy: copy))
            .font(.title.bold()).multilineTextAlignment(.center)
            .accessibilityAddTraits(.isHeader)
          MetaLine(parts: metaParts(save, pins: pins))
        }
        .frame(maxWidth: .infinity)
        if save.status == "processing" { Label(copy("item.reading"), systemImage: "clock") }
        if save.status == "failed" { Text(copy("homePlaces.reviewFailed")) }
        if save.enrichment == "partial" { Text(copy("item.partial")).font(.callout) }
        if let note = save.note { Text(note).textSelection(.enabled) }
        if let url = sourceURL(save) { sourceRow(save, url: url, palette: palette) }
        ForEach(Array(pins.enumerated()), id: \.offset) { _, pin in ItemPlaceRow(pin: pin, palette: palette) }
        detailsSection(save, palette: palette)
        LibraryItemContents(save: save)
        if pins.contains(where: { $0.lat != nil && $0.lng != nil }) { ItemMapCard(pins: pins) }
        TimelineView(.periodic(from: .now, by: 30)) { time in
          if save.canRetry(at: time.date) {
            Button(copy("common.retry")) { retryGate.run { try await retry() } }
              .disabled(busy || retryGate.busy)
          }
        }
        if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
      }
      .font(.body)
      .foregroundStyle(palette.foreground)
      .frame(maxWidth: .infinity).padding(.horizontal, 16).padding(.bottom, 24)
    }
    .background(alignment: .top) {
      if let cover { ItemCoverWash(url: cover, background: palette.background).ignoresSafeArea(edges: .top) }
    }
    .safeAreaPadding(.top, 52)
    .safeAreaInset(edge: .bottom) { bottomBar(save, pins: pins, palette: palette) }
  }

  private func metaParts(_ save: LibrarySave, pins: [EditablePlace]) -> [MetaLine.Part] {
    var parts: [MetaLine.Part] = []
    if let city = save.cities?.first { parts.append(.init(symbol: "mappin", text: city)) }
    if !pins.isEmpty { parts.append(.init(symbol: "mappin.and.ellipse", text: copy("passport.placesCount", count: pins.count))) }
    parts.append(.init(symbol: "calendar", text: save.created.formatted(.dateTime.month(.abbreviated).day())))
    return parts
  }

  private func sourceRow(_ save: LibrarySave, url: URL, palette: HomeChromePalette) -> some View {
    let host = url.host ?? ""
    return Link(destination: url) {
      HStack(spacing: 12) {
        Image(systemName: "link").font(.title3).foregroundStyle(palette.primaryText)
          .frame(width: 52, height: 52).background(palette.background, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(copy("item.savedFrom", ["source": save.siteName ?? host])).font(.subheadline.bold()).lineLimit(2)
          Text(host).font(.caption.weight(.semibold)).foregroundStyle(palette.muted).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(10).frame(minHeight: 44)
      .pill(palette, radius: 30)
      .contentShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
    }
    .buttonStyle(HomeChromePressStyle())
    .foregroundStyle(palette.foreground)
    .environment(\.openURL, OpenURLAction { _ in
      Analytics.itemAction(save, "open_source")
      return .systemAction
    })
  }

  @ViewBuilder
  private func detailsSection(_ save: LibrarySave, palette: HomeChromePalette) -> some View {
    let extra = save.note == nil ? save.content.flatMap { $0 == save.description ? nil : $0 } : nil
    if save.description?.isEmpty == false || extra?.isEmpty == false {
      VStack(alignment: .leading, spacing: 8) {
        Text(copy("item.details")).font(.headline.bold()).accessibilityAddTraits(.isHeader)
        if let description = save.description { Text(description).foregroundStyle(palette.muted) }
        if let extra { Text(extra).foregroundStyle(palette.muted) }
      }
      .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
    }
  }

  private func more(_ save: LibrarySave) -> some View {
    Menu {
      if save.status == "ready", let link = AppLink("/edit-save-places?itemId=" + id) {
        NavigationLink(value: link) { Label(copy("placeCorrection.title"), systemImage: "pencil") }
      }
      shareLink(save) { Label(copy("common.share"), systemImage: "square.and.arrow.up") }
      Button(copy("common.delete"), role: .destructive) { confirmingDelete = true }
        .disabled(busy)
    } label: { ItemRoundButton(symbol: "ellipsis").frame(minWidth: 44, minHeight: 44) }
      .foregroundStyle(.primary)
      .accessibilityLabel(copy("item.actions"))
  }

  @ViewBuilder
  private func shareLink<Label: View>(_ save: LibrarySave, @ViewBuilder label: () -> Label) -> some View {
    if let url = sourceURL(save) { ShareLink(item: url, label: label) }
    else { ShareLink(item: save.name(copy: copy), label: label) }
  }

  private func planLink(_ save: LibrarySave, pins: [EditablePlace]) -> AppLink? {
    guard let city = save.cities?.first, !pins.isEmpty else { return nil }
    var parts = URLComponents()
    parts.path = "/go-out"
    parts.queryItems = [URLQueryItem(name: "city", value: city)]
    return parts.string.flatMap { AppLink($0) }
  }

  @ViewBuilder
  private func bottomBar(_ save: LibrarySave, pins: [EditablePlace], palette: HomeChromePalette) -> some View {
    let plan = planLink(save, pins: pins)
    let url = sourceURL(save)
    if plan != nil || url != nil {
      HStack(spacing: 12) {
        if let plan {
          NavigationLink(value: plan) {
            Label(copy("homePlaces.planDate"), systemImage: "figure.walk").frame(maxWidth: .infinity)
          }.inkButton(palette)
        } else if let url {
          Link(destination: url) {
            Label(copy("item.openSite", ["site": save.siteName ?? url.host ?? ""]), systemImage: "arrow.up.right.square")
              .frame(maxWidth: .infinity)
          }
          .inkButton(palette)
          .environment(\.openURL, OpenURLAction { _ in
            Analytics.itemAction(save, "open_source")
            return .systemAction
          })
        }
        shareLink(save) {
          ItemRoundButton(symbol: "square.and.arrow.up", size: 52, fill: AnyShapeStyle(palette.frame))
            .shadow(color: palette.shadow.opacity(0.14), radius: 8, y: 3)
            .frame(minWidth: 44, minHeight: 44)
        }
        .foregroundStyle(palette.foreground)
        .accessibilityLabel(copy("common.share"))
      }
      .padding(.horizontal, 16).padding(.vertical, 8)
    }
  }

  private func retry() async throws {
    guard !busy, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    busy = true
    defer { busy = false }
    do {
      let scheduled = try await backend.retrySave(id)
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      message = scheduled ? "" : copy("item.stillWorking")
    } catch {
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      throw error
    }
  }

  private func recordOpen() {
    guard !recorded, openable, let save else { return }
    recorded = true
    Analytics.itemOpened(save, source: from)
  }

  private func remove() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    let deleted = save
    let generation = backend.sessionGeneration
    do {
      try await backend.deleteSave(id)
      if let deleted, generation == backend.sessionGeneration { Analytics.itemDeleted(deleted, surface: "item_detail") }
      dismiss()
    }
    catch { message = copy("item.deleteFailed") }
  }
}
