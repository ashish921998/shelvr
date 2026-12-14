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
  private var closed = false
  private let sheet = SheetModel()

  override func viewDidLoad() {
    super.viewDidLoad()
    view.isOpaque = false
    view.backgroundColor = .clear
    let host = UIHostingController(rootView: ShareSheet(model: sheet, copy: copy,
      close: { [weak self] in self?.close() }, action: { [weak self] in self?.act() }))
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

  private func act() {
    switch sheet.state {
    case .confirm: publish()
    case .failed: read()
    default: close()
    }
  }

  private func close() {
    guard !closed else { return }
    closed = true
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
        Task { @MainActor in self?.sheet.preview = image }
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
        if InboxPayload.socialLink(in: pending) != nil { publish() }
        else { sheet.state = .confirm(signedIn: owner != nil) }
      } catch { fail(error) }
    }
  }

  private func fail(_ error: Error) {
    clearStage()
    sheet.state = error as? ShareInboxError == .ownerChanged ? .unavailable : .failed
  }

  private func showQueued(signedIn: Bool) {
    sheet.state = .queued(signedIn: signedIn)
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    UIAccessibility.post(notification: .announcement, argument: copy(signedIn ? "share.queued" : "share.queuedSignIn"))
    work = Task {
      try? await Task.sleep(for: .seconds(UIAccessibility.isVoiceOverRunning ? 5 : 1.5))
      if !Task.isCancelled { close() }
    }
  }

  private func publish() {
    guard let inbox, let stage = staging else { return }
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
        sheet.state = .finding(nil)
        var settled: ShareResult?
        let deadline = ContinuousClock.now.advanced(by: .seconds(20))
        while ContinuousClock.now < deadline {
          guard let result = try? await client.result(link.operationID) else { break }
          if !result.isSearching { settled = result; break }
          sheet.state = .finding(result)
          try await Task.sleep(for: .milliseconds(500))
        }
        try Task.checkCancellation()
        guard inbox.activeOwner == owner else { close(); return }
        sheet.state = .saved(settled)
        if !UIAccessibility.isVoiceOverRunning && (settled?.hiddenCount ?? 0) == 0 {
          try await Task.sleep(for: .seconds(4))
          close()
        }
      } catch {
        if Task.isCancelled { return }
        if inbox.activeOwner != owner { close(); return }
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

@Observable @MainActor private final class SheetModel {
  enum State {
    case reading, confirm(signedIn: Bool), sending, finding(ShareResult?), saved(ShareResult?)
    case queued(signedIn: Bool), failed, unavailable
  }
  var preview: UIImage?
  var state = State.reading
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
  static let paper = color(0xF2E3C2)
  static let park = color(0xB8CF9E)
  static let river = color(0x8CC2CF)

  private static func color(_ rgb: UInt32) -> Color {
    Color(.sRGB, red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}

private struct ShareSheet: View {
  let model: SheetModel
  let copy: Copy
  let close: () -> Void
  let action: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var expanded = false
  private let gold = SharePalette.gold
  private let ink = SharePalette.ink

  private var result: ShareResult? {
    switch model.state {
    case .finding(let result), .saved(let result): result
    default: nil
    }
  }

  private var searching: Bool {
    switch model.state {
    case .sending, .finding: true
    default: false
    }
  }

  private var title: String {
    switch model.state {
    case .reading: copy("share.reading")
    case .sending: copy("spots.finding")
    case .confirm: copy("capture.add")
    case .finding: copy("capture.linkSaved")
    case .saved(let result):
      if let result, !result.spots.isEmpty { copy("spots.count", count: result.spots.count) }
      else { copy("share.success") }
    case .queued(let signedIn): copy(signedIn ? "share.queued" : "share.queuedSignIn")
    case .failed, .unavailable: copy("share.itemFailure")
    }
  }

  private var button: String? {
    switch model.state {
    case .reading, .sending: nil
    case .confirm: copy("common.save")
    case .failed: copy("common.tryAgain")
    default: copy("common.done")
    }
  }

  var body: some View {
    ZStack(alignment: .bottom) {
      if let preview = model.preview {
        GeometryReader { bounds in
          Image(uiImage: preview).resizable().scaledToFill()
            .frame(width: bounds.size.width, height: bounds.size.height).clipped()
        }.ignoresSafeArea().accessibilityHidden(true)
        Color.black.opacity(0.27).ignoresSafeArea()
      } else {
        ShareMapBackdrop(gold: gold, ink: ink, searching: searching)
          .ignoresSafeArea().accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 16) {
        HStack(spacing: 8) {
          if let path = Bundle.main.path(forResource: "icon", ofType: "png"), let icon = UIImage(contentsOfFile: path) {
            Image(uiImage: icon).resizable().frame(width: 27, height: 27).clipShape(.rect(cornerRadius: ShelvrStyle.Radius.logo))
              .accessibilityHidden(true)
          }
          Text(verbatim: "Shelvr").font(.headline)
          Spacer()
          Button(action: close) {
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
        if case .saved(let result?) = model.state, result.hiddenCount > 0 {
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
        if let button {
          Button(action: action) {
            Text(button).font(.headline).frame(maxWidth: .infinity, minHeight: 52)
              .background(gold, in: .rect(cornerRadius: ShelvrStyle.Radius.action))
          }
        }
      }
      .padding(.horizontal, 22).padding(.top, 12).padding(.bottom, 12)
      .foregroundStyle(ink)
      .background(SharePalette.surface
        .clipShape(.rect(topLeadingRadius: ShelvrStyle.Radius.sheet, topTrailingRadius: ShelvrStyle.Radius.sheet)).ignoresSafeArea(edges: .bottom)
        .shadow(color: ink.opacity(0.15), radius: 16, y: -3))
      .onChange(of: title) { _, status in
        switch model.state {
        case .finding, .saved:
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
        case .reading: ProgressView().tint(ink)
        case .finding(let progress?) where !progress.spots.isEmpty:
          ProgressView().tint(ink)
        default: EmptyView()
        }
        Text(title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
          .contentTransition(.identity)
      }
      switch model.state {
      case .sending, .finding:
        if model.preview != nil && result?.spots.isEmpty != false { SpotSearchMap(gold: gold, ink: ink) }
      case .confirm(let signedIn):
        Text(copy(signedIn ? "share.openToFinish" : "share.openToSignIn"))
      case .saved(let result):
        if let result, result.spots.isEmpty {
          Text(copy(result.status == "failed" ? "homePlaces.reviewFailed" : "homePlaces.noPlaceNone"))
        }
      default: EmptyView()
      }
      if let result {
        let spots = result.visibleSpots(expanded: expanded)
        ForEach(spots.indices, id: \.self) { index in
          let spot = spots[index]
          HStack(spacing: 14) {
            Image(systemName: "mappin.and.ellipse").font(.title2).frame(width: 50, height: 50)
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

private struct ShareMapBackdrop: View {
  let gold: Color
  let ink: Color
  let searching: Bool

  var body: some View {
    GeometryReader { bounds in
      let width = bounds.size.width
      let center = bounds.size.height * 0.22
      Canvas { context, size in
        let paper = SharePalette.paper
        context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(paper))
        context.translateBy(x: width * 0.5, y: center)
        context.rotate(by: .degrees(-16))
        let scale = width / 390
        context.scaleBy(x: scale, y: scale)
        for (x, y) in [(-215, -165), (55, 58), (-130, 245), (92, -285)] {
          let park = Path(roundedRect: CGRect(x: x, y: y, width: 122, height: 86), cornerRadius: ShelvrStyle.Radius.option)
          context.fill(park, with: .color(SharePalette.park))
        }
        var river = Path()
        river.move(to: CGPoint(x: 140, y: -400))
        river.addCurve(to: CGPoint(x: 105, y: 25), control1: CGPoint(x: 325, y: -54), control2: CGPoint(x: 42, y: -140))
        river.addCurve(to: CGPoint(x: -230, y: 480), control1: CGPoint(x: 192, y: 277), control2: CGPoint(x: -348, y: 100))
        context.stroke(river, with: .color(SharePalette.river), lineWidth: 47)
        var streets = Path()
        for x in stride(from: -550, through: 550, by: 64) {
          streets.move(to: CGPoint(x: x, y: -400))
          streets.addLine(to: CGPoint(x: x + 110, y: 1000))
        }
        for y in stride(from: -400, through: 1000, by: 48) {
          streets.move(to: CGPoint(x: -550, y: y))
          streets.addLine(to: CGPoint(x: 550, y: y))
        }
        context.stroke(streets, with: .color(.white.opacity(0.72)), lineWidth: 6)
        var trail = Path()
        trail.move(to: CGPoint(x: -265, y: 44))
        trail.addCurve(to: .zero, control1: CGPoint(x: -118, y: -155), control2: CGPoint(x: -124, y: 126))
        trail.addCurve(to: CGPoint(x: 280, y: -62), control1: CGPoint(x: 76, y: -92), control2: CGPoint(x: 124, y: 120))
        context.stroke(trail, with: .color(ink.opacity(0.55)), style: StrokeStyle(lineWidth: 3, lineCap: .round, dash: [5, 8]))
      }
      SearchMarker(gold: gold, ink: ink, searching: searching)
        .frame(width: width, height: 110)
        .scaleEffect(1.3)
        .position(x: width / 2, y: center)
    }
  }
}

private struct SpotSearchMap: View {
  let gold: Color
  let ink: Color

  var body: some View {
    GeometryReader { bounds in
      let width = bounds.size.width
      ZStack {
        Canvas { context, size in
          let park = Path(roundedRect: CGRect(x: width * 0.12, y: 18, width: width * 0.26, height: 48), cornerRadius: ShelvrStyle.Radius.tile)
          context.fill(park, with: .color(SharePalette.park))
          var river = Path()
          river.move(to: CGPoint(x: width * 0.8, y: -15))
          river.addCurve(to: CGPoint(x: width * 0.92, y: size.height + 15),
            control1: CGPoint(x: width * 0.56, y: 55), control2: CGPoint(x: width * 0.96, y: 40))
          context.stroke(river, with: .color(SharePalette.river), lineWidth: 23)
          var streets = Path()
          for x in stride(from: -40.0, through: Double(width) + 40, by: 54) {
            streets.move(to: CGPoint(x: x, y: 0))
            streets.addLine(to: CGPoint(x: x + 33, y: size.height))
          }
          for y in [17.0, 65, 107] {
            streets.move(to: CGPoint(x: 0, y: y))
            streets.addLine(to: CGPoint(x: width, y: y - 39))
          }
          context.stroke(streets, with: .color(.white.opacity(0.9)), lineWidth: 6)
        }
        .background(gold.opacity(0.19))
        SearchMarker(gold: gold, ink: ink, searching: true)
      }
    }
    .frame(height: 108)
    .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.action))
    .accessibilityHidden(true)
  }
}

private struct SearchMarker: View {
  let gold: Color
  let ink: Color
  let searching: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    if reduceMotion || !searching {
      marker
    } else {
      PhaseAnimator([false, true]) { active in
        ZStack {
          Circle().fill(gold.opacity(active ? 0.18 : 0.5)).frame(width: 62, height: 62)
            .scaleEffect(active ? 1.25 : 0.9)
          marker
          Image(systemName: "magnifyingglass").font(.title.bold())
            .frame(width: 48, height: 48).background(.white, in: Circle())
            .shadow(color: ink.opacity(0.16), radius: 3, y: 2)
            .offset(x: active ? 56 : -56, y: active ? -9 : 9)
        }
      } animation: { _ in .easeInOut(duration: 0.6) }
    }
  }

  private var marker: some View {
    Image(systemName: "mappin.circle.fill").font(.largeTitle).imageScale(.large)
      .symbolRenderingMode(.palette).foregroundStyle(ink, gold)
      .background(.white, in: Circle())
  }
}
