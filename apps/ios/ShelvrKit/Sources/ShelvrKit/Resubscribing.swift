import Combine
import ConvexMobile
import Foundation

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
      self.subscribe(to: name, with: args, yielding: output)
    }
  }
}
