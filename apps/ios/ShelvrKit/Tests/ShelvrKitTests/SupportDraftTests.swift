import ShelvrKit
import Testing

@Test func supportAcknowledgementKeepsEditsMadeInFlight() {
  var draft = SupportDraft()
  draft.text = "First question"
  let sent = draft.revision
  draft.text = "Follow-up"
  draft.acknowledge(sent)
  #expect(draft.text == "Follow-up")
  draft.text = "First question"
  draft.acknowledge(sent)
  #expect(draft.text == "First question")
  draft.acknowledge(draft.revision)
  #expect(draft.text.isEmpty)
}
