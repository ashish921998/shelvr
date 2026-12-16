import ConvexMobile
import Foundation

public enum SaveFailure: Error, Equatable, Sendable {
  case proRequired, photoLimit, photoTooLarge, photoEmpty, other

  public init(_ error: any Error) {
    if let classified = error as? Self { self = classified; return }
    switch (error as? PhotoUploadFailure)?.rawValue ?? saveErrorCode(error) {
    case "pro_required": self = .proRequired
    case "photo_limit": self = .photoLimit
    case "image_too_large": self = .photoTooLarge
    case "image_empty": self = .photoEmpty
    default: self = .other
    }
  }

  public var stage: String {
    switch self {
    case .proRequired: "pro_required"
    case .photoLimit: "photo_limit"
    case .photoTooLarge: "image_too_large"
    case .photoEmpty: "image_empty"
    case .other: "other"
    }
  }

  public var imageReason: String {
    switch self {
    case .photoLimit: "photo_limit"
    case .photoTooLarge: "too_large"
    default: "other"
    }
  }

  public var photoCopyKey: String {
    switch self {
    case .proRequired: "freePlan.photosNeedPro"
    case .photoLimit: "errors.photoLimit"
    case .photoTooLarge: "errors.photoTooLarge"
    case .photoEmpty: "errors.photoEmpty"
    case .other: "errors.savePhoto"
    }
  }
}

func saveErrorCode(_ error: any Error) -> String? {
  struct Failure: Decodable { let code: String }
  guard case let ClientError.ConvexError(data) = error else { return nil }
  return (try? JSONDecoder().decode(Failure.self, from: Data(data.utf8)))?.code
}

func lostConnection(_ error: any Error) -> Bool {
  guard case let ClientError.ServerError(message) = error else { return false }
  return message.contains("Connection lost while action was in flight")
    || message.contains("Authentication changed before the request completed")
}

func retryingLostConnection<T>(_ call: () async throws -> T) async throws -> T {
  do { return try await call() } catch let error where lostConnection(error) { return try await call() }
}
