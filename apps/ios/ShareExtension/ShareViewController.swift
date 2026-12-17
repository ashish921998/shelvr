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
      publish: { [weak self] in self?.publish() }, retryInput: { [weak self] in self?.read() }))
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
        showQueued(signedIn: true)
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
}

@Observable @MainActor private final class PlacePicks {
  var chosen = Set<PickedPlace>()
}

private extension ShelvrStyle.Radius {
  static let logo: CGFloat = 8
  static let sheet: CGFloat = 31
}

private enum SharePalette {
  static let gold = color(0xEDAD45)
  static let ink = color(0x2B2418)
  static let surface = color(0xFFF9EB)
  static let success = color(0x2F805D)
  static let background = color(0xF1EBE3)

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
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var expanded = false
  private let gold = SharePalette.gold
  private let ink = SharePalette.ink

  private var result: ShareResult? { model.state.result }


  private var title: String { model.state.title(copy) }

  private var announcement: String {
    [title, model.state.detail(copy)].compactMap { $0 }.joined(separator: " ")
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
        SharePalette.background.ignoresSafeArea()
      }
      VStack(alignment: .leading, spacing: 16) {
        HStack(spacing: 8) {
          if let path = Bundle.main.path(forResource: "icon", ofType: "png"), let icon = UIImage(contentsOfFile: path) {
            Image(uiImage: icon).resizable().frame(width: 27, height: 27).clipShape(.rect(cornerRadius: ShelvrStyle.Radius.logo))
              .accessibilityHidden(true)
          }
          Text(verbatim: "Shelvr").font(.headline)
          Spacer()
          Button(action: model.close) {
            Image(systemName: "xmark").font(.subheadline.bold())
              .frame(width: 32, height: 32).background(ink.opacity(0.07), in: Circle())
              .frame(width: 44, height: 44)
          }.accessibilityLabel(copy("common.close"))
        }
        ViewThatFits(in: .vertical) {
          details.fixedSize(horizontal: false, vertical: true)
          ScrollView { details }
        }
        .clipped()
        if case .found(let result) = model.state, result.hiddenCount > 0 {
          Button {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { expanded.toggle() }
          } label: {
            HStack(spacing: 6) {
              Text(expanded ? copy("share.showLess") : copy("share.moreSpots", count: result.hiddenCount))
              Image(systemName: "chevron.down").font(.caption.bold()).rotationEffect(.degrees(expanded ? 180 : 0))
            }
            .font(.subheadline.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(gold.opacity(0.13), in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
          }
        }
        if let button = model.button {
          Button { model.dispatch(button, publish: publish, retryInput: retryInput) } label: {
            Text(button.action.label(copy)).font(.headline).frame(maxWidth: .infinity, minHeight: 52)
              .background(gold, in: .rect(cornerRadius: ShelvrStyle.Radius.action))
          }
          .disabled(model.state.isPlaces && picks.chosen.isEmpty)
        }
        if case .checkAgain = model.state.action {
          Button(copy("common.done"), action: model.close).frame(minHeight: ShelvrStyle.hitTarget)
        }
      }
      .padding(.horizontal, 22).padding(.top, 12).padding(.bottom, 12)
      .foregroundStyle(ink)
      .background(SharePalette.surface
        .clipShape(.rect(topLeadingRadius: ShelvrStyle.Radius.sheet, topTrailingRadius: ShelvrStyle.Radius.sheet)).ignoresSafeArea(edges: .bottom)
        .shadow(color: ink.opacity(0.15), radius: 16, y: -3))
      .onChange(of: announcement) { _, status in
        switch model.state {
        case .finding, .pending, .unknown, .progressUnavailable, .failed, .empty, .skipped, .found, .places, .noPlace, .searchFailed:
          UIAccessibility.post(notification: .announcement, argument: status)
        default: break
        }
      }
      .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: title)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: result?.spots.count)
    }
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        switch model.state {
        case .reading, .sending, .checking, .finding, .searchingPlaces: ProgressView().tint(ink)
        default: EmptyView()
        }
        Text(title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
          .contentTransition(.identity)
      }
      if let detail = model.state.detail(copy) { Text(detail) }
      if case .places(let places) = model.state {
        ForEach(places, id: \.self) { place in placeRow(place) }
      }
      if let result {
        let spots = result.visibleSpots(expanded: expanded)
        ForEach(spots.indices, id: \.self) { index in
          let spot = spots[index]
          HStack(spacing: 14) {
            Group {
              if let emoji = spot.emoji { Text(emoji).accessibilityHidden(true) } else { Image(systemName: "mappin.and.ellipse") }
            }
            .font(.title2).frame(width: 50, height: 50)
            .background(gold.opacity(0.22), in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
            VStack(alignment: .leading, spacing: 3) {
              Text(spot.name).font(.headline)
              if let city = spot.city { Text(city).font(.subheadline).foregroundStyle(ink.opacity(0.72)) }
            }
            Spacer()
            if !result.isSearching {
              Image(systemName: "checkmark.circle.fill").foregroundStyle(SharePalette.success)
            }
          }.accessibilityElement(children: .combine).transition(.opacity)
        }
        ForEach(0..<result.skeletonCount, id: \.self) { _ in
          skeleton.transition(.opacity)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func placeRow(_ place: PickedPlace) -> some View {
    let chosen = picks.chosen.contains(place)
    return Button {
      if chosen { picks.chosen.remove(place) } else { picks.chosen.insert(place) }
    } label: {
      HStack(spacing: 14) {
        Group {
          if let emoji = PlaceGlyph.emoji(category: place.category, cuisine: nil) { Text(emoji) } else { Image(systemName: "mappin.and.ellipse") }
        }
        .font(.title2).frame(width: 50, height: 50)
        .background(gold.opacity(0.22), in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
        .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          Text(place.name).font(.headline)
          Text(place.address ?? place.city).font(.subheadline).foregroundStyle(ink.opacity(0.72)).lineLimit(2)
        }
        .multilineTextAlignment(.leading)
        Spacer()
        Image(systemName: chosen ? "checkmark.circle.fill" : "circle").font(.title3)
          .foregroundStyle(chosen ? SharePalette.success : ink.opacity(0.35))
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
  }

  private var skeleton: some View {
    HStack(spacing: 14) {
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile).frame(width: 50, height: 50)
      VStack(alignment: .leading, spacing: 8) {
        Capsule().frame(maxWidth: 160, maxHeight: 13)
        Capsule().frame(maxWidth: 88, maxHeight: 10)
      }
      Spacer()
    }
    .foregroundStyle(ink.opacity(0.12))
    .phaseAnimator(reduceMotion ? [false] : [false, true]) { row, dim in
      row.opacity(dim ? 0.45 : 1)
    } animation: { _ in .easeInOut(duration: 0.6) }
    .accessibilityHidden(true)
  }
}
