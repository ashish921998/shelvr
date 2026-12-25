import MapKit
import ShelvrInbox
import SwiftUI
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  private let copy = Copy()
  private let inbox = ShareInbox.system()
  private var work: Task<Void, Never>?
  private var staging: URL?
  private var owner: String?
  private var pending: [InboxPayload] = []
  private let preview = SharePreview()
  private let picks = PlacePicks()
  private lazy var sheet = ShareSheetSession(voiceOver: { UIAccessibility.isVoiceOverRunning },
    onClose: { [weak self] in self?.finish() })

  override func viewDidLoad() {
    super.viewDidLoad()
    view.isOpaque = false
    view.backgroundColor = .clear
    let host = UIHostingController(rootView: ShareSheet(model: sheet, preview: preview, picks: picks, copy: copy,
      publish: { [weak self] in self?.publish() }, retryInput: { [weak self] in self?.read() },
      seePlans: { [weak self] in self?.seePlans($0) }))
    addChild(host)
    host.view.isOpaque = false
    host.view.backgroundColor = .clear
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    owner = inbox?.activeOwner
    read()
  }

  private func finish() {
    work?.cancel()
    clearStage()
    extensionContext?.completeRequest(returningItems: nil)
  }

  private func seePlans(_ operationID: String) {
    guard let scheme = Bundle.main.object(forInfoDictionaryKey: "ShelvrURLScheme") as? String,
      let url = URL(string: "\(scheme)://plans?operation=\(operationID)"),
      let app = sequence(first: self as UIResponder, next: \.next).lazy.compactMap({ $0 as? UIApplication }).first
    else { sheet.state = .needsPro(operationID: operationID, openFailed: true); return }
    app.open(url, options: [:]) { [weak self] opened in
      if opened { self?.sheet.close() } else { self?.sheet.state = .needsPro(operationID: operationID, openFailed: true) }
    }
  }

  private func clearStage() {
    if let staging { try? FileManager.default.removeItem(at: staging) }
    staging = nil
    pending = []
  }

  private func read() {
    guard let inbox else { sheet.state = .unavailable; return }
    sheet.state = .reading
    let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    if let provider = providers.first, providers.count == 1 {
      provider.loadPreviewImage(options: [NSItemProviderPreferredImageSizeKey: NSValue(cgSize: CGSize(width: 390, height: 780))]) { [weak self] item, _ in
        guard let image = item as? UIImage, image.size.width >= 180 else { return }
        Task { @MainActor in self?.preview.image = image }
      }
    }
    work = Task {
      do {
        try Task.checkCancellation()
        let stage = try inbox.stage(owner: owner)
        staging = stage
        var attachments: [ShareAttachment] = []
        for provider in providers {
          if let attachment = try await load(provider, inbox: inbox, stage: stage) { attachments.append(attachment) }
          try Task.checkCancellation()
        }
        pending = ShareAttachment.payloads(attachments)
        guard !pending.isEmpty else { throw ShareInboxError.nothingToSave }
        if pending.count == 1, let text = pending.first, text.kind == .note {
          sheet.state = .searchingPlaces
          let outcome = await PlaceSearch.run(text.value)
          try Task.checkCancellation()
          if case .found(let places) = outcome { picks.chosen = Set(places.prefix(1)) } else { clearStage() }
          sheet.state = ShareSheetState(outcome)
        } else if InboxPayload.socialLink(in: pending) != nil { publish() }
        else { sheet.state = .confirm(signedIn: owner != nil) }
      } catch { fail(error) }
    }
  }

  private func fail(_ error: Error) {
    clearStage()
    sheet.state = error as? ShareInboxError == .ownerChanged ? .unavailable : .inputFailed
  }

  private func showQueued(signedIn: Bool) {
    sheet.state = .queued(signedIn: signedIn)
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    UIAccessibility.post(notification: .announcement, argument: copy(signedIn ? "share.queued" : "share.queuedSignIn"))
    work = Task {
      try? await Task.sleep(for: .seconds(UIAccessibility.isVoiceOverRunning ? 5 : 1.5))
      if !Task.isCancelled { sheet.close() }
    }
  }

  private func publish() {
    guard let inbox, let stage = staging else { return }
    if case .places(let places) = sheet.state {
      let chosen = places.filter(picks.chosen.contains)
      guard !chosen.isEmpty, let payloads = try? chosen.map({ try $0.payload() }) else { return }
      pending = payloads
    }
    let link = InboxPayload.socialLink(in: pending)
    do { try inbox.publish(pending, in: stage) }
    catch { fail(error); return }
    clearStage()
    guard let owner, let link, let client = ShareLinkClient(inbox: inbox, owner: owner) else {
      showQueued(signedIn: owner != nil)
      return
    }
    sheet.state = .sending
    work = Task {
      do {
        try await client.save(link)
        try? inbox.acknowledgeLink(link, stagedAt: stage, owner: owner)
        guard !Task.isCancelled else { return }
        sheet.accepted(link.operationID, client: client)
      } catch {
        if Task.isCancelled { return }
        if inbox.activeOwner != owner { sheet.close(); return }
        switch ShareSheetState(saveFailure: error, operationID: link.operationID) {
        case .queued(let signedIn): showQueued(signedIn: signedIn)
        case let refused: sheet.state = refused
        }
      }
    }
  }

  private func load(_ provider: NSItemProvider, inbox: ShareInbox, stage: URL) async throws -> ShareAttachment? {
    let offers = [UTType.url, .image, .plainText].filter { provider.hasItemConformingToTypeIdentifier($0.identifier) }
    return try await ShareAttachment.firstAvailable(offers) { type in
      if type == .image {
        let image = inbox.newImage(in: stage)
        try await loadImage(from: provider, into: image.file)
        return .payload(image.payload)
      }
      return try await ShareAttachment.loadLink(from: provider, type: type)
    }
  }

  private func loadImage(from provider: NSItemProvider, into file: URL) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
        do {
          guard let url else { throw error ?? CocoaError(.fileReadCorruptFile) }
          try FileManager.default.copyItem(at: url, to: file)
          continuation.resume()
        } catch { continuation.resume(throwing: error) }
      }
    }
  }
}

