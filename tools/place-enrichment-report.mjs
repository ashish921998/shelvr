const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_MINUTES = 24 * 60;

const EXPLANATIONS = {
  disabled:
    "PLACE_ENRICHMENT_MODE does not allow this on the deployment. Nothing was read or written",
  throttled: "Too many reads in a short time. Wait a minute and run it again",
  call_failed: "The call failed before it gave an answer. It can run again",
  not_found: "The venue no longer exists",
  no_city:
    "The city does not exist or was merged. Find its id with the cities command",
  merged: "The venue was merged into another one",
  hidden: "The venue is hidden",
  not_operating: "The venue is closed or temporarily closed",
  no_website:
    "No website is stored. Find the official one and confirm it in the venue editor",
  website_not_approved:
    "No editor confirmed this address as the official website. Check it and confirm it in the venue editor",
  website_not_supported:
    "The address is not https, or is a social, map, booking or link page. Confirm the venue's own site in the venue editor",
  venue_in_dispute:
    "The venue has an open conflict about its name, place, status or contact. Settle it first",
  timeout:
    "The site did not answer in time. It is tried again, three times at most",
  http_error:
    "The site answered with an error. It is tried again, three times at most",
  fetch_failed:
    "The site could not be reached. It is tried again, three times at most",
  redirect_limit:
    "The address redirects. Confirm the final address in the venue editor",
  invalid_url: "The address cannot be read. Correct it in the venue editor",
  invalid_host: "The address cannot be read. Correct it in the venue editor",
  invalid_port:
    "The address names a port. Confirm an address without one in the venue editor",
  credentials_not_allowed:
    "The address holds a user name or password. Correct it in the venue editor",
  unsupported_scheme:
    "The address is not a web address. Correct it in the venue editor",
  blocked_destination: "The address does not lead to a public site",
  unsupported_content_type: "The address is not a web page",
  response_too_large: "The page is too large to read",
  no_data:
    "The page has no structured data. Enter the facts in the venue editor",
  malformed_data: "The page's structured data is broken",
  no_venue: "The page's structured data describes no venue",
  several_venues:
    "The page describes more than one venue or branch. Confirm this branch's own page",
  another_venue: "The page describes another venue or branch",
  unplaced_venue:
    "The page does not say which branch it describes. Confirm this branch's own page",
  changed_during_read:
    "The venue changed while its page was read. It is tried again, three times at most",
  stale_preview:
    "The preview is older than 30 minutes. Preview and review it again",
  stale_reading:
    "The page was read too long before the write. Preview it again",
  changed_since_preview:
    "The page or the venue changed after the preview. Preview and review it again",
  possibly_written:
    "An apply gave no answer and may have written this. Preview it again: a group leaves this list once its values, or the new date of a renewal, are seen stored. If its page no longer states a group, look at the venue in the venue editor",
  invalid_confirmation: "The confirmation cannot be read. Preview it again",
  needs_preview: "It has no current preview. Preview and review it again",
  previewed: "Ready to review",
  nothing_to_write: "The page gave nothing that may be written",
  applied: "Written",
  already_applied: "This run already wrote it. Nothing was sent",
  change: "Applying stores the proposed values",
  confirm:
    "The page repeats the stored values. Applying only renews their date",
  unchanged: "Nothing would change",
  conflict: "Sources disagree. Settle it before anything is written",
  locked: "An editor locked this, so only an editor can change it",
  refuse_locked: "An editor locked this, so it is never changed",
  refuse_open_conflict: "An open conflict must be settled first",
  refuse_partial_group:
    "The page leaves out something that is stored, so the whole group is kept",
  refuse_stale_observation: "A newer reading is already stored",
  refuse_weaker_source: "A stronger source gave the stored value",
  refuse_unattributed: "The stored value has no known source and differs",
  category:
    "The page names another kind of venue. For review only: change it in the venue editor if it is wrong",
};

export const explain = (code) =>
  Object.hasOwn(EXPLANATIONS, code)
    ? EXPLANATIONS[code]
    : `Not explained here: ${code}`;

const clock = (minutes) =>
  [Math.floor((minutes % DAY_MINUTES) / 60), minutes % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");

const spoken = (ranges = []) =>
  ranges.length === 0
    ? "closed"
    : ranges
        .map(({ opens, closes }) =>
          closes - opens === DAY_MINUTES
            ? `${clock(opens)} for 24 hours`
            : `${clock(opens)}-${clock(closes)}${closes > DAY_MINUTES ? " next day" : ""}`,
        )
        .join(", ");

const readableHours = ({ weekly, exceptions = [] }) => ({
  ...Object.fromEntries(
    DAYS.map((name, i) => [
      name,
      spoken(weekly.find(({ day }) => day === i + 1)?.ranges),
    ]),
  ),
  ...Object.fromEntries(
    exceptions.map(({ date, ranges, note }) => [
      date,
      note === undefined ? spoken(ranges) : `${spoken(ranges)} (${note})`,
    ]),
  ),
});

export const readableValues = ({ hours, ...values }) =>
  hours === undefined ? values : { hours: readableHours(hours), ...values };
