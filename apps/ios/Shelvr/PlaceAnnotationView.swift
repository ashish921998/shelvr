import MapKit
import ShelvrKit

final class PlaceAnnotationView: MKAnnotationView {
  static let placeIdentifier = "shelvr-place"
  static let ink = UIColor(red: 45/255, green: 35/255, blue: 23/255, alpha: 1)
  static let paper = UIColor(red: 255/255, green: 249/255, blue: 234/255, alpha: 1)
  private static let discoverPaper = UIColor(red: 245/255, green: 248/255, blue: 247/255, alpha: 1)
  private static let discoverRim = UIColor(red: 125/255, green: 147/255, blue: 140/255, alpha: 1)

  private let photo = UIImageView()
  private let categoryDot = UIView()
  private let nameLabel = UILabel()
  private var photoID: String?
  private var photoTask: Task<Void, Never>?
  var photoSizeChanged: (() -> Void)?

  private let rearDot = UIView()
  private let disc = UIView()
  private let glyph = UILabel()
  private let symbol = UIImageView()
  private let check = UIImageView()
  private var copy: Copy?
  private var compact = false
  private var picked = false
  private var pickAnimator: UIViewPropertyAnimator?
  private var joinsClusters = false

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
    syncPhoto(nil)
    photo.isHidden = true
    photoSizeChanged = nil
    setPicked(false, animated: false)
  }

  func setPicked(_ value: Bool, animated: Bool) {
    guard value != picked || (!animated && pickAnimator?.state == .active) else { return }
    picked = value
    if pickAnimator?.state == .active { pickAnimator?.stopAnimation(true) }
    pickAnimator = nil
    let scale = value ? CGAffineTransform(scaleX: 1.35, y: 1.35) : .identity
    if animated && !UIAccessibility.isReduceMotionEnabled {
      let animator = UIViewPropertyAnimator(duration: 0.35, dampingRatio: 0.85) { [weak self] in self?.transform = scale }
      pickAnimator = animator
      animator.startAnimation()
    } else {
      transform = scale
    }
    zPriority = picked ? .max : .defaultUnselected
    accessibilityTraits = picked ? [.button, .selected] : .button
    syncClustering()
  }

  private func syncClustering() {
    clusteringIdentifier = joinsClusters && !picked ? "places" : nil
  }

  private enum Face {
    case place(MapCanvas.Pin)
    case cluster(MKClusterAnnotation)
    case stack(MKClusterAnnotation, front: MapCanvas.Pin)
  }

  private static func placeOrder(_ first: MapPlace, _ second: MapPlace) -> Bool {
    first.isSaved == second.isSaved ? first.id < second.id : first.isSaved
  }

  private var photoPin: MapCanvas.Pin? {
    if compact { return nil }
    if let pin = annotation as? MapCanvas.Pin { return pin }
    guard let cluster = annotation as? MKClusterAnnotation else { return nil }
    let members = cluster.memberAnnotations.compactMap { $0 as? MapCanvas.Pin }
    return members.filter { $0.place.photo != nil }.min { Self.placeOrder($0.place, $1.place) }
      ?? members.min { Self.placeOrder($0.place, $1.place) }
  }

  private var face: Face? {
    if let pin = annotation as? MapCanvas.Pin { return .place(pin) }
    guard let cluster = annotation as? MKClusterAnnotation else { return nil }
    if photo.image != nil, let front = photoPin { return .stack(cluster, front: front) }
    return .cluster(cluster)
  }

  private func syncPhoto(_ pin: MapCanvas.Pin?) {
    let source = pin.map { PlacePhotos.Source.thumbnail(for: $0.place) }
    guard source?.id != photoID else { return }
    photoTask?.cancel()
    photoTask = nil
    photoID = source?.id
    photo.image = source.flatMap(PlacePhotos.shared.cached)
    guard let source, photo.image == nil else { return }
    photoTask = Task { [weak self] in
      let image = await PlacePhotos.shared.photo(for: source)
      guard let self, !Task.isCancelled, self.photoID == source.id else { return }
      self.photoTask = nil
      self.photo.image = image
      self.updatePresentation()
      self.photoSizeChanged?()
    }
  }

  private func resetFace() {
    centerOffset = .zero
    rearDot.isHidden = true
    rearDot.transform = .identity
    photo.isHidden = true
    nameLabel.isHidden = true
    categoryDot.isHidden = true
    glyph.isHidden = true
    symbol.isHidden = true
    check.isHidden = true
  }

  private func updatePresentation() {
    guard let copy else { return }
    syncPhoto(photoPin)
    guard let face else { return }
    resetFace()
    switch face {
    case .place(let pin):
      let kind = MapPinPalette.primaryKind(for: pin.place)
      let source = copy(pin.place.isSaved ? "share.savedFragment" : "tripPlanner.badgeSuggested")
      let category = kind.map { copy($0.labelKey) }
      let visit = pin.visited ? copy("passport.wentNoDate") : nil
      let status = [source, category, visit].compactMap { $0 }.joined(separator: ", ")
      showPlace(emoji: pin.place.emoji, saved: pin.place.isSaved, visited: pin.visited,
        photoFace: !compact && (photo.image != nil || (pin.place.photo != nil && photoTask != nil)),
        title: pin.place.name, status: status, color: color(for: kind, saved: pin.place.isSaved))
    case .cluster(let cluster), .stack(let cluster, _):
      let count = cluster.memberAnnotations.count
      let pins = cluster.memberAnnotations.compactMap { $0 as? MapCanvas.Pin }
      let members = pins.map(\.place)
      let savedCount = members.count { $0.isSaved }
      let visited = !pins.isEmpty && pins.allSatisfy(\.visited)
      let saves = savedCount == 0 ? copy("tripPlanner.badgeSuggested") :
        copy("share.savedFragment") + ": " + savedCount.formatted()
      let status = [saves, visited ? copy("passport.wentNoDate") : nil].compactMap { $0 }.joined(separator: ", ")
      if case .stack(_, let front) = face {
        showStack(title: front.place.name, more: copy("cityMap.seeMore", count: count - 1),
          label: copy("passport.placesCount", count: count), status: status, saved: savedCount > 0, visited: visited)
        return
      }
      let colors = members.sorted(by: Self.placeOrder)
        .prefix(2).map { color(for: MapPinPalette.primaryKind(for: $0), saved: $0.isSaved) }
      let front = colors.first ?? Self.discoverRim
      showCluster(label: copy("passport.placesCount", count: count), status: status, saved: savedCount > 0,
        visited: visited, front: front, rear: colors.last ?? front)
    }
  }

  private func color(for kind: PlaceKind?, saved: Bool) -> UIColor {
    kind == nil && !saved ? Self.discoverRim : MapPinPalette.color(for: kind)
  }

  private func badge(diameter: CGFloat, fill: UIColor, rim: UIColor, border: CGFloat) {
    disc.bounds = CGRect(x: 0, y: 0, width: diameter, height: diameter)
    disc.center = CGPoint(x: bounds.midX, y: bounds.midY)
    disc.backgroundColor = fill
    disc.layer.cornerRadius = diameter / 2
    disc.layer.borderWidth = border
    disc.layer.borderColor = rim.cgColor
    disc.layer.shadowPath = UIBezierPath(roundedRect: disc.bounds, cornerRadius: diameter / 2).cgPath
    glyph.frame = disc.bounds.insetBy(dx: 3, dy: 2)
    symbol.frame = disc.bounds
    check.frame = CGRect(x: disc.frame.maxX - 10, y: disc.frame.minY - 1, width: 14, height: 14)
  }

  var showsPhoto: Bool { !photo.isHidden }

  private func showPlace(emoji: String?, saved: Bool, visited: Bool, photoFace: Bool, title: String, status: String, color: UIColor) {
    displayPriority = saved ? .defaultHigh : .defaultLow
    joinsClusters = true
    syncClustering()
    collisionMode = .circle
    let accent = saved ? color : color.withAlphaComponent(0.66)
    if compact {
      bounds.size = saved ? CGSize(width: 21, height: 21) : CGSize(width: 15, height: 15)
      let diameter: CGFloat = saved ? 18 : 9
      badge(diameter: diameter, fill: accent,
        rim: Self.paper, border: 1.5)
      check.frame = bounds
      check.backgroundColor = .clear
      check.layer.borderWidth = 0
      check.isHidden = !visited
    } else {
      bounds.size = CGSize(width: 34, height: 34)
      let diameter: CGFloat = saved ? 31 : 24
      badge(diameter: diameter, fill: saved ? Self.paper : Self.discoverPaper,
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
    if photoFace {
      photo.backgroundColor = color.withAlphaComponent(0.25)
      let side: CGFloat = 52
      let width: CGFloat = 84
      nameLabel.numberOfLines = 2
      nameLabel.font = scaledFont(.bold, 11, maximum: 16)
      nameLabel.text = title
      let labelHeight = ceil(nameLabel.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
      bounds.size = CGSize(width: width, height: side + 6 + labelHeight)
      showPhoto(side: side, center: CGPoint(x: bounds.midX, y: side / 2 + 2))
      nameLabel.frame = CGRect(x: 0, y: side + 4, width: width, height: labelHeight)
      nameLabel.isHidden = false
      centerOffset = CGPoint(x: 0, y: bounds.midY - disc.center.y)
      check.frame = CGRect(x: disc.frame.maxX - 10, y: disc.frame.minY - 4, width: 14, height: 14)
      categoryDot.frame = CGRect(x: disc.frame.minX - 3, y: disc.frame.maxY - 11, width: 12, height: 12)
      categoryDot.backgroundColor = color
      categoryDot.isHidden = false
    }
    accessibilityLabel = title
    accessibilityValue = status
  }

  private func showPhoto(side: CGFloat, center: CGPoint) {
    disc.bounds = CGRect(x: 0, y: 0, width: side, height: side)
    disc.center = center
    disc.backgroundColor = .clear
    disc.layer.borderWidth = 0
    disc.layer.shadowPath = UIBezierPath(roundedRect: disc.bounds, cornerRadius: 14).cgPath
    photo.layer.cornerRadius = 14
    photo.frame = disc.bounds
    photo.isHidden = false
  }

  private func showCluster(label: String, status: String, saved: Bool, visited: Bool, front: UIColor, rear: UIColor) {
    displayPriority = saved ? .defaultHigh : .defaultLow
    joinsClusters = false
    clusteringIdentifier = nil
    collisionMode = .circle
    let frontSize: CGFloat = compact ? (saved ? 18 : 15) : 20
    let rearSize: CGFloat = compact ? (saved ? 15 : 13) : 17
    let offset: CGFloat = compact ? 4 : 5
    rearDot.layer.borderWidth = 1.5
    bounds.size = CGSize(width: frontSize + 2 * offset + 2, height: frontSize + 2 * offset + 2)
    badge(diameter: frontSize, fill: front, rim: Self.paper, border: 1.5)
    disc.center = CGPoint(x: bounds.midX + offset, y: bounds.midY + offset * 0.75)
    rearDot.bounds = CGRect(x: 0, y: 0, width: rearSize, height: rearSize)
    rearDot.center = CGPoint(x: bounds.midX - offset, y: bounds.midY - offset * 0.75)
    rearDot.backgroundColor = rear
    rearDot.layer.cornerRadius = rearSize / 2
    rearDot.isHidden = false
    showGroupCheck(visited, top: disc.frame.minY - 1)
    accessibilityLabel = label
    accessibilityValue = status
  }

  private func showGroupCheck(_ visited: Bool, top: CGFloat) {
    check.frame = compact ? disc.frame : CGRect(x: disc.frame.maxX - 10, y: top, width: 14, height: 14)
    check.backgroundColor = compact ? .clear : Self.ink
    check.layer.borderWidth = compact ? 0 : 1
    check.isHidden = !visited
  }

  private func scaledFont(_ weight: UIFont.Weight, _ size: CGFloat, maximum: CGFloat) -> UIFont {
    UIFontMetrics(forTextStyle: .caption2).scaledFont(
      for: .rounded(size: size, weight: weight),
      maximumPointSize: maximum, compatibleWith: traitCollection)
  }

  private func showStack(title: String, more: String, label: String, status: String, saved: Bool, visited: Bool) {
    displayPriority = saved ? .defaultHigh : .defaultLow
    joinsClusters = false
    clusteringIdentifier = nil
    collisionMode = .circle
    let side: CGFloat = 52
    let width: CGFloat = 92
    nameLabel.font = scaledFont(.bold, 11, maximum: 16)
    let text = NSMutableAttributedString(string: title, attributes: [.font: nameLabel.font as Any, .foregroundColor: Self.ink])
    text.append(NSAttributedString(string: "\n" + more, attributes: [
      .font: scaledFont(.regular, 10, maximum: 15),
      .foregroundColor: Self.ink.withAlphaComponent(0.6)
    ]))
    nameLabel.numberOfLines = 3
    nameLabel.attributedText = text
    let labelHeight = ceil(nameLabel.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    bounds.size = CGSize(width: width, height: side + 10 + labelHeight)
    showPhoto(side: side, center: CGPoint(x: bounds.midX - 3, y: side / 2 + 6))
    rearDot.bounds = disc.bounds
    rearDot.center = CGPoint(x: disc.center.x + 7, y: disc.center.y - 5)
    rearDot.backgroundColor = Self.paper
    rearDot.layer.cornerRadius = 14
    rearDot.layer.borderWidth = 2.5
    rearDot.transform = CGAffineTransform(rotationAngle: .pi / 30)
    rearDot.isHidden = false
    nameLabel.frame = CGRect(x: 0, y: side + 8, width: width, height: labelHeight)
    nameLabel.isHidden = false
    centerOffset = CGPoint(x: 0, y: bounds.midY - disc.center.y)
    showGroupCheck(visited, top: disc.frame.minY - 4)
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
