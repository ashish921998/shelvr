import Foundation
import Testing
@testable import ShelvrInbox
@testable import ShelvrKit

private func members(_ rows: [(name: String?, you: Bool)]) throws -> [SharedListDetail.Member] {
  let json = rows.enumerated().map { index, row in
    let name = row.name.map { "\"\($0)\"" } ?? "null"
    return "{\"userId\":\"u\(index)\",\"firstName\":\(name),\"isYou\":\(row.you),\"isOwner\":false}"
  }.joined(separator: ",")
  return try JSONDecoder().decode([SharedListDetail.Member].self, from: Data("[\(json)]".utf8))
}

@Test func tripPeopleIsNilWhenOnlyYouAreOnTheList() throws {
  #expect(TripPeople(members: try members([(nil, true)])) == nil)
  #expect(TripPeople(members: []) == nil)
}

@Test func tripPeopleShowsYouThenTheNamedMember() throws {
  let people = TripPeople(members: try members([("Ana", false), ("Ash", true)]))
  #expect(people?.faces == [.you, .initial("A")])
}

@Test func tripPeopleKeepsTwoFaces() throws {
  let people = TripPeople(members: try members([("bo", false), ("Cy", false), ("Di", false), (nil, true), ("Ed", false)]))
  #expect(people?.faces == [.you, .initial("B")])
}

@Test func tripPeopleSortsUnnamedAfterNamed() throws {
  let people = TripPeople(members: try members([(nil, false), (nil, true), ("Zed", false)]))
  #expect(people?.faces == [.you, .initial("Z")])
}

@Test func tripPeopleWithOnlyUnnamedOthersShowsSomeone() throws {
  let people = TripPeople(members: try members([(nil, true), (nil, false), (" ", false)]))
  #expect(people?.faces == [.you, .someone])
}

@Test func tripPeopleKeepsOneLetterWhenUppercasingExpands() throws {
  #expect(TripPeople(members: try members([(nil, true), ("ßen", false)]))?.faces == [.you, .initial("S")])
  #expect(TripPeople(members: try members([(nil, true), ("ŉora", false)]))?.faces == [.you, .initial("N")])
  #expect(TripPeople(members: try members([(nil, true), ("李雷", false)]))?.faces == [.you, .initial("李")])
  #expect(TripPeople(members: try members([(nil, true), ("(sam", false)]))?.faces == [.you, .initial("S")])
  #expect(TripPeople(members: try members([(nil, true), ("42", false)]))?.faces == [.you, .someone])
}

@Test func memberNameIsYouTheFirstNameOrSomeone() throws {
  let copy = Copy(locale: "en", messages: ["sharedLists.you": "You", "sharedLists.someone": "Someone"])
  let names = try members([(nil, true), ("Ana", false), (nil, false)]).map { $0.name(copy: copy) }
  #expect(names == ["You", "Ana", "Someone"])
}
