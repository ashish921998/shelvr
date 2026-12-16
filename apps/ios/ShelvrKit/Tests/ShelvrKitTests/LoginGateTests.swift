import Combine
import Testing

@testable import ShelvrKit

@Test func aWaitFinishesOnlyOnceEveryHoldIsReleased() async throws {
  let gate = LoginGate()
  gate.hold()
  gate.hold()
  let waiter = Task {
    await gate.wait()
    return gate.isHolding
  }
  try await Task.sleep(for: .milliseconds(20))
  gate.release()
  try await Task.sleep(for: .milliseconds(20))
  #expect(gate.isHolding)
  gate.release()
  #expect(await waiter.value == false)
}

@Test func aWaitWithNothingHeldReturnsAtOnce() async {
  let gate = LoginGate()
  await gate.wait()
  gate.hold()
  gate.release()
  await gate.wait()
  #expect(!gate.isHolding)
}

@Test func anOpenGateSubscribesStraightThrough() {
  var received: Int?
  let subscription = LoginGate().after(Just(7)).sink { received = $0 }
  #expect(received == 7)
  subscription.cancel()
}

@Test func aHeldGateSubscribesOnlyOnceReleased() async {
  let gate = LoginGate()
  gate.hold()
  let delivered = Gate()
  var received: Int?
  let subscription = gate.after(Just(7)).sink {
    received = $0
    delivered.open()
  }
  #expect(received == nil)
  gate.release()
  await delivered.wait()
  #expect(received == 7)
  subscription.cancel()
}
