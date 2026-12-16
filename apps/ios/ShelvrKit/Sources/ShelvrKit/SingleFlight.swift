@MainActor public final class SingleFlight<Key: Equatable, Value: Sendable> {
  private var current: (key: Key, task: Task<Value, Error>)?

  public init() {}

  public func run(_ key: Key, _ work: @escaping @MainActor () async throws -> Value) async -> Result<Value, Error> {
    let task = current.flatMap { $0.key == key ? $0.task : nil } ?? Task { try await work() }
    current = (key, task)
    let result = await task.result
    if current?.task == task { current = nil }
    return result
  }
}
