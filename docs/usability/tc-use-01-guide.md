# TC-USE-01: guide for the person who runs the test

NFR-08: **4 of 5 non-technical people do UC-05, UC-06 and UC-07 alone, in 10 minutes or less.** Use people who have never seen Venzini and don't write software.

## Before each person

1. Use the **real Venzini**, not the demo. In a terminal: `pnpm db:up`, then `pnpm db:reset`. **`db:reset` deletes what is in your development database** and puts the sample data back. It is needed before each person, because an approved plan is closed for ever.
2. Start `pnpm dev:api` in one terminal and `pnpm dev` in another. For the next person, stop the API with `Ctrl + C`, reset, and start it again.
3. Open http://localhost:5173 in a window at least 1366 px wide, on the login page. Write your `DEMO_PASSWORD` on a card.
4. Print or show [the sheet for testers](tc-use-01-testers.md). Make one try yourself first.

## What to say

- "We test the program, not you. Nothing can break. Please think aloud."
- "I can't help you during the 10 minutes, but tell me when you are stuck."
- Then stay silent. If they ask, answer only: "What would you try?"
- Ask before you record the screen or the voice. Write "Person 1", not a name.

## What to time

Start when they begin to read task 1. Stop when the page says that the plan is decided, or after 10 minutes. Write the time at the end of each group.

| Person | Date | UC-05: plan made (tasks 1 to 3) | UC-06: changed and put back, quantity changed (4 to 6) | UC-07: one refused, the rest approved (7, 8) | Total | Help given? | Success? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | | |
| 2 | | | | | | | |
| 3 | | | | | | | |
| 4 | | | | | | | |
| 5 | | | | | | | |

## What counts as a success

A person succeeds when **all of this** is true:

- a plan exists for 03 Nov 2026;
- they changed a route, could say what it did to the cost, and went back to the recommended plan;
- they saved a smaller quantity;
- one delivery is refused, the others are approved, and the plan is decided;
- it took **10 minutes or less**, and nobody told them where to click.

Repeating a task is not help. A hint is help: the person then does not count as a success.

**The test passes with 4 successes out of 5.** With fewer than 5 people, write the real number ("3 of 3") and say that the test is not complete. Never fill in a missing person.

Write the results in this file, and each difficulty that two people or more had in the [backlog](../backlog.md).
