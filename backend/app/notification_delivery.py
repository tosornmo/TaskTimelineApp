import logging
import json
import os
import smtplib
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from sqlalchemy import or_

from . import models
from .database import SessionLocal


logger = logging.getLogger(__name__)
MAX_DELIVERY_ATTEMPTS = 5


def send_email(recipient, subject, body):
    host = os.getenv("SMTP_HOST")
    sender = os.getenv("SMTP_FROM")
    if not host or not sender:
        raise RuntimeError("SMTP_HOST and SMTP_FROM must be configured for email delivery.")

    port = int(os.getenv("SMTP_PORT", "587"))
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)

    use_ssl = os.getenv("SMTP_USE_SSL", "").lower() == "true"
    if use_ssl:
        client = smtplib.SMTP_SSL(host, port, timeout=15)
    else:
        client = smtplib.SMTP(host, port, timeout=15)
    try:
        if not use_ssl and os.getenv(
            "SMTP_STARTTLS", "true"
        ).lower() == "true":
            client.starttls()
        username = os.getenv("SMTP_USERNAME")
        password = os.getenv("SMTP_PASSWORD")
        if username:
            client.login(username, password or "")
        client.send_message(message)
    finally:
        client.close()


def send_teams_message(body):
    webhook_url = os.getenv("TEAMS_WEBHOOK_URL")
    if not webhook_url:
        raise RuntimeError("TEAMS_WEBHOOK_URL must be configured for Teams delivery.")
    request = urllib.request.Request(
        webhook_url,
        data=json.dumps({"text": body}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        if not 200 <= response.status < 300:
            raise RuntimeError("Teams webhook returned HTTP {}.".format(response.status))


def deliver_pending_notifications(batch_size=100):
    db = SessionLocal()
    try:
        deliveries = (
            db.query(models.NotificationDelivery)
            .filter(
                models.NotificationDelivery.status == "Pending",
                models.NotificationDelivery.next_attempt_at <= models.func.now(),
            )
            .order_by(models.NotificationDelivery.id.asc())
            .limit(batch_size)
            .all()
        )
        for delivery in deliveries:
            notification = delivery.notification
            delivery.attempts += 1
            try:
                body = notification.message
                if delivery.channel == "email":
                    send_email(delivery.recipient, "Task Timeline notification", body)
                elif delivery.channel == "teams":
                    send_teams_message(body)
                else:
                    raise RuntimeError("Unsupported notification channel.")
                delivery.status = "Sent"
                delivery.sent_at = datetime.now(timezone.utc)
                delivery.last_error = None
            except (OSError, RuntimeError, smtplib.SMTPException, urllib.error.URLError) as error:
                delivery.last_error = type(error).__name__
                if delivery.attempts >= MAX_DELIVERY_ATTEMPTS:
                    delivery.status = "Failed"
                    logger.error(
                        "Notification delivery %s permanently failed (%s).",
                        delivery.id,
                        type(error).__name__,
                    )
                else:
                    delay_seconds = min(3600, 60 * (2 ** delivery.attempts))
                    delivery.next_attempt_at = datetime.now(timezone.utc) + timedelta(
                        seconds=delay_seconds
                    )
                    logger.warning(
                        "Notification delivery %s will retry (%s).",
                        delivery.id,
                        type(error).__name__,
                    )
        db.commit()
        return len(deliveries)
    finally:
        db.close()


def notification_delivery_health():
    return {
        "email_configured": bool(os.getenv("SMTP_HOST") and os.getenv("SMTP_FROM")),
        "teams_configured": bool(os.getenv("TEAMS_WEBHOOK_URL")),
    }


def pending_delivery_count(db):
    return db.query(models.NotificationDelivery).filter(
        or_(
            models.NotificationDelivery.status == "Pending",
            models.NotificationDelivery.status == "Failed",
        )
    ).count()
