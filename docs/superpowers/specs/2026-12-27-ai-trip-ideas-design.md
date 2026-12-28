# AI trip ideas (Gemini) — design

Date: 2026-12-27. Status: approved in chat, awaiting review of this document.

## Goal

Make the AI visible. Today Gemini only fills in the planner form. With this, it suggests places
anywhere in the world and drafts a day-by-day trip, which a group can turn into a normal trip.

## What the person sees

1. On `/plan`, after the answers, the sample plans appear as now. When AI is on there is also a
   button: **Get ideas from Gemini**.
2. Three ideas: place, country, one or two sentences on why it suits the group. No prices yet.
3. They pick one. Gemini drafts that trip.
4. The draft is shown like a plan today: total, per person, budget breakdown, days, and
   **Turn into a trip**, which saves it to the group for voting.

Answers that name a known destination still get AI ideas; the named place is sent as a preference.

## Who does what

Gemini proposes places and activities and estimates unit prices. The app does every calculation.

Gemini returns, in US dollars:

| Field | Unit | Range | Allowed |
|---|---|---|---|
| Flight, round trip | per person | low and high | 0 to 20,000 |
| Lodging | per room per night (per bed for hostels) | low and high | 0 to 5,000 |
| Food | per person per day | low and high | 0 to 1,000 |
| Local transport | per person per day | low and high | 0 to 500 |
| Each activity | per person | one figure, 0 is free | 0 to 5,000 |

The app multiplies using the existing rules (two to a room, nights plus one day, 10% reserve) and
computes a low total, a high total and a middle figure for each category.

- The saved plan holds the middle figures.
- The range is written into the plan's assumptions, so the whole group sees it.
- `fitsBudget` uses the middle total. When the high total is over budget, the plan says
  "Could go over your budget".
- No flight line when flights are not included.

## Rejecting bad output

A reply is used only if all of it passes; otherwise the person sees an error and keeps the sample
plans. Nothing is patched up with zeros.

- Every price is present, a whole number inside its allowed range, and low is not above high.
- Exactly `nights + 1` days, each with one to three activities.
- Text is trimmed to the database limits; web addresses are removed.
- Exactly three ideas, with different places.

## Labelling

AI plans are never called sample estimates. Everywhere a plan or its costs appear, they read
**AI estimate, not checked**: the results page, the trip's plan cards, the planned costs in Budget,
and the itinerary note.

- `TripPlan.priceConfidence` becomes `"sample" | "ai"`.
- `destinationId` is `ai-` plus a short slug of the place (40 characters at most).
- Itinerary items have `activityId: null`.

## Privacy

Sent to Gemini: people, nights, month of travel, budget, departure city, interests, style, lodging
type, whether flights are included, and a named destination if there is one.

Never sent: names, dietary needs, access needs. An AI plan says "Gemini wasn't told your food or
access needs. Check each activity." when any were chosen. The departure city is free text, so it is
passed through `stripPrivate` and marked as data in the prompt.

The page says what is sent, next to the button.

## Server

- `POST /api/ai/ideas` returns three ideas. `POST /api/ai/plan` returns one finished plan.
- Both need `AI_PLANNING_ENABLED=true` and `GEMINI_API_KEY`, and use `GEMINI_MODEL`. The code's
  default model becomes `gemini-3.1-flash-lite`; `gemini-3.8-flash` answered 503 on every try on
  2026-12-27.
- Calculation happens on the server, in a pure module with unit tests.
- Limits per caller use `callerGate` (copied unchanged from the `flights` branch): 5 a minute per
  caller, 10 shared by unidentified callers, 20 in all. Identical requests are cached for an hour.
- Calls use `store: false`, as today. The key and the request text are never logged.

## Database (one migration)

- `build_plan_payload` accepts `priceConfidence` of `sample` or `ai` and keeps it.
- `budget_items.source` gains `ai_estimate`.
- `apply_plan_proposal` uses that source, the title "AI estimate: <category>" and a note ending
  "(AI estimate, not checked)" for AI plans.
- Saved answers are unchanged: they describe the form, not the AI place.

Applied to the local database only. The hosted database changes only with the owner's OK, and
before the code that needs it is pushed.

## Not in the first version

- No photo for new places (plain banner).
- On AI plans, the day controls ("make it cheaper", replace, suggest a new day), the budget
  optimizer and side-by-side compare are hidden. They depend on the sample activities.
- Not on the live site. That needs Google's paid tier first.

## When things fail

"Gemini is busy. Try again in a minute. Your sample plans are still here." for a 503, timeout or
rejected reply; a different line for the rate limit. The form answers are kept.

## Testing

Unit tests for the arithmetic and every rejection rule; route tests with a fake Gemini; database
tests for both confidence values and the new budget source; one end-to-end test with Gemini faked,
from button to saved trip. A final manual run against real Gemini, locally.
