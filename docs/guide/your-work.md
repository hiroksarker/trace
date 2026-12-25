# Your work and notifications

[Guide index](README.md) · Next: [Working offline](offline.md)

Two pages and a bell answer "what should I do now?" across every project you belong to.

## For you

![For you: the work you touched, with its status and people](../images/guide/for-you.webp)

The page you land on. It shows your work across every project in four tabs:

- **Worked on**: what you created, edited or moved in the last 90 days, grouped by when.
- **Viewed**: what you opened lately.
- **Assigned to me**: open work only.
- **Starred**: tickets you marked with the star.

To start somewhere else, pick a dashboard under **Start page**, or choose **Make it my start page** on the
dashboard. The Trace logo always brings you back here.

## My work

![My work: tiles that count overdue, due today and due soon, with the tickets grouped below](../images/guide/my-work.webp)

Every ticket you are the **assignee**, **QA assignee** or **reporter** of, soonest due date first.

1. The tiles count what is overdue, due today, due soon (7 days), later, or has no date. Click one to see only those.
2. The tabs narrow the list to one of your roles.
3. **Show done** adds what was finished in the last 30 days.

The badge beside **My work** counts what is overdue (red) or due today (orange), so you see it from any page.

**Why it's there:** in most tools a tester or a reporter loses sight of a ticket once it is assigned to
someone else. Here all three roles count as your work.

## Notifications

![The notification bell, open over For you](../images/guide/notification-bell.webp)

You hear about a ticket when you are its assignee, QA assignee or reporter, when you starred or watch it, and
when someone mentions you with `@`. You also hear when its due date passes, once, at midnight in your own time
zone. You are never told about your own change or about a project you can't see.

![The Notifications page, with everything by day](../images/guide/notifications.webp)

- The **bell** counts what is unread and opens the newest.
- The **Notifications** page keeps everything, by day, with **Mark all as read**.
- **Email me too** sends them by email, if the server has email set up. An email that can't be delivered is
  tried again for up to a day.

**Why you can rely on it:** the notification is saved in the database in the same step as the change. If the
part that delivers it is down, it catches up when it is back, and nothing is told twice.

## Technical notes

| | |
| --- | --- |
| Who can use it | Everyone, for the projects they can browse |
| Web | `ForYou.tsx`, `MyWork.tsx`, `Notifications.tsx` in `apps/web/src` |
| API | `apps/api/src/home`, `apps/api/src/notifications` |
| Delivery | `services/cmd/notifier`, `services/internal/notify` (Go) |
| Tables | `item_views`, `item_stars`, `item_watchers`, `notification_queue`, `notifications` |
| Live | MQTT topic `trace/{workspace}/users/{user}/notifications` |
| Settings | `SMTP_URL`, `SMTP_FROM`, `NOTIFY_TIME_ZONE` ([Configuration](../CONFIGURATION.md#email-notifications)) |
