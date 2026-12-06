import logging
import os
import time
from datetime import date

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy.orm import joinedload

from . import models
from .database import SessionLocal
from .notification_delivery import deliver_pending_notifications


logger = logging.getLogger(__name__)


def queue_due_date_notifications():
    from .main import create_notification, team_configuration

    db = SessionLocal()
    try:
        today = date.today()
        tasks = (
            db.query(models.Task)
            .options(joinedload(models.Task.assignments))
            .order_by(models.Task.team_id.asc(), models.Task.id.asc())
            .all()
        )
        teams = {}
        for task in tasks:
            configuration = teams.get(task.team_id)
            if configuration is None:
                configuration = team_configuration(db, task.team_id)
                teams[task.team_id] = configuration
            open_statuses = (
                set(configuration["lookups"]["statuses"])
                - {"Completed", "Closed", "Cancelled"}
            )
            if task.status not in open_statuses:
                continue
            days_to_due = (task.due_date - today).days
            assignee_ids = {
                assignment.user_id for assignment in task.assignments
            } or {task.user_id}
            if days_to_due in configuration["notifications"]["reminder_intervals_days"]:
                for user_id in assignee_ids:
                    create_notification(
                        db,
                        task.team_id,
                        user_id,
                        task.id,
                        "task_due_soon",
                        "{} is due in {} day(s).".format(task.title, days_to_due),
                        dedupe_key="due:{}:{}:{}".format(
                            user_id, task.id, task.due_date.isoformat()
                        ),
                    )
            days_overdue = (today - task.due_date).days
            escalation_days = configuration["notifications"]["escalation_after_days"]
            if days_overdue > 0 and escalation_days:
                manager_ids = {
                    membership.user_id
                    for membership in db.query(models.TeamMembership)
                    .filter(
                        models.TeamMembership.team_id == task.team_id,
                        models.TeamMembership.role.in_(["Administrator", "Manager"]),
                    )
                    .all()
                }
                for threshold in escalation_days:
                    if days_overdue < threshold:
                        continue
                    for user_id in assignee_ids | manager_ids:
                        create_notification(
                            db,
                            task.team_id,
                            user_id,
                            task.id,
                            "task_overdue",
                            "{} has crossed the {}-day overdue escalation.".format(
                                task.title, threshold
                            ),
                            dedupe_key="overdue:{}:{}:{}".format(
                                user_id, task.id, threshold
                            ),
                        )
        db.commit()
        return len(tasks)
    finally:
        db.close()


def run_notification_jobs():
    scanned = queue_due_date_notifications()
    delivered = deliver_pending_notifications()
    logger.info(
        "Notification worker scanned %s tasks and processed %s deliveries.",
        scanned,
        delivered,
    )


def main():
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    interval_minutes = int(os.getenv("NOTIFICATION_POLL_MINUTES", "5"))
    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(
        run_notification_jobs,
        IntervalTrigger(minutes=interval_minutes),
        id="task-notifications",
        max_instances=1,
        coalesce=True,
        replace_existing=True,
    )
    scheduler.start()
    logger.info("Notification worker started (poll interval: %s minutes).", interval_minutes)
    try:
        while True:
            time.sleep(60)
    except KeyboardInterrupt:
        scheduler.shutdown(wait=True)


if __name__ == "__main__":
    main()
