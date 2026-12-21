import Combine
import ConvexMobile
import Foundation
import Synchronization
import UniFFI

struct NoFirstValue: Error {}

func resubscribing<P: Publisher, S: Scheduler>(
  firstValueWithin wait: S.SchedulerTimeType.Stride, on scheduler: S, _ open: @escaping () -> P
) -> AnyPublisher<P.Output, any Error> {
  Deferred(createPublisher: open)
    .map(Optional.some)
    .mapError { $0 as any Error }
    .merge(
      with: Deferred {
        Future<P.Output?, any Error> { promise in
          scheduler.schedule(after: scheduler.now.advanced(by: wait)) { promise(.success(nil)) }
        }
      })
    .scan((started: false, value: P.Output?.none)) { state, next in (state.started || next != nil, next) }
    .tryCompactMap { state in
      guard state.started else { throw NoFirstValue() }
      return state.value
    }
    .catch { error in
      error is NoFirstValue
        ? resubscribing(firstValueWithin: min(wait * 2, .seconds(60)), on: scheduler, open)
        : Fail(error: error).eraseToAnyPublisher()
    }
    .eraseToAnyPublisher()
}

extension ConvexClient {
  func resubscribing<T: Decodable>(
    to name: String, with args: [String: ConvexEncodable?]? = nil, yielding output: T.Type? = nil
  ) -> AnyPublisher<T, any Error> {
    ShelvrKit.resubscribing(firstValueWithin: .seconds(5), on: DispatchQueue.global()) {
      self.liveQuery(name, with: args, yielding: output)
    }
  }
}

extension ConvexClient {
  var ffi: (any MobileConvexClientProtocol)? {
    var mirror: Mirror? = Mirror(reflecting: self)
    while let current = mirror {
      if let client = current.descendant("ffiClient") as? any MobileConvexClientProtocol { return client }
      mirror = current.superclassMirror
    }
    return nil
  }

  func liveQuery<T: Decodable>(
    _ name: String, with args: [String: ConvexEncodable?]?, yielding output: T.Type?
  ) -> AnyPublisher<T, ClientError> {
    guard let ffi else { return subscribe(to: name, with: args, yielding: output) }
    return Deferred {
      let rows = PassthroughSubject<T, ClientError>()
      let link = QueryLink(rows)
      return rows.handleEvents(
        receiveSubscription: { _ in link.gate.open(ffi, name, args, for: link) },
        receiveCompletion: { _ in link.gate.close() },
        receiveCancel: { link.gate.close() })
    }
    .eraseToAnyPublisher()
  }
}

protocol QueryReader: QuerySubscriber, Sendable {
  func failed(_ message: String)
}

final class QueryGate: Sendable {
  private struct Handle: @unchecked Sendable { let handle: SubscriptionHandle }

  private enum State {
    case opening
    case open(Handle)
    case closed
  }

  private let state = Mutex(State.opening)

  var isOpen: Bool { state.withLock { if case .open = $0 { true } else { false } } }

  func open(
    _ ffi: any MobileConvexClientProtocol, _ name: String, _ args: [String: ConvexEncodable?]?,
    for reader: any QueryReader
  ) {
    nonisolated(unsafe) let ffi = ffi
    nonisolated(unsafe) let args = args
    Task {
      do {
        let encoded = try args?.mapValues { try $0?.convexEncode() ?? "null" } ?? [:]
        let handle = Handle(handle: try await ffi.subscribe(name: name, args: encoded, subscriber: reader))
        let closed = state.withLock { state in
          guard case .opening = state else { return true }
          state = .open(handle)
          return false
        }
        if closed { handle.handle.cancel() }
      } catch {
        reader.failed(error.localizedDescription)
      }
    }
  }

  func close() {
    let handle = state.withLock { state -> Handle? in
      defer { state = .closed }
      guard case .open(let handle) = state else { return nil }
      return handle
    }
    handle?.handle.cancel()
  }
}

final class QueryLink<T: Decodable>: QueryReader {
  let gate = QueryGate()
  nonisolated(unsafe) private let rows: PassthroughSubject<T, ClientError>

  init(_ rows: PassthroughSubject<T, ClientError>) { self.rows = rows }

  func onUpdate(value: String) {
    guard gate.isOpen else { return }
    do {
      rows.send(try JSONDecoder().decode(T.self, from: Data(value.utf8)))
    } catch {
      failed(error.localizedDescription)
    }
  }

  func onError(message: String, value: String?) {
    rows.send(completion: .failure(value.map { .ConvexError(data: $0) } ?? .ServerError(msg: message)))
  }

  func failed(_ message: String) {
    rows.send(completion: .failure(.InternalError(msg: message)))
  }
}
