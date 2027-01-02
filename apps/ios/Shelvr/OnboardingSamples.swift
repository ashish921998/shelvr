import MapKit
import ShelvrInbox
import ShelvrKit
import SwiftUI
import WebKit

struct SampleMapPicture {
  let image: UIImage
  let points: [CGPoint]
}

@MainActor enum SampleMapPictures {
  private static var done: [String: SampleMapPicture] = [:]
  private static var running: [String: Task<SampleMapPicture?, Never>] = [:]

  static func picture(_ places: [CLLocationCoordinate2D], key: String, size: CGSize, top: CGFloat, dark: Bool) async -> SampleMapPicture? {
    guard !places.isEmpty, size.width > 1, size.height > 1 else { return nil }
    let id = "\(key)-\(Int(size.width))x\(Int(size.height))-\(Int(top))-\(dark)"
    if let picture = done[id] { return picture }
    let task = running[id] ?? Task { await render(places, size: size, top: top, dark: dark) }
    running[id] = task
    let picture = await task.value
    running[id] = nil
    if let picture { done[id] = picture }
    return picture
  }

  static func photos(_ places: [CLLocationCoordinate2D]) async -> [UIImage?] {
    let tasks = places.map { place in Task { await PlacePhotos.shared.photo(for: .spot(place)) } }
    var images: [UIImage?] = []
    for task in tasks { images.append(await task.value) }
    return images
  }

  private static func render(_ places: [CLLocationCoordinate2D], size: CGSize, top: CGFloat, dark: Bool) async -> SampleMapPicture? {
    let lats = places.map(\.latitude), lngs = places.map(\.longitude)
    let center = CLLocationCoordinate2D(latitude: (lats.min()! + lats.max()!) / 2, longitude: (lngs.min()! + lngs.max()!) / 2)
    let options = MKMapSnapshotter.Options()
    options.region = MKCoordinateRegion(center: center, span: MKCoordinateSpan(
      latitudeDelta: max((lats.max()! - lats.min()!) * 1.8, 0.004), longitudeDelta: max((lngs.max()! - lngs.min()!) * 1.8, 0.004)))
    options.size = size
    options.traitCollection = UITraitCollection(userInterfaceStyle: dark ? .dark : .light)
    let configuration = MKStandardMapConfiguration(emphasisStyle: .muted)
    configuration.pointOfInterestFilter = .excludingAll
    options.preferredConfiguration = configuration
    guard let snapshot = try? await MKMapSnapshotter(options: options).start() else { return nil }
    let points = spread(places.map { snapshot.point(for: $0) }, in: size, top: top)
      .map { CGPoint(x: $0.x / size.width, y: $0.y / size.height) }
    return SampleMapPicture(image: snapshot.image, points: points)
  }

  static func spread(_ points: [CGPoint], in size: CGSize, top: CGFloat) -> [CGPoint] {
    var points = points
    let box = CGSize(width: SampleMapPin.width, height: SampleMapPin.side + 56)
    let minX = box.width / 2, maxX = max(minX, size.width - box.width / 2)
    let minY = top + SampleMapPin.side / 2, maxY = max(minY, size.height - box.height + SampleMapPin.side / 2 - 4)
    let stacks = maxY - minY >= box.height * CGFloat(points.count - 1)
    for _ in 0..<24 {
      for i in points.indices {
        for j in points.indices where j > i {
          let dx = points[j].x - points[i].x, dy = points[j].y - points[i].y
          let overlapX = box.width - abs(dx), overlapY = box.height - abs(dy)
          guard overlapX > 0, overlapY > 0 else { continue }
          if stacks && overlapY < overlapX {
            let push = overlapY / 2 * (dy < 0 ? -1 : 1)
            points[i].y -= push; points[j].y += push
          } else {
            let push = overlapX / 2 * (dx < 0 ? -1 : 1)
            points[i].x -= push; points[j].x += push
          }
        }
      }
      points = points.map { CGPoint(x: min(max($0.x, minX), maxX), y: min(max($0.y, minY), maxY)) }
    }
    return points
  }
}

