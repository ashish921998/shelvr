import ShelvrKit
import Testing

@MainActor @Test func supportPreservesTypingAndDoesNotSendTwice() throws {
  let chat = SupportConversation()
  chat.draft = "  Where is Search?  "
  let first = try #require(chat.begin())
  #expect(first.question == "Where is Search?")
  #expect(chat.draft.isEmpty)
  chat.draft = "Another question"
  #expect(chat.begin() == nil)
  chat.finish(first.id, with: .answer("Open Explore."))
  #expect(chat.draft == "Another question")
  let second = try #require(chat.begin())
  chat.finish(first.id, with: .failed)
  #expect(chat.waiting)
  chat.draft = "New draft"
  chat.finish(second.id, with: .failed)
  #expect(chat.draft == "New draft")
  let third = try #require(chat.begin())
  chat.finish(third.id, with: .failed)
  #expect(chat.draft == "New draft")
}

@MainActor @Test func supportOnlyUsesRecentSuccessfulExchangesInThisSession() throws {
  let chat = SupportConversation()
  for index in 1...4 {
    chat.draft = "Question \(index)"
    let turn = try #require(chat.begin())
    chat.finish(turn.id, with: .answer("Answer \(index)"))
  }
  #expect(chat.history == ["Question 2", "Answer 2", "Question 3", "Answer 3", "Question 4", "Answer 4"])
  chat.draft = "Help with my account"
  let turn = try #require(chat.begin())
  chat.finish(turn.id, with: .contact)
  #expect(chat.history.isEmpty)
  #expect(SupportConversation().turns.isEmpty)
  #expect(SupportConversation.contactURL.scheme == "mailto")
  #expect(SupportConversation.contactURL.query == "subject=Shelvr%20Support")
}

@MainActor @Test func supportChecksLengthInUTF16() {
  let chat = SupportConversation()
  chat.draft = "  "
  #expect(chat.begin() == nil)
  chat.draft = String(repeating: "🌊", count: 1001)
  #expect(chat.begin() == nil)
  chat.draft = String(repeating: "🌊", count: 1000)
  #expect(chat.canSend)
}
