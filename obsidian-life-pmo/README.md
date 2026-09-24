# Life PMO for Obsidian

Run your life like a portfolio. Projects roll up into life areas, tasks are ranked by priority and urgency, and a day planner lays them over your Outlook calendar so you can see what fits before you commit to it.

Your tasks stay as plain Markdown. The plugin reads your Outlook calendar but never writes to it.

## What it does

**Day planner** (ribbon: calendar-clock icon)
- Outlook meetings and time-blocked tasks on one timeline, overlaps side by side, with a line showing the current time.
- A capacity bar: meetings, planned work, free focus time and what's still unplaced. If the queue exceeds the free time it says so.
- Drag tasks from the queue onto the timeline. Drag blocks to move them, or drop them back on the queue to unschedule. Right-click to resize, push to tomorrow, change priority or cancel.
- **Auto-plan** fills free gaps with the highest-ranked tasks, first fit, snapped to 15 minutes with a buffer after each. It won't plan into the past, and it tells you what didn't fit.
- Missed blocks from earlier days go back into the queue.

**Portfolio dashboard** (ribbon: dashboard icon)
- *Portfolio*: project cards grouped by area, showing progress, overdue count, last completion, next action and a RAG health status with reasons: overdue, past target date, stalled, or no next action. Filter by area. On-hold and someday projects are listed separately and kept out of plans.
- *Priorities*: an Eisenhower matrix. Important means High priority or above; urgent means due within N days.
- *Agenda*: the next 14 days, with meeting load, events and tasks due or scheduled. Click a day to open it in the planner.

**Weekly review** (command: *Generate weekly review*) writes `PMO/Reviews/2026-W39.md` with a scorecard, what shipped (by project), what slipped, a portfolio health table, next week's day-by-day load (meetings / planned / free / due), top priorities and reflection prompts. Run it again and the numbers update, but anything you've written under *Reflection* is kept.

**Commands**: open planner · open dashboard · add task · new project · auto-plan today · generate weekly review · refresh Outlook calendars.

## Connecting Outlook

1. In Outlook on the web: **Settings → Calendar → Shared calendars → Publish a calendar**.
2. Pick the calendar and choose **Can view all details**, then **Publish**.
3. Copy the **ICS** link (not the HTML one) into **Settings → Life PMO → Add calendar**.

You can add several calendars (work, personal, family), each with its own colour. Feeds refresh every 15 minutes by default. The last good copy is cached in the plugin folder, so the planner still works offline.

**Busy status.** Outlook's Free/Tentative/Busy/Away setting is respected: *free* events are shown but don't use up time, and *tentative* counts as busy unless you turn that off.

**Privacy.** Anyone with a published ICS link can read that calendar. Treat the link like a password, and unpublish it from Outlook to revoke access. A Microsoft Graph integration with two-way sync is possible, but it means registering an Azure app. It isn't in v0.1.

## Writing tasks

A task is any Markdown checkbox, in any note. The syntax is compatible with the [Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin, and the two can run side by side.

```markdown
- [ ] Get three builder quotes [[Kitchen]] ⏫ ⏳ 2026-09-25 📅 2026-09-30 [effort:: 45m]
```

| Field | Syntax | Meaning |
|---|---|---|
| Priority | 🔺 ⏫ 🔼 (none) 🔽 ⏬ | Highest → lowest |
| Due | `📅 YYYY-MM-DD` | Hard deadline; drives urgency |
| Scheduled | `⏳ YYYY-MM-DD` | The day you plan to do it |
| Start | `🛫 YYYY-MM-DD` | Hidden from plans before this date |
| Done | `✅ YYYY-MM-DD` | Added automatically when ticked |
| Effort | `[effort:: 1h30m]` | Block length; defaults to 30m |
| Time block | `[block:: 09:00-10:30]` | Set by the planner; the day is the ⏳ date |

**Ranking.** Priority carries the most weight (×10 per level). Urgency is added on top: overdue +30 plus one per day late, due today +25, tomorrow +15, within a week up to +8. A project's `priority:` number is added to each of its tasks.

## Projects and areas

A project is a note with `type: project` in its frontmatter, or any note inside the projects folder. The *New project* command creates one:

```yaml
---
type: project
area: Home          # one of your life areas (Settings)
status: active      # active | on-hold | someday | done | cancelled
due: 2026-12-01     # target date (optional)
outcome: "Kitchen usable by Christmas"
priority: 5         # optional boost added to every task's score
---
```

A task belongs to a project if it sits in the project note or links to it (`[[Kitchen]]`) from anywhere, such as your daily note.

A project is **stalled** if it is active, has open tasks, and nothing has been completed for 14 days (configurable).

## Limitations (v0.1)

- Read-only calendar. Time blocks live in your notes, not in Outlook.
- Ticking a Tasks-plugin recurring task (🔁) here does not create the next occurrence. Tick those in the note, where the Tasks plugin handles them.
- On the two days a year when clocks change, the planner can be an hour off for events that day.

## Development

```bash
npm install
npm test          # parser, recurrence/timezone, scheduling and index tests
npm run dev       # watch build → main.js
npm run build     # typecheck + production bundle
```

To install by hand, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/life-pmo/`, then enable **Life PMO** under Community plugins.

Source layout: `ics.ts` (feed parser: VTIMEZONE, Windows zone names, RRULE/EXDATE/overrides), `task.ts` (line grammar and edits), `scheduler.ts` (ranking, free time, auto-plan), `store.ts` (live vault index), `calendar.ts` (fetching and caching), `views/` (planner and dashboard), `review.ts`.