struct OnboardingSampleMap: View {
  let key: String
  let names: [String]
  let places: [CLLocationCoordinate2D]
  var drop = false
  var height: CGFloat = 240
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.palette) private var palette
  @State private var picture: SampleMapPicture?
  @State private var photos: [UIImage?] = []
  @State private var failed = false
  @State private var shown = 0
  @State private var selected: Int?

  static let top: CGFloat = 10

  var body: some View {
    GeometryReader { geometry in
      ZStack(alignment: .topLeading) {
        if let picture {
          Image(uiImage: picture.image).resizable().transition(.opacity)
          ForEach(picture.points.indices, id: \.self) { index in
            pin(index)
              .scaleEffect(index < shown ? 1 : 0.2).opacity(index < shown ? 1 : 0)
              .position(x: (index < shown ? picture.points[index].x : 0.5) * geometry.size.width,
                y: (index < shown ? picture.points[index].y : 0.5) * geometry.size.height)
              .zIndex(selected == index ? 1 : 0)
          }
        } else if failed {
          Map(initialPosition: .automatic, interactionModes: []) {
            ForEach(places.indices, id: \.self) { index in
              Annotation("", coordinate: places[index]) { pin(index) }
            }
          }
        } else {
          ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
      .task(id: "\(key)-\(Int(geometry.size.width))x\(Int(geometry.size.height))-\(scheme == .dark)") {
        let loaded = await SampleMapPictures.picture(places, key: key, size: geometry.size,
          top: Self.top, dark: scheme == .dark)
        guard !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: 0.25)) { picture = loaded; failed = loaded == nil }
        guard loaded != nil else { shown = places.count; return }
        if drop && !reduced {
          try? await Task.sleep(for: .milliseconds(250))
          for count in 1...places.count {
            guard !Task.isCancelled else { return }
            withAnimation(.spring(response: 0.38, dampingFraction: 0.6)) { shown = max(shown, count) }
            try? await Task.sleep(for: .milliseconds(260))
          }
        } else { shown = places.count }
      }
    }
    .onChange(of: reduced) { _, reduced in
      if reduced, picture != nil { shown = places.count }
    }
    .task(id: key) {
      let loaded = await SampleMapPictures.photos(places)
      guard !Task.isCancelled else { return }
      withAnimation(.easeOut(duration: 0.25)) { photos = loaded }
    }
    .frame(height: height)
    .background(palette.surface)
    .animation(reduced ? .easeOut(duration: 0.2) : .spring(response: 0.4, dampingFraction: 0.8), value: shown == places.count)
    .clipShape(.rect(cornerRadius: 16))
    .sensoryFeedback(.selection, trigger: shown) { old, new in drop && !reduced && new == old + 1 }
    .overlay(alignment: .bottom) {
      if let selected, names.indices.contains(selected) {
        Text(names[selected]).font(.subheadline.bold()).multilineTextAlignment(.center)
          .padding(ShelvrStyle.Space.related).background(.regularMaterial, in: Capsule())
          .padding(ShelvrStyle.Space.related).allowsHitTesting(false)
      }
    }
  }

  private func pin(_ index: Int) -> some View {
    let name = index < names.count ? names[index] : ""
    return Button { selected = selected == index ? nil : index } label: {
      SampleMapPin(name: name, photo: index < photos.count ? photos[index] : nil)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(name)
    .accessibilityAddTraits(selected == index ? .isSelected : [])
  }
}

private struct SampleMapPin: View {
  static let side: CGFloat = 52
  static let width: CGFloat = 96
  let name: String
  let photo: UIImage?
  @Environment(\.palette) private var palette

