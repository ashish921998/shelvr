--------------------------- MODULE SaveProcessing ---------------------------
(***************************************************************************)
(* One save's processing in apps/backend/convex/items.ts. Every action is  *)
(* one Convex mutation (one serializable transaction): beginProcessingRun  *)
(* through retrySave and the note editor, finalizeItem, failItem,          *)
(* failStaleProcessingItems. A run is the processItem action; it ends by   *)
(* calling finalizeItem or failItem with its run id, or dies without a     *)
(* word. Time is one flag: stale means processingStartedAt is older than   *)
(* PROCESSING_STALE_MS.                                                    *)
(*                                                                         *)
(* Questions it answers: can one run send two item_processed events, can   *)
(* a superseded run write, can a ready save become failed, and does every  *)
(* processing save stop processing.                                        *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxRuns,  \* bound on runs, so retries and note edits stop
    IsNote    \* notes also start runs from an edit

VARIABLES
    status,    \* items.status
    partial,   \* items.enrichment = "partial"
    terminal,  \* items.failureReason is not_found or image_too_large
    owner,     \* items.processingRunId
    stale,     \* processingStartedAt is past the stale cutoff
    inflight,  \* runs whose processItem has not ended
    nextRun,   \* the next run id
    events,    \* item_processed events, each <<run owning the save, outcome>>
    writes     \* <<run, owner when it wrote>> for every finalize or fail that applied

vars == <<status, partial, terminal, owner, stale, inflight, nextRun, events, writes>>

Runs == 1..MaxRuns

TypeOK ==
    /\ status \in {"processing", "ready", "failed"}
    /\ partial \in BOOLEAN /\ terminal \in BOOLEAN /\ stale \in BOOLEAN
    /\ owner \in Runs
    /\ inflight \subseteq Runs
    /\ nextRun \in 1..(MaxRuns + 1)

\* The save is created processing, owned by run 1, which claimSave schedules.
Init ==
    /\ status = "processing"
    /\ partial = FALSE /\ terminal = FALSE /\ stale = FALSE
    /\ owner = 1
    /\ inflight = {1}
    /\ nextRun = 2
    /\ events = <<>>
    /\ writes = <<>>

Emit(kind) == events' = Append(events, <<owner, kind>>)

\* writeFailure(ctx, item, failurePatch(item, reason), reason). failurePatch
\* is null on a ready save; a partial save goes back to ready. The event is
\* skipped only when the save is already failed (the pr203 fix).
WriteFailure(isTerminal) ==
    /\ status /= "ready"
    /\ status' = IF partial THEN "ready" ELSE "failed"
    /\ terminal' = (~partial /\ isTerminal)
    /\ IF status /= "failed" THEN Emit("failed") ELSE UNCHANGED events

\* finalizeItem(r): applies only while r owns the save. completionPatch sets
\* ready; the event goes out only when the save was still processing, so a
\* run that finishes after the sweep failed its save is not counted twice.
Finalize(r) ==
    /\ r \in inflight
    /\ inflight' = inflight \ {r}
    /\ IF owner = r
         THEN /\ status' = "ready"
              /\ partial' \in BOOLEAN
              /\ terminal' = FALSE
              /\ IF status = "processing" THEN Emit("ready") ELSE UNCHANGED events
              /\ writes' = Append(writes, <<r, owner>>)
         ELSE UNCHANGED <<status, partial, terminal, events, writes>>
    /\ UNCHANGED <<owner, stale, nextRun>>

\* failItem(r, reason): applies only while r owns the save.
Fail(r) ==
    /\ r \in inflight
    /\ inflight' = inflight \ {r}
    /\ \E isTerminal \in BOOLEAN :
         IF owner = r /\ status /= "ready"
           THEN /\ WriteFailure(isTerminal)
                /\ writes' = Append(writes, <<r, owner>>)
           ELSE UNCHANGED <<status, terminal, events, writes>>
    /\ UNCHANGED <<partial, owner, stale, nextRun>>

\* The action dies (timeout, crash) without calling either mutation.
Die(r) ==
    /\ r \in inflight
    /\ inflight' = inflight \ {r}
    /\ UNCHANGED <<status, partial, terminal, owner, stale, nextRun, events, writes>>

\* Time passes until the run is past PROCESSING_STALE_MS.
Tick ==
    /\ status = "processing" /\ ~stale
    /\ stale' = TRUE
    /\ UNCHANGED <<status, partial, terminal, owner, inflight, nextRun, events, writes>>

\* failStaleProcessingItems: fails a stale processing save as "error" and
\* leaves processingRunId as it is.
Sweep ==
    /\ status = "processing" /\ stale
    /\ WriteFailure(FALSE)
    /\ UNCHANGED <<partial, owner, stale, inflight, nextRun, writes>>

StartRun ==
    /\ nextRun <= MaxRuns
    /\ owner' = nextRun
    /\ inflight' = inflight \cup {nextRun}
    /\ nextRun' = nextRun + 1

\* retrySave: a failed save that can be retried, a partial ready save, or a
\* stale processing save gets beginProcessingRun and a new run.
Retry ==
    /\ \/ status = "failed" /\ ~terminal
       \/ status = "ready" /\ partial
       \/ status = "processing" /\ stale
    /\ StartRun
    /\ status' = "processing" /\ stale' = FALSE /\ terminal' = FALSE
    /\ UNCHANGED <<partial, events, writes>>

\* updateNote: an edit to a note that is not failed takes a new run id and
\* schedules a run; the status stays, and a processing save restarts its clock.
NoteEdit ==
    /\ IsNote
    /\ status /= "failed"
    /\ StartRun
    /\ stale' = IF status = "processing" THEN FALSE ELSE stale
    /\ UNCHANGED <<status, partial, terminal, events, writes>>

Next ==
    \/ \E r \in Runs : Finalize(r) \/ Fail(r) \/ Die(r)
    \/ Tick \/ Sweep \/ Retry \/ NoteEdit

\* Runs end, time passes and the cron sweeps; people need not retry or edit.
Fairness ==
    /\ \A r \in Runs : WF_vars(Finalize(r) \/ Fail(r) \/ Die(r))
    /\ WF_vars(Tick)
    /\ WF_vars(Sweep)

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------

EventsOf(r) == {i \in 1..Len(events) : events[i][1] = r}

\* One run reports how processing ended at most once.
OneEventPerRun == \A r \in Runs : Cardinality(EventsOf(r)) <= 1

\* A finalize or fail writes only while its run owns the save.
NoStaleWrite == \A i \in 1..Len(writes) : writes[i][1] = writes[i][2]

\* A ready save is never marked failed.
ReadyNeverFails == [][status = "ready" => status' /= "failed"]_vars

\* Every processing save stops processing.
Settles == status = "processing" ~> status /= "processing"

=============================================================================
