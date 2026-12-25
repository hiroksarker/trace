# Roadmap

[Guide index](README.md) · Next: [Project plan](project-plan.md)

The roadmap puts epics on a calendar, with sprints and releases above them.

![The roadmap: four epics, one late, with a dependency between two](../images/guide/roadmap.webp)

## Use it

1. Open **Roadmap**. It shows about six months and scrolls both ways. **Weeks**, **Months** and **Quarters**
   change the scale, and **Today** brings you back.
2. **Drag a bar** to move an epic, or **drag its ends** to change its dates.
3. Open an epic with the arrow to see its tickets, or add one in place.
4. Pick several projects at the top for a portfolio view.

Reading the bars:

| You see | It means |
| --- | --- |
| The bar fills up | Work is getting done |
| Red, "Late" | The end date passed and work is left |
| Yellow, "At risk" | Due within two weeks and under 70% done, or it has open bugs |
| Striped | The epic has no dates of its own, so it borrows them from its release and its stories' sprints |
| An arrow | One epic blocks another; red when the order doesn't fit |

Finished epics are hidden until you choose to show those from the last 1, 3 or 6 months, or all.

## Why it's there and what makes it easy

- **The plan updates itself.** Progress and health come from the tickets under each epic, so there is no slide to redraw.
- **Epics without dates still show**, because Trace works out a sensible place for them.

## Technical notes

| | |
| --- | --- |
| Permissions | Browse to look; Edit work items to move bars |
| Web and API | `Roadmap.tsx`; `apps/api/src/roadmap` |
| Tables | `work_items` (`start_date`, `due_date`), `sprints`, `releases`, `work_item_links` |
| CLI | `trace roadmap SHOP PAY`, `trace update SHOP-48 --start 2027-02-05 --due 2027-04-10` |