  var body: some View {
    let tint = Color(uiColor: MapPinPalette.color(for: nil))
    let paper = Color(uiColor: PlaceAnnotationView.paper)
    let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    ZStack {
      tint.opacity(0.25)
      if let photo {
        Image(uiImage: photo).resizable().scaledToFill().transition(.opacity)
      } else {
        HomeMapBadge(palette: palette, side: Self.side)
      }
    }
    .frame(width: Self.side, height: Self.side)
    .background(paper)
    .clipShape(shape)
    .overlay { shape.strokeBorder(paper, lineWidth: 2.5) }
    .shadow(color: Color(uiColor: PlaceAnnotationView.ink).opacity(0.18), radius: 3, y: 2)
    .overlay(alignment: .bottomLeading) {
      Circle().fill(tint).frame(width: 12, height: 12)
        .overlay { Circle().strokeBorder(paper, lineWidth: 1.5) }.offset(x: -3, y: 1)
    }
    .overlay(alignment: .top) {
      Text(name).font(.system(.caption2, design: .rounded, weight: .bold)).dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .foregroundStyle(Color(uiColor: PlaceAnnotationView.ink))
        .multilineTextAlignment(.center).lineLimit(3)
        .shadow(color: paper, radius: 1.5).shadow(color: paper, radius: 1.5)
        .frame(width: Self.width).fixedSize(horizontal: false, vertical: true)
        .offset(y: Self.side + 4)
    }
  }
}

struct OnboardingReelCard: View {
  let poster: String
  let embed: URL
  let creator: String
  let result: String
  let onSignal: (ReelSignal) -> Void
  let onShare: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var playing = false
  @State private var nudge = false

  var body: some View {
    ZStack(alignment: .topLeading) {
      Color.black
      Color.clear.overlay { FirstRunPicture(name: poster, ext: "jpg").scaledToFill() }.clipped()
      ReelPlayer(url: embed, playing: $playing, onSignal: onSignal).opacity(playing ? 1 : 0).allowsHitTesting(false)
      LinearGradient(stops: [.init(color: .black.opacity(0.6), location: 0), .init(color: .black.opacity(0.15), location: 0.45),
        .init(color: .clear, location: 0.6)], startPoint: .top, endPoint: .bottom).allowsHitTesting(false)
      VStack(alignment: .leading, spacing: 8) {
        Text(copy("aha.sampleBadge")).font(.caption.bold()).textCase(.uppercase).tracking(0.8)
          .padding(.horizontal, 8).padding(.vertical, 3).background(.black.opacity(0.45), in: Capsule())
        Text(creator).font(.subheadline.bold())
      }.foregroundStyle(.white).padding(12).accessibilityHidden(true)
      VStack(alignment: .trailing, spacing: 22) {
        Image(systemName: "heart.fill").frame(width: 48).opacity(0.4).accessibilityHidden(true)
        Image(systemName: "bubble.right.fill").frame(width: 48).opacity(0.4).accessibilityHidden(true)
        Button(action: onShare) {
          HStack(spacing: 16) {
            Text(copy("hybrid.arrow")).font(.subheadline.bold()).foregroundStyle(Color.black)
              .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
              .padding(.horizontal, 12).padding(.vertical, 7).background(ShelvrStyle.accent, in: Capsule())
              .offset(x: nudge ? 0 : 6)
            Image(systemName: "paperplane").frame(width: 48, height: 48)
              .background(.black.opacity(0.35), in: Circle())
              .overlay { Circle().strokeBorder(ShelvrStyle.accent, lineWidth: 3) }
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(copy("common.share"))
      }
      .font(.title2).foregroundStyle(.white)
      .frame(maxWidth: .infinity, alignment: .trailing).padding(.trailing, 12).padding(.top, 56)
    }
    .frame(maxWidth: 340)
    .containerRelativeFrame(.vertical) { height, _ in min(max(height - 150, 320), 604) }
    .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.story))
    .overlay(alignment: .bottom) {
      Label { Text(result) } icon: { PlacePinGlyph(width: 12).foregroundStyle(palette.primaryText) }
        .font(.subheadline.bold()).foregroundStyle(palette.foreground).lineLimit(1).minimumScaleFactor(0.75)
        .padding(.horizontal, 14).padding(.vertical, 9)
        .background(palette.surface, in: Capsule())
        .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
        .alignmentGuide(.bottom) { $0[VerticalAlignment.center] }
        .allowsHitTesting(false)
    }
    .padding(.top, 20).padding(.bottom, 22)
    .frame(maxWidth: .infinity)
    .onChange(of: reduced, initial: true) { _, reduced in
      withAnimation(reduced ? .easeOut(duration: 0.2) : .easeInOut(duration: 0.6).repeatForever(autoreverses: true)) { nudge = !reduced }
    }
  }
}

