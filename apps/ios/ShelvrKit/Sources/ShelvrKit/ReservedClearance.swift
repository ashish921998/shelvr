import CoreGraphics

public struct ReservedClearance: Equatable, Sendable {
  public var leading: CGFloat = 0
  public var trailing: CGFloat = 0

  public init(leading: CGFloat = 0, trailing: CGFloat = 0) {
    self.leading = leading
    self.trailing = trailing
  }

  public init(occluders: [CGRect], in bounds: CGRect, spacing: CGFloat) {
    for occluder in occluders {
      let covered = occluder.intersection(bounds)
      guard !covered.isNull, !covered.isEmpty else { continue }
      if covered.midX < bounds.midX {
        leading = max(leading, covered.maxX - bounds.minX + spacing)
      } else {
        trailing = max(trailing, bounds.maxX - covered.minX + spacing)
      }
    }
  }
}
