import MapKit
import SwiftUI
import WebKit

struct SampleMapPicture {
  let image: UIImage
  let points: [CGPoint]
}

@MainActor enum SampleMapPictures {
  private static var done: [String: SampleMapPicture] = [:]
  private static var running: [String: Task<SampleMapPicture?, Never>] = [:]

  static func picture(_ places: [CLLocationCoordinate2D], key: String, size: CGSize, dark: Bool) async -> SampleMapPicture? {
    guard !places.isEmpty, size.width > 1, size.height > 1 else { return nil }
    let id = "\(key)-\(Int(size.width))x\(Int(size.height))-\(dark)"
    if let picture = done[id] { return picture }
    let task = running[id] ?? Task { await render(places, size: size, dark: dark) }
    running[id] = task
    let picture = await task.value
    running[id] = nil
    if let picture { done[id] = picture }
    return picture
  }

  private static func render(_ places: [CLLocationCoordinate2D], size: CGSize, dark: Bool) async -> SampleMapPicture? {
    let lats = places.map(\.latitude), lngs = places.map(\.longitude)
    let center = CLLocationCoordinate2D(latitude: (lats.min()! + lats.max()!) / 2, longitude: (lngs.min()! + lngs.max()!) / 2)
    let options = MKMapSnapshotter.Options()
    options.region = MKCoordinateRegion(center: center, span: MKCoordinateSpan(
      latitudeDelta: max((lats.max()! - lats.min()!) * 1.8, 0.02), longitudeDelta: max((lngs.max()! - lngs.min()!) * 1.8, 0.02)))
    options.size = size
    options.traitCollection = UITraitCollection(userInterfaceStyle: dark ? .dark : .light)
    let configuration = MKStandardMapConfiguration(emphasisStyle: .muted)
    configuration.pointOfInterestFilter = .excludingAll
    options.preferredConfiguration = configuration
    guard let snapshot = try? await MKMapSnapshotter(options: options).start() else { return nil }
    let points = places.map { snapshot.point(for: $0) }.map { CGPoint(x: $0.x / size.width, y: $0.y / size.height) }
    return SampleMapPicture(image: snapshot.image, points: points)
  }
}

struct OnboardingSampleMap: View {
  let key: String
  let places: [CLLocationCoordinate2D]
  var badge: String?
  var drop = false
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.palette) private var palette
  @State private var picture: SampleMapPicture?
  @State private var failed = false
  @State private var shown = 0

  var body: some View {
    GeometryReader { geometry in
      ZStack(alignment: .topLeading) {
        if let picture {
          Image(uiImage: picture.image).resizable().transition(.opacity)
          ForEach(picture.points.indices, id: \.self) { index in
            SampleMapPin(number: index + 1)
              .scaleEffect(index < shown ? 1 : 0.2, anchor: .bottom).opacity(index < shown ? 1 : 0)
              .position(x: picture.points[index].x * geometry.size.width, y: picture.points[index].y * geometry.size.height)
          }
        } else if failed {
          Map(initialPosition: .automatic, interactionModes: []) {
            ForEach(places.indices, id: \.self) { index in
              Annotation("", coordinate: places[index]) { SampleMapPin(number: index + 1) }
            }
          }
        } else {
          ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
      .task(id: "\(key)-\(Int(geometry.size.width))-\(scheme == .dark)") {
        let loaded = await SampleMapPictures.picture(places, key: key, size: geometry.size, dark: scheme == .dark)
        guard !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: 0.25)) { picture = loaded; failed = loaded == nil }
        guard loaded != nil else { shown = places.count; return }
        if drop && !reduced {
          try? await Task.sleep(for: .milliseconds(250))
          for count in 1...places.count {
            guard !Task.isCancelled else { return }
            withAnimation(.spring(response: 0.38, dampingFraction: 0.55)) { shown = count }
            try? await Task.sleep(for: .milliseconds(260))
          }
        } else { shown = places.count }
      }
    }
    .frame(height: 240)
    .background(palette.surface)
    .overlay(alignment: .top) {
      if let badge, shown == places.count {
        Label(badge, systemImage: "checkmark.circle.fill").font(.subheadline.bold())
          .padding(.horizontal, 12).padding(.vertical, 7)
          .background(.regularMaterial, in: Capsule()).padding(.top, 12)
          .transition(.move(edge: .top).combined(with: .opacity))
      }
    }
    .animation(.spring(response: 0.4, dampingFraction: 0.8), value: shown == places.count)
    .clipShape(.rect(cornerRadius: 16))
    .accessibilityHidden(true)
  }
}

private struct SampleMapPin: View {
  let number: Int

