import ImageIO
import MapKit
import ShelvrKit

final class PlaceAnnotationView: MKAnnotationView {
  static let placeIdentifier = "shelvr-place"
  private static let ink = UIColor(red: 45/255, green: 35/255, blue: 23/255, alpha: 1)
  private static let paper = UIColor(red: 255/255, green: 249/255, blue: 234/255, alpha: 1)
  private static let discoverPaper = UIColor(red: 245/255, green: 248/255, blue: 247/255, alpha: 1)
  private static let discoverRim = UIColor(red: 125/255, green: 147/255, blue: 140/255, alpha: 1)

  private static let photos = NSCache<NSURL, UIImage>()
  private let photo = UIImageView()
  private let categoryDot = UIView()
  private let nameLabel = UILabel()
  private var photoURL: URL?
  private var photoTask: URLSessionDataTask?
  private var lookID: String?
  private var lookTask: Task<Void, Never>?
  var photoSizeChanged: (() -> Void)?

  private let rearDot = UIView()
  private let disc = UIView()
  private let glyph = UILabel()
  private let symbol = UIImageView()
  private let check = UIImageView()
  private var copy: Copy?
  private var compact = false

  override init(annotation: (any MKAnnotation)?, reuseIdentifier: String?) {
    super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
    frame.size = CGSize(width: 34, height: 34)
    collisionMode = .circle
    isAccessibilityElement = true
    accessibilityTraits = .button
    rearDot.isUserInteractionEnabled = false
    rearDot.isHidden = true
    rearDot.layer.borderWidth = 1.5
    rearDot.layer.borderColor = Self.paper.cgColor
    disc.isUserInteractionEnabled = false
    disc.layer.shadowColor = Self.ink.cgColor
    disc.layer.shadowOpacity = 0.18
    disc.layer.shadowRadius = 3
    disc.layer.shadowOffset = CGSize(width: 0, height: 2)
    glyph.textAlignment = .center
    glyph.adjustsFontSizeToFitWidth = true
    glyph.minimumScaleFactor = 0.6
    glyph.textColor = Self.ink
    symbol.contentMode = .center
    check.contentMode = .center
    check.image = UIImage(systemName: "checkmark",
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 7, weight: .heavy))
    check.tintColor = Self.paper
    check.backgroundColor = Self.ink
    check.layer.cornerRadius = 7
    check.layer.borderWidth = 1
    check.layer.borderColor = Self.paper.cgColor
    addSubview(rearDot)
    addSubview(disc)
    disc.addSubview(glyph)
    disc.addSubview(symbol)
    photo.contentMode = .scaleAspectFill
    photo.clipsToBounds = true
    photo.layer.cornerCurve = .continuous
    photo.layer.cornerRadius = 12
    photo.layer.borderWidth = 2.5
    photo.layer.borderColor = Self.paper.cgColor
    photo.isHidden = true
    disc.addSubview(photo)
    categoryDot.layer.cornerRadius = 6
    categoryDot.layer.borderWidth = 1.5
    categoryDot.layer.borderColor = Self.paper.cgColor
    categoryDot.isUserInteractionEnabled = false
    categoryDot.isHidden = true
    addSubview(categoryDot)
    addSubview(check)
    nameLabel.textColor = Self.ink
    nameLabel.textAlignment = .center
    nameLabel.numberOfLines = 2
    nameLabel.lineBreakMode = .byTruncatingTail
    nameLabel.layer.shadowColor = Self.paper.cgColor
    nameLabel.layer.shadowOpacity = 1
    nameLabel.layer.shadowRadius = 1.5
    nameLabel.layer.shadowOffset = .zero
    nameLabel.isHidden = true
    nameLabel.isUserInteractionEnabled = false
    addSubview(nameLabel)

  }

  required init?(coder: NSCoder) { nil }

  func configure(copy: Copy, compact: Bool) {
    self.copy = copy
    self.compact = compact
    updatePresentation()
  }

  override func prepareForDisplay() {
    super.prepareForDisplay()
    updatePresentation()
  }

  override func prepareForReuse() {
    super.prepareForReuse()
    setPhotoURL(nil)
    lookTask?.cancel()
    lookTask = nil
    lookID = nil
    photo.image = nil
    photo.isHidden = true
    photoSizeChanged = nil
  }

  private func setPhotoURL(_ url: URL?) {
    guard photoURL != url else { return }
    photoTask?.cancel()
    photoTask = nil
    photoURL = url
    photo.image = nil
    photo.isHidden = true
    categoryDot.isHidden = true
    nameLabel.isHidden = true
    centerOffset = .zero
    guard let url else { return }
    if let cached = Self.photos.object(forKey: url as NSURL) {
      photo.image = cached
      return
    }
    photoTask = URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
      guard error == nil, let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
        let data, let source = CGImageSourceCreateWithData(data as CFData, nil) else { return }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: 120
      ]
      guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return }
      DispatchQueue.main.async {
        guard let self, self.photoURL == url, self.wantedPhotoURL == url else { return }
        let image = UIImage(cgImage: thumbnail)
        Self.photos.setObject(image, forKey: url as NSURL)
        self.photo.image = image
        self.updatePresentation()
        self.photoSizeChanged?()
      }
    }
    photoTask?.resume()
  }

  private static func stackFront(_ cluster: MKClusterAnnotation) -> MapCanvas.Pin? {
    cluster.memberAnnotations.compactMap { $0 as? MapCanvas.Pin }.filter { $0.photoURL != nil }.min {
      $0.place.isSaved == $1.place.isSaved ? $0.place.id < $1.place.id : $0.place.isSaved
    }
  }

  private var wantedPhotoURL: URL? {
    if compact { return nil }
    if let pin = annotation as? MapCanvas.Pin { return pin.photoURL }
    if let cluster = annotation as? MKClusterAnnotation { return Self.stackFront(cluster)?.photoURL }
    return nil
  }

  private var lookTarget: MapCanvas.Pin? {
    if compact || wantedPhotoURL != nil { return nil }
    if let pin = annotation as? MapCanvas.Pin { return pin }
    guard let cluster = annotation as? MKClusterAnnotation else { return nil }
    return cluster.memberAnnotations.compactMap { $0 as? MapCanvas.Pin }.min {
      $0.place.isSaved == $1.place.isSaved ? $0.place.id < $1.place.id : $0.place.isSaved
    }
  }

  private func syncLookAround() {
    let target = lookTarget
    guard target?.place.id != lookID else { return }
    lookTask?.cancel()
    lookTask = nil
    if lookID != nil, photoURL == nil {
      photo.image = nil
      photo.isHidden = true
    }
    lookID = target?.place.id
    guard let place = target?.place else { return }
    if let image = PlacePhotos.shared.cached(place) {
      photo.image = image
      return
    }
    lookTask = Task { [weak self] in
      let image = await PlacePhotos.shared.photo(for: place)
      guard let self, !Task.isCancelled, let image, self.lookID == place.id else { return }
      self.photo.image = image
      self.updatePresentation()
      self.photoSizeChanged?()
    }
  }

  private func updatePresentation() {
    guard let copy else { return }
    let pin = annotation as? MapCanvas.Pin
    setPhotoURL(wantedPhotoURL)
    syncLookAround()
    if let pin {
      let kind = MapPinPalette.primaryKind(for: pin.place)
      let source = copy(pin.place.isSaved ? "share.savedFragment" : "tripPlanner.badgeSuggested")
      let category = kind.map { copy($0.labelKey) }
      let visit = pin.visited ? copy("passport.wentNoDate") : nil
      let status = [source, category, visit].compactMap { $0 }.joined(separator: ", ")
      showPlace(emoji: pin.place.emoji, saved: pin.place.isSaved, visited: pin.visited,
        title: pin.place.name, status: status, color: color(for: kind, saved: pin.place.isSaved))
    } else if let cluster = annotation as? MKClusterAnnotation {
      let count = cluster.memberAnnotations.count
      let members = cluster.memberAnnotations.compactMap { ($0 as? MapCanvas.Pin)?.place }
      let savedCount = members.count { $0.isSaved }
      let status = savedCount == 0 ? copy("tripPlanner.badgeSuggested") :
        copy("share.savedFragment") + ": " + savedCount.formatted()
      let colors = members.sorted {
        $0.isSaved == $1.isSaved ? $0.id < $1.id : $0.isSaved
      }.prefix(2).map { color(for: MapPinPalette.primaryKind(for: $0), saved: $0.isSaved) }
      let front = colors.first ?? Self.discoverRim
      if photo.image != nil, let top = Self.stackFront(cluster) ?? lookTarget {
        showStack(title: top.place.name, more: copy("cityMap.seeMore", count: count - 1),
          label: copy("passport.placesCount", count: count), status: status, saved: savedCount > 0)
        return
      }
      showCluster(label: copy("passport.placesCount", count: count), status: status, saved: savedCount > 0,
        front: front, rear: colors.last ?? front)
    }
  }

  private func color(for kind: PlaceKind?, saved: Bool) -> UIColor {
    kind == nil && !saved ? Self.discoverRim : MapPinPalette.color(for: kind)
  }

  private func badge(width: CGFloat, height: CGFloat, fill: UIColor, rim: UIColor, border: CGFloat) {
    disc.bounds = CGRect(x: 0, y: 0, width: width, height: height)
    disc.center = CGPoint(x: bounds.midX, y: bounds.midY)
    disc.backgroundColor = fill
    disc.layer.cornerRadius = height / 2
    disc.layer.borderWidth = border
    disc.layer.borderColor = rim.cgColor
    disc.layer.shadowPath = UIBezierPath(roundedRect: disc.bounds, cornerRadius: height / 2).cgPath
    glyph.frame = disc.bounds.insetBy(dx: 3, dy: 2)
    symbol.frame = disc.bounds
    check.frame = CGRect(x: disc.frame.maxX - 10, y: disc.frame.minY - 1, width: 14, height: 14)
  }

  var showsPhoto: Bool { photo.image != nil && !photo.isHidden }

  private func showPlace(emoji: String?, saved: Bool, visited: Bool, title: String, status: String, color: UIColor) {
    rearDot.isHidden = true
    rearDot.transform = .identity
    centerOffset = .zero
    displayPriority = saved ? .defaultHigh : .defaultLow
    clusteringIdentifier = "places"
    collisionMode = .circle
    let accent = saved ? color : color.withAlphaComponent(0.66)
    if compact {
      bounds.size = CGSize(width: 15, height: 15)
      let diameter: CGFloat = saved ? 12 : 9
      badge(width: diameter, height: diameter, fill: accent,
        rim: Self.paper, border: 1.5)
      glyph.isHidden = true
      symbol.isHidden = true
      check.frame = bounds
      check.backgroundColor = .clear
      check.layer.borderWidth = 0
      check.isHidden = !visited
    } else {
      bounds.size = CGSize(width: 34, height: 34)
      let diameter: CGFloat = saved ? 31 : 24
      badge(width: diameter, height: diameter, fill: saved ? Self.paper : Self.discoverPaper,
        rim: accent, border: saved ? 1.5 : 1)
      glyph.font = .systemFont(ofSize: saved ? 17 : 13)
      glyph.textColor = Self.ink
      glyph.text = emoji
      glyph.isHidden = emoji == nil
      symbol.isHidden = emoji != nil
      symbol.tintColor = saved ? Self.ink : Self.discoverRim
      symbol.image = UIImage(systemName: saved ? "bookmark.fill" : "mappin",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold))
      check.backgroundColor = Self.ink
      check.layer.borderWidth = 1
      check.isHidden = !visited
    }
    if photo.image != nil {
      let side: CGFloat = 52
      let width: CGFloat = 84
      nameLabel.numberOfLines = 2
      nameLabel.font = scaledFont("Satoshi-Bold", 11, maximum: 16)
      nameLabel.text = title
      let labelHeight = ceil(nameLabel.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
      bounds.size = CGSize(width: width, height: side + 6 + labelHeight)
      disc.bounds = CGRect(x: 0, y: 0, width: side, height: side)
      disc.center = CGPoint(x: bounds.midX, y: side / 2 + 2)
      disc.backgroundColor = .clear
      disc.layer.borderWidth = 0
      disc.layer.shadowPath = UIBezierPath(roundedRect: disc.bounds, cornerRadius: 14).cgPath
      photo.layer.cornerRadius = 14
      photo.frame = disc.bounds
      photo.isHidden = false
      glyph.isHidden = true
      symbol.isHidden = true
      nameLabel.frame = CGRect(x: 0, y: side + 4, width: width, height: labelHeight)
      nameLabel.isHidden = false
      centerOffset = CGPoint(x: 0, y: bounds.midY - disc.center.y)
      check.frame = CGRect(x: disc.frame.maxX - 10, y: disc.frame.minY - 4, width: 14, height: 14)
      categoryDot.frame = CGRect(x: disc.frame.minX - 3, y: disc.frame.maxY - 11, width: 12, height: 12)
      categoryDot.backgroundColor = color
      categoryDot.isHidden = false
    } else {
      nameLabel.isHidden = true
      categoryDot.isHidden = true
    }
    accessibilityLabel = title
    accessibilityValue = status
  }

  private func showCluster(label: String, status: String, saved: Bool, front: UIColor, rear: UIColor) {
    displayPriority = saved ? .defaultHigh : .defaultLow
    centerOffset = .zero
    nameLabel.isHidden = true
    clusteringIdentifier = nil
    collisionMode = .circle
    let frontSize: CGFloat = compact ? 15 : 20
    let rearSize: CGFloat = compact ? 13 : 17
    let offset: CGFloat = compact ? 4 : 5
    rearDot.transform = .identity
    rearDot.layer.borderWidth = 1.5
    bounds.size = CGSize(width: frontSize + 2 * offset + 2, height: frontSize + 2 * offset + 2)
    badge(width: frontSize, height: frontSize, fill: front, rim: Self.paper, border: 1.5)
    disc.center = CGPoint(x: bounds.midX + offset, y: bounds.midY + offset * 0.75)
    rearDot.bounds = CGRect(x: 0, y: 0, width: rearSize, height: rearSize)
    rearDot.center = CGPoint(x: bounds.midX - offset, y: bounds.midY - offset * 0.75)
    rearDot.backgroundColor = rear
    rearDot.layer.cornerRadius = rearSize / 2
    rearDot.isHidden = false
    glyph.isHidden = true
    symbol.isHidden = true
    check.isHidden = true
    accessibilityLabel = label
    accessibilityValue = status
  }

  private func scaledFont(_ name: String, _ size: CGFloat, maximum: CGFloat) -> UIFont {
    UIFontMetrics(forTextStyle: .caption2).scaledFont(
      for: UIFont(name: name, size: size) ?? .systemFont(ofSize: size, weight: .semibold),
      maximumPointSize: maximum, compatibleWith: traitCollection)
  }

  private func showStack(title: String, more: String, label: String, status: String, saved: Bool) {
    displayPriority = saved ? .defaultHigh : .defaultLow
    clusteringIdentifier = nil
    collisionMode = .circle
    let side: CGFloat = 52
    let width: CGFloat = 92
    nameLabel.font = scaledFont("Satoshi-Bold", 11, maximum: 16)
    let text = NSMutableAttributedString(string: title, attributes: [.font: nameLabel.font as Any, .foregroundColor: Self.ink])
    text.append(NSAttributedString(string: "\n" + more, attributes: [
      .font: scaledFont("Satoshi-Regular", 10, maximum: 15),
      .foregroundColor: Self.ink.withAlphaComponent(0.6)
    ]))
    nameLabel.numberOfLines = 3
    nameLabel.attributedText = text
    let labelHeight = ceil(nameLabel.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    bounds.size = CGSize(width: width, height: side + 10 + labelHeight)
    disc.bounds = CGRect(x: 0, y: 0, width: side, height: side)
    disc.center = CGPoint(x: bounds.midX - 3, y: side / 2 + 6)
    disc.backgroundColor = .clear
    disc.layer.borderWidth = 0
    disc.layer.shadowPath = UIBezierPath(roundedRect: disc.bounds, cornerRadius: 14).cgPath
    photo.layer.cornerRadius = 14
    photo.frame = disc.bounds
    photo.isHidden = false
    rearDot.transform = .identity
    rearDot.bounds = disc.bounds
    rearDot.center = CGPoint(x: disc.center.x + 7, y: disc.center.y - 5)
    rearDot.backgroundColor = Self.paper
    rearDot.layer.cornerRadius = 14
    rearDot.layer.borderWidth = 2.5
    rearDot.transform = CGAffineTransform(rotationAngle: .pi / 30)
    rearDot.isHidden = false
    glyph.isHidden = true
    symbol.isHidden = true
    check.isHidden = true
    categoryDot.isHidden = true
    nameLabel.frame = CGRect(x: 0, y: side + 8, width: width, height: labelHeight)
    nameLabel.isHidden = false
    centerOffset = CGPoint(x: 0, y: bounds.midY - disc.center.y)
    accessibilityLabel = [title, label].joined(separator: ", ")
    accessibilityValue = status
  }

  var pinHitBounds: CGRect {
    let horizontal = max(0, (44 - bounds.width) / 2)
    let vertical = max(0, (44 - bounds.height) / 2)
    return bounds.insetBy(dx: -horizontal, dy: -vertical)
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    pinHitBounds.contains(point)
  }
}