struct ReelPlayer: UIViewRepresentable {
  let url: URL
  @Binding var playing: Bool
  var onSignal: ((ReelSignal) -> Void)?

  func makeCoordinator() -> Coordinator { Coordinator(playing: $playing, onSignal: onSignal) }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true
    config.allowsPictureInPictureMediaPlayback = false
    config.mediaTypesRequiringUserActionForPlayback = []
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(context.coordinator, name: "reel")
    config.userContentController.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    let web = WKWebView(frame: .zero, configuration: config)
    web.isOpaque = false
    web.backgroundColor = .black
    web.scrollView.isScrollEnabled = false
    web.isUserInteractionEnabled = false
    web.navigationDelegate = context.coordinator
    web.load(URLRequest(url: url))
    return web
  }

  func updateUIView(_ view: WKWebView, context: Context) {}

  static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
    view.navigationDelegate = nil
    view.configuration.userContentController.removeScriptMessageHandler(forName: "reel")
  }

  final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let playing: Binding<Bool>
    let onSignal: ((ReelSignal) -> Void)?
    private var signalled = false
    init(playing: Binding<Bool>, onSignal: ((ReelSignal) -> Void)?) {
      self.playing = playing
      self.onSignal = onSignal
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      let body = message.body as? String
      playing.wrappedValue = body == "playing"
      if let signal = ReelSignal(message: body) { report(signal) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
      navigationFailed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
      navigationFailed(error)
    }

    private func navigationFailed(_ error: any Error) {
      guard !signalled, let failure = ReelFailure.navigation(error) else { return }
      report(.failed(failure))
    }

    private func report(_ signal: ReelSignal) {
      signalled = true
      if let failure = signal.failure { Analytics.failure("onboarding_reel_unavailable", reason: failure.rawValue) }
      onSignal?(signal)
    }
  }

  private static let script = #"""
  (function () {
    var post = function (message) { window.webkit.messageHandlers.reel.postMessage(message); };
    var found = /video_url\\*"\s*:\s*\\*"(.*?)\\*"/.exec(document.documentElement.innerHTML);
    if (!found) { post("video_url_missing"); return; }
    var src = found[1].replace(/\\/g, "").replace(/u0026/g, "&");
    var failed = false;
    var video = document.createElement("video");
    var fail = function (reason) {
      if (failed) return;
      failed = true;
      post(reason);
    };
    video.src = src;
    video.muted = true;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.style.cssText = "position:fixed;inset:0;width:100%;height:100%;object-fit:cover;background:#000;z-index:2147483647";
    video.addEventListener("playing", function () { post("playing"); }, { once: true });
    video.addEventListener("error", function () { fail("media_error"); });
    document.body.appendChild(video);
    var playing = video.play();
    if (playing && playing.catch) playing.catch(function (error) {
      var name = error && error.name;
      if (name === "AbortError") return;
      fail(name === "NotAllowedError" ? "autoplay_rejected" : name === "NotSupportedError" ? "media_error" : "unknown");
    });
  })();
  """#
}
