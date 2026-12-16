import Foundation
import Testing
@testable import ShelvrKit

private func saves(_ rows: String) throws -> [LibrarySave] {
  try JSONDecoder().decode([LibrarySave].self, from: Data("[\(rows)]".utf8))
}

@Test func reviewPromptWaitsForThreeReadySavesThatAreNotFixtures() throws {
  let two = try saves(#"{"_id":"a","_creationTime":1,"status":"ready"},{"_id":"b","_creationTime":2,"status":"ready"}"#)
  #expect(ReviewPrompt.readyCount(two) == nil)
  let fixture = try saves(#"{"_id":"a","_creationTime":1,"status":"ready"},{"_id":"b","_creationTime":2,"status":"ready"},{"_id":"c","_creationTime":3,"status":"ready","fixtureKey":"dev"}"#)
  #expect(ReviewPrompt.readyCount(fixture) == nil)
  let failed = try saves(#"{"_id":"a","_creationTime":1,"status":"ready"},{"_id":"b","_creationTime":2,"status":"ready"},{"_id":"c","_creationTime":3,"status":"failed"}"#)
  #expect(ReviewPrompt.readyCount(failed) == nil)
  let three = try saves(#"{"_id":"a","_creationTime":1,"status":"ready"},{"_id":"b","_creationTime":2,"status":"ready"},{"_id":"c","_creationTime":3,"status":"ready"},{"_id":"d","_creationTime":4,"status":"failed"}"#)
  #expect(ReviewPrompt.readyCount(three) == 3)
}

@Test func reviewPromptWaitsWhileAnySaveIsStillBeingRead() throws {
  let rows = try saves(#"{"_id":"a","_creationTime":1,"status":"ready"},{"_id":"b","_creationTime":2,"status":"ready"},{"_id":"c","_creationTime":3,"status":"ready"},{"_id":"d","_creationTime":4,"status":"processing"}"#)
  #expect(ReviewPrompt.readyCount(rows) == nil)
}

@Test func reviewPromptCountsOnlyAReturnFromAnOpenedSaveToATabRoot() throws {
  let item = AppLink.item("a")
  let city = AppLink.city("Austin")
  #expect(ReviewPrompt.returnedFromSave(from: [item], to: []))
  #expect(ReviewPrompt.returnedFromSave(from: [city, item], to: []))
  #expect(!ReviewPrompt.returnedFromSave(from: [city, item], to: [city]))
  #expect(!ReviewPrompt.returnedFromSave(from: [city], to: []))
  #expect(!ReviewPrompt.returnedFromSave(from: [], to: [item]))
  #expect(!ReviewPrompt.returnedFromSave(from: [], to: []))
  let spots = AppLink("/spots/abc")!
  #expect(ReviewPrompt.returnedFromSave(from: [spots], to: []))
  #expect(!ReviewPrompt.returnedFromSave(from: [spots], to: [city]))
}