  var body: some View {
    Text(String(number)).font(.subheadline.bold()).foregroundStyle(Color.black)
      .frame(width: 30, height: 30)
      .background(Color("AccentColor"), in: Circle())
      .overlay { Circle().strokeBorder(.white, lineWidth: 2.5) }
      .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
  }
}

struct OnboardingReelCard: View {
  let poster: String
  let embed: URL
  let creator: String
  let onShare: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var playing = false
  @State private var nudge = false

  var body: some View {
    ZStack(alignment: .topLeading) {
      Color.black
      Color.clear.overlay { FirstRunPicture(name: poster, ext: "jpg").scaledToFill() }.clipped()
      ReelPlayer(url: embed, playing: $playing).opacity(playing ? 1 : 0).allowsHitTesting(false)
      LinearGradient(stops: [.init(color: .black.opacity(0.6), location: 0), .init(color: .black.opacity(0.15), location: 0.45),
        .init(color: .clear, location: 0.6)], startPoint: .top, endPoint: .bottom).allowsHitTesting(false)
      VStack(alignment: .leading, spacing: 8) {
        Text(copy("aha.sampleBadge")).font(.caption.bold()).textCase(.uppercase).tracking(0.8)
          .padding(.horizontal, 8).padding(.vertical, 3).background(.black.opacity(0.45), in: Capsule())
        if playing { Text(creator).font(.subheadline.bold()) }
      }.foregroundStyle(.white).padding(12).accessibilityHidden(true)
      VStack(spacing: 22) {
        Image(systemName: "heart.fill").opacity(0.4).accessibilityHidden(true)
        Image(systemName: "bubble.right.fill").opacity(0.4).accessibilityHidden(true)
        Button(action: onShare) {
          Image(systemName: "square.and.arrow.up.fill").frame(width: 48, height: 48)
            .background(.black.opacity(0.35), in: Circle())
            .overlay { Circle().strokeBorder(Color("AccentColor"), lineWidth: 3) }
        }
        .buttonStyle(.plain).accessibilityLabel(copy("common.share"))
        .overlay(alignment: .leading) {
          Text(copy("aha.coachTapThis")).font(.subheadline.bold()).foregroundStyle(Color.black).fixedSize()
            .padding(.horizontal, 12).padding(.vertical, 7).background(Color("AccentColor"), in: Capsule())
            .alignmentGuide(.leading) { $0[.trailing] + 10 }
            .offset(x: nudge ? -6 : 0).accessibilityHidden(true)
        }
      }
      .font(.title2).foregroundStyle(.white)
      .frame(maxWidth: .infinity, alignment: .trailing).padding(.trailing, 12).padding(.top, 56)
    }
    .frame(maxWidth: 340)
    .containerRelativeFrame(.vertical) { height, _ in min(max(height - 140, 320), 604) }
    .clipShape(.rect(cornerRadius: 24))
    .frame(maxWidth: .infinity)
    .onAppear {
      guard !reduced else { return }
      withAnimation(.easeInOut(duration: 0.6).repeatForever(autoreverses: true)) { nudge = true }
    }
  }
}

private struct ReelPlayer: UIViewRepresentable {
  let url: URL
  @Binding var playing: Bool

  func makeCoordinator() -> Coordinator { Coordinator(playing: $playing) }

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
    web.load(URLRequest(url: url))
    return web
  }

  func updateUIView(_ view: WKWebView, context: Context) {}

  static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
    view.configuration.userContentController.removeScriptMessageHandler(forName: "reel")
  }

  final class Coordinator: NSObject, WKScriptMessageHandler {
    let playing: Binding<Bool>
    init(playing: Binding<Bool>) { self.playing = playing }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      let body = message.body as? String
      playing.wrappedValue = body == "playing"
      if body == "missing" || body == "failed" { Analytics.failure("onboarding_reel_unavailable") }
    }
  }

  private static let script = #"""
  (function () {
    var post = function (message) { window.webkit.messageHandlers.reel.postMessage(message); };
    var found = /video_url\\*"\s*:\s*\\*"(.*?)\\*"/.exec(document.documentElement.innerHTML);
    if (!found) { post("missing"); return; }
    var src = found[1].replace(/\\/g, "").replace(/u0026/g, "&");
    var started = false;
    var failed = false;
    var video = document.createElement("video");
    var fail = function (error) {
      if (started || failed) return;
      failed = true;
      post("failed");
    };
    video.src = src;
    video.muted = true;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.style.cssText = "position:fixed;inset:0;width:100%;height:100%;object-fit:cover;background:#000;z-index:2147483647";
    video.addEventListener("playing", function () { started = true; post("playing"); }, { once: true });
    video.addEventListener("error", fail);
    document.body.appendChild(video);
    var playing = video.play();
    if (playing && playing.catch) playing.catch(fail);
  })();
  """#
}