@Observable @MainActor private final class SharePreview {
  var image: UIImage?
}

private extension ShareSheetState {
  var isPlaces: Bool { if case .places = self { true } else { false } }
  var offersDone: Bool {
    switch action {
    case .checkAgain, .seePlans: true
    default: false
    }
  }
}

@Observable @MainActor private final class PlacePicks {
  var chosen = Set<PickedPlace>()
}

private extension ShelvrStyle.Radius {
  static let logo: CGFloat = 8
  static let sheet: CGFloat = 31
}

private enum SharePalette {
  static let paper = dynamic(0xF1EBE3, 0x171512)
  static let surface = dynamic(0xFFFDF8, 0x25221D)
  static let text = dynamic(0x2B2418, 0xF3EEE6)
  static let muted = dynamic(0x6F6455, 0xA8A093)
  static let ink = dynamic(0x1E1B16, 0xF3EEE6)
  static let onInk = dynamic(0xFFFFFF, 0x171512)
  static let accentText = dynamic(0x935D09, 0xF0B860)
  static let border = dynamic(0xECE3D1, 0x3D382F)
  static let honey = color(0xE6A23C)

  private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
    let light = UIColor(color(light)), dark = UIColor(color(dark))
    return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
  }

  private static func color(_ rgb: UInt32) -> Color {
    Color(.sRGB, red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}

private struct ShareSheet: View {
  let model: ShareSheetSession
  let preview: SharePreview
  let picks: PlacePicks
  let copy: Copy
  let publish: () -> Void
  let retryInput: () -> Void
  let seePlans: (String) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var expanded = false

  private var result: ShareResult? { model.state.result }

  private var title: String { model.state.title(copy) }

  private var announcement: String {
    [title, model.detail(copy)].compactMap { $0 }.joined(separator: " ")
  }

  private var isWorking: Bool {
    switch model.state {
    case .reading, .sending, .checking, .finding, .searchingPlaces: true
    default: false
    }
  }

  var body: some View {
    ZStack(alignment: .bottom) {
      if let preview = preview.image {
        GeometryReader { bounds in
          Image(uiImage: preview).resizable().scaledToFill()
            .frame(width: bounds.size.width, height: bounds.size.height).clipped()
        }.ignoresSafeArea().accessibilityHidden(true)
        Color.black.opacity(0.27).ignoresSafeArea()
      } else {
        Color.black.opacity(0.27).ignoresSafeArea().accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
        header
        ViewThatFits(in: .vertical) {
          details.fixedSize(horizontal: false, vertical: true)
          ScrollView { details }
        }
        .clipped()
        if case .found(let result) = model.state, result.hiddenCount > 0 {
          Button {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { expanded.toggle() }
          } label: {
            HStack(spacing: ShelvrStyle.Space.tight) {
              Text(expanded ? copy("share.showLess") : copy("share.moreSpots", count: result.hiddenCount))
              Image(systemName: "chevron.down").font(.caption.bold()).rotationEffect(.degrees(expanded ? 180 : 0))
                .accessibilityHidden(true)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(SharePalette.accentText)
            .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
          }
        }
        if let button = model.button {
          let disabled = model.state.isPlaces && picks.chosen.isEmpty
          Button { model.dispatch(button, publish: publish, retryInput: retryInput, seePlans: seePlans) } label: {
            Text(button.action.label(copy)).font(.headline).foregroundStyle(SharePalette.onInk)
              .frame(maxWidth: .infinity, minHeight: ShelvrStyle.compactPrimaryHeight)
              .background(SharePalette.ink, in: Capsule())
              .opacity(disabled ? 0.4 : 1)
          }
          .disabled(disabled)
        }
        if model.state.offersDone {
          Button(copy("common.done"), action: model.close).font(.headline).foregroundStyle(SharePalette.text)
            .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen).padding(.top, 10).padding(.bottom, ShelvrStyle.Space.related)
      .foregroundStyle(SharePalette.text)
      .background(SharePalette.paper
        .clipShape(.rect(topLeadingRadius: ShelvrStyle.Radius.sheet, topTrailingRadius: ShelvrStyle.Radius.sheet)).ignoresSafeArea(edges: .bottom))
      .onChange(of: announcement) { _, status in
        switch model.state {
        case .finding, .pending, .unknown, .progressUnavailable, .failed, .empty, .skipped, .found, .places, .noPlace, .searchFailed, .needsPro:
          UIAccessibility.post(notification: .announcement, argument: status)
        default: break
        }
      }
      .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: title)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: result?.spots.count)
    }
  }

  private var header: some View {
    HStack(spacing: ShelvrStyle.Space.related) {
      if let path = Bundle.main.path(forResource: "icon", ofType: "png"), let icon = UIImage(contentsOfFile: path) {
        Image(uiImage: icon).resizable().frame(width: 27, height: 27).clipShape(.rect(cornerRadius: ShelvrStyle.Radius.logo))
          .accessibilityHidden(true)
      }
      Text(verbatim: "Shelvr").font(.headline)
      Spacer()
      Button(action: model.close) {
        Image(systemName: "xmark").font(.subheadline.bold()).foregroundStyle(SharePalette.text)
          .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
          .background(SharePalette.surface, in: Circle())
      }.accessibilityLabel(copy("common.close"))
    }
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.screen) {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        Text(title).font(.custom("BricolageGrotesque-DisplayBold", size: 34, relativeTo: .largeTitle)).tracking(-1)
          .accessibilityAddTraits(.isHeader)
          .contentTransition(.identity)
        if let detail = model.detail(copy) {
          Text(detail).font(.subheadline).foregroundStyle(SharePalette.muted)
        }
        if isWorking { WorkingBar(reduceMotion: reduceMotion).padding(.top, ShelvrStyle.Space.related) }
      }
      if case .places(let places) = model.state {
        card {
          ForEach(places.indices, id: \.self) { index in
            placeRow(places[index]).overlay(alignment: .top) { if index > 0 { separator } }
          }
        }
      }
      if let result {
        let spots = result.visibleSpots(expanded: expanded)
        card {
          ForEach(Array(spots.enumerated()), id: \.offset) { index, spot in
            row(glyph: spot.emoji, name: spot.name, line: line(for: spot, in: result))
              .accessibilityElement(children: .combine)
              .overlay(alignment: .top) { if index > 0 { separator } }
              .transition(.opacity)
          }
          ForEach(0..<result.skeletonCount, id: \.self) { _ in
            skeleton.overlay(alignment: .top) { separator }.transition(.opacity)
          }
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func line(for spot: ShareResult.Spot, in result: ShareResult) -> String? {
    if result.mappedCount > 0, !spot.isMapped { return copy("spots.notOnMap") }
    let parts = [copy.placeCategory(spot.category), spot.city].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  private func card(@ViewBuilder _ rows: () -> some View) -> some View {
    VStack(spacing: 0) { rows() }
      .background(SharePalette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.card))
  }

  private var separator: some View {
    Rectangle().fill(SharePalette.border).frame(height: 1)
      .padding(.leading, ShelvrStyle.Space.inset + ShelvrStyle.tileSide + ShelvrStyle.Space.row)
  }

  private func row(glyph: String?, name: String, line: String?, @ViewBuilder accessory: () -> some View = { EmptyView() }) -> some View {
    HStack(spacing: ShelvrStyle.Space.row) {
      Group {
        if let glyph { Text(glyph).font(.title2) }
        else { Image(systemName: "mappin.and.ellipse").font(.title3).foregroundStyle(SharePalette.muted) }
      }
      .accessibilityHidden(true)
      .frame(width: ShelvrStyle.tileSide, height: ShelvrStyle.tileSide)
      .background(SharePalette.paper, in: .rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
      VStack(alignment: .leading, spacing: 2) {
        Text(name).font(.headline.bold())
        if let line { Text(line).font(.subheadline).foregroundStyle(SharePalette.muted).lineLimit(2) }
      }
      .multilineTextAlignment(.leading)
      Spacer(minLength: 0)
      accessory()
    }
    .padding(.horizontal, ShelvrStyle.Space.inset).padding(.vertical, ShelvrStyle.Space.row)
  }

  private func placeRow(_ place: PickedPlace) -> some View {
    let chosen = picks.chosen.contains(place)
    return Button {
      if chosen { picks.chosen.remove(place) } else { picks.chosen.insert(place) }
    } label: {
      row(glyph: PlaceGlyph.emoji(category: place.category, cuisine: nil), name: place.name, line: place.address ?? place.city) {
        Image(systemName: chosen ? "checkmark.circle.fill" : "circle").font(.title3)
          .foregroundStyle(chosen ? SharePalette.ink : SharePalette.muted)
          .accessibilityHidden(true)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
  }

  private var skeleton: some View {
    HStack(spacing: ShelvrStyle.Space.row) {
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile).frame(width: ShelvrStyle.tileSide, height: ShelvrStyle.tileSide)
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        Capsule().frame(maxWidth: 160, maxHeight: 13)
        Capsule().frame(maxWidth: 88, maxHeight: 10)
      }
      Spacer()
    }
    .padding(.horizontal, ShelvrStyle.Space.inset).padding(.vertical, ShelvrStyle.Space.row)
    .foregroundStyle(SharePalette.border)
    .phaseAnimator(reduceMotion ? [false] : [false, true]) { row, dim in
      row.opacity(dim ? 0.45 : 1)
    } animation: { _ in .easeInOut(duration: 0.6) }
    .accessibilityHidden(true)
  }
}

private struct WorkingBar: View {
  let reduceMotion: Bool

  var body: some View {
    GeometryReader { bar in
      Capsule().fill(SharePalette.honey).frame(width: bar.size.width * 0.35)
        .phaseAnimator(reduceMotion ? [false] : [false, true]) { fill, end in
          fill.offset(x: end ? bar.size.width * 0.65 : 0)
        } animation: { _ in .easeInOut(duration: 0.9) }
    }
    .frame(height: 4)
    .background(SharePalette.border, in: Capsule())
    .clipShape(Capsule())
    .accessibilityRepresentation { ProgressView() }
  }
}
