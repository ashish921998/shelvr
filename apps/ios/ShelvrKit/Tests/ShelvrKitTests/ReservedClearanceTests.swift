import CoreGraphics
import Testing
@testable import ShelvrKit

private let header = CGRect(x: 0, y: 0, width: 377, height: 44)

@Test func windowControlsInTheTopLeadingCornerPushContentInFromTheLeadingEdge() {
  let clearance = ReservedClearance(occluders: [CGRect(x: 1, y: 11, width: 41, height: 22)], in: header, spacing: 8)
  #expect(clearance == ReservedClearance(leading: 50, trailing: 0))
}

@Test func aStripDownTheTrailingEdgePushesContentInFromTheTrailingEdge() {
  let clearance = ReservedClearance(occluders: [CGRect(x: 350, y: -100, width: 40, height: 900)], in: header, spacing: 8)
  #expect(clearance == ReservedClearance(leading: 0, trailing: 35))
}

@Test func regionsOutsideTheViewLeaveItAlone() {
  let below = CGRect(x: 0, y: 60, width: 41, height: 22)
  let beside = CGRect(x: 400, y: 0, width: 20, height: 44)
  #expect(ReservedClearance(occluders: [below, beside], in: header, spacing: 8) == ReservedClearance())
  #expect(ReservedClearance(occluders: [], in: header, spacing: 8) == ReservedClearance())
}
