#!/usr/bin/env bash
# gstack's destructive guard asks a person, who can be away for minutes. Where a way exists that loses nothing, this
# refuses with that way instead, so the agent carries on. Every other question still reaches the person.
input=$(cat)
command=$(jq -r '.tool_input.command // ""' <<<"$input")
case "$command" in
  # During a merge the undo route below would bring back the wrong side.
  *--theirs* | *--ours*) exit 0 ;;
  *convex*" --prod"*)
    route="Production Convex is for the person to run, and their yes in chat does not lift this. Hand over the exact command with the folder to run it from, after checking its arguments and limits against the function." ;;
  *"worktree remove"* | *checkout* | *switch* | *restore* | *"rm "*)
    guard="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/gstack/hosts/claude/hooks/destructive-guard-hook"
    case $(bash "$guard" <<<"$input" 2>/dev/null | jq -r '.hookSpecificOutput | select(.permissionDecision == "ask").permissionDecisionReason') in
      *"worktree remove --force"*)
        route="Look at \`git -C <path> status --short --ignored\` first and keep what matters, such as a NOTES.md. Then leave out --force: Git refuses when unsaved work is left. Read what it names, and when none of it is worth keeping, \`trash <path> && git worktree prune\` can be undone." ;;
      *"discards uncommitted changes in"*)
        route="If you made these edits yourself in this session, save them and then undo them: \`git diff --binary HEAD -- <files> > <scratch>/undo.patch && git apply -R <scratch>/undo.patch\`. If you did not make them, leave them alone and tell the person." ;;
      *"recursive delete"* | *"deletes files outside"*)
        route="Use \`trash <path>\`, which can be undone."
        [[ $command != *'$'* ]] || route+=" Write the path out in full, because an empty variable would point it somewhere else." ;;
      *) exit 0 ;;
    esac
    [[ $command != *"<<"* ]] || route+=" If those words are only text for a file, write the file with the Write tool." ;;
  *) exit 0 ;;
esac
jq -n --arg why "Nothing in this command ran, because part of it would wait for a person. $route" \
  '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $why}}'
