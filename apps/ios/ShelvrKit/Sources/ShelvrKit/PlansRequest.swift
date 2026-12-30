public enum PlansRequest: Equatable, Sendable {
  case showPlans, retryFirst, showFailure

  public init(requested: String?, atStart: String?, refused: Set<String>) {
    if let requested, refused.contains(requested) { self = .showPlans }
    else if requested != nil, requested != atStart { self = .retryFirst }
    else { self = .showFailure }
  }
}
