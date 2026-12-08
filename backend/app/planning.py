from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

from fastapi import Depends, HTTPException
from pydantic import BaseModel, condecimal
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from . import models, schemas
from .database import get_db


class RateInput(BaseModel):
    effective_from: date
    hourly_cost: condecimal(ge=0, max_digits=14, decimal_places=2)


class BudgetInput(BaseModel):
    amount: condecimal(ge=0, max_digits=16, decimal_places=2)


def period_bounds(anchor, period):
    if period == "week":
        start = anchor - timedelta(days=anchor.weekday())
        return start, start + timedelta(days=6)
    if period not in {"month", "quarter"}:
        raise HTTPException(status_code=422, detail="Choose week, month or quarter.")
    month = anchor.month if period == "month" else (anchor.month - 1) // 3 * 3 + 1
    end_month = month if period == "month" else month + 2
    return date(anchor.year, month, 1), date(anchor.year, end_month, monthrange(anchor.year, end_month)[1])


def rate_on(rates, user_id, work_date):
    applicable = [rate for rate in rates if rate.user_id == user_id and rate.effective_from <= work_date]
    return max(applicable, key=lambda rate: rate.effective_from).hourly_cost if applicable else None


def register_routes(app):
    from .main import get_current_user, require_team_membership, require_team_manager, record_audit, record_history

    @app.get("/api/teams/{team_id}/time-entries")
    def time_entries(
        team_id: int, from_date: date, to_date: date, employee_id: Optional[int] = None,
        offset: int = 0, user=Depends(get_current_user), db: Session = Depends(get_db),
    ):
        membership = require_team_membership(db, team_id, user.id)
        if from_date > to_date or (to_date - from_date).days > 366 or offset < 0:
            raise HTTPException(status_code=422, detail="Choose an ordered date range of at most 366 days and a nonnegative offset.")
        manager = membership.role in {"Administrator", "Manager"}
        if not manager and employee_id not in (None, user.id):
            raise HTTPException(status_code=403, detail="You can only view your own timesheet.")
        query = db.query(models.TaskEffortEntry).join(models.Task).filter(models.Task.team_id == team_id)
        if employee_id is not None or not manager:
            query = query.filter(models.TaskEffortEntry.user_id == (employee_id if manager else user.id))
        # Legacy entries use their creation date until explicitly corrected.
        from sqlalchemy import func
        work_date = func.coalesce(models.TaskEffortEntry.work_date, func.date(models.TaskEffortEntry.created_at))
        query = query.filter(work_date >= from_date, work_date <= to_date)
        total = query.count()
        entries = query.options(joinedload(models.TaskEffortEntry.user), joinedload(models.TaskEffortEntry.task)).order_by(
            work_date.desc(), models.TaskEffortEntry.id.desc(),
        ).offset(offset).limit(100).all()
        return {"total": total, "items": [
            {"id": entry.id, "task_id": entry.task_id, "task": entry.task.title,
             "user_id": entry.user_id, "employee": entry.user.display_name, "hours": entry.hours,
             "work_date": entry.work_date or entry.created_at.date(), "note": entry.note}
            for entry in entries
        ]}

    @app.patch("/api/time-entries/{entry_id}")
    def correct_time(entry_id: int, payload: schemas.TaskEffortCreate, user=Depends(get_current_user), db: Session = Depends(get_db)):
        entry = db.query(models.TaskEffortEntry).filter(models.TaskEffortEntry.id == entry_id).first()
        if entry is None:
            raise HTTPException(status_code=404, detail="Time entry not found.")
        membership = require_team_membership(db, entry.task.team_id, user.id)
        if membership.role == "Reader" or (entry.user_id != user.id and membership.role not in {"Administrator", "Manager"}):
            raise HTTPException(status_code=403, detail="You cannot correct this time entry.")
        before = {"hours": entry.hours, "work_date": str(entry.work_date or entry.created_at.date()), "note": entry.note}
        entry.hours = payload.hours
        entry.note = payload.note
        entry.work_date = payload.work_date or entry.work_date or entry.created_at.date()
        after = {"hours": entry.hours, "work_date": str(entry.work_date), "note": entry.note}
        record_history(db, entry.task_id, user.id, "effort_corrected", {"entry_id": entry.id, "before": before, "after": after})
        record_audit(db, "effort_corrected", "task", entity_id=entry.task_id, team_id=entry.task.team_id,
                     actor_user_id=user.id, details={"entry_id": entry.id, "before": before, "after": after})
        db.commit()
        return {"id": entry.id, **after}

    @app.put("/api/teams/{team_id}/cost-rates/{employee_id}")
    def save_rate(team_id: int, employee_id: int, payload: RateInput, user=Depends(get_current_user), db: Session = Depends(get_db)):
        require_team_manager(db, team_id, user.id)
        if db.query(models.TeamMembership).filter_by(team_id=team_id, user_id=employee_id).first() is None:
            raise HTTPException(status_code=422, detail="Choose a workspace member.")
        rate = db.query(models.EmployeeCostRate).filter_by(team_id=team_id, user_id=employee_id, effective_from=payload.effective_from).first()
        before = str(rate.hourly_cost) if rate else None
        if rate is None:
            rate = models.EmployeeCostRate(team_id=team_id, user_id=employee_id, effective_from=payload.effective_from)
            db.add(rate)
        rate.hourly_cost = payload.hourly_cost
        record_audit(db, "employee_rate_saved", "team_member", entity_id=employee_id, team_id=team_id, actor_user_id=user.id,
                     details={"effective_from": str(payload.effective_from), "before": before, "after": str(payload.hourly_cost)})
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(status_code=409, detail="Rate changed concurrently. Refresh and retry.")
        return {"saved": True}

    @app.put("/api/projects/{project_id}/budget")
    def save_budget(project_id: int, payload: BudgetInput, user=Depends(get_current_user), db: Session = Depends(get_db)):
        project = db.query(models.Project).filter_by(id=project_id).first()
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found.")
        require_team_manager(db, project.team_id, user.id)
        budget = db.query(models.ProjectBudget).filter_by(project_id=project_id).first()
        before = str(budget.amount) if budget else None
        if budget is None:
            budget = models.ProjectBudget(project_id=project_id)
            db.add(budget)
        budget.amount = payload.amount
        record_audit(db, "project_budget_saved", "project", entity_id=project_id, team_id=project.team_id, actor_user_id=user.id,
                     details={"before": before, "after": str(payload.amount), "currency": "NOK"})
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(status_code=409, detail="Budget changed concurrently. Refresh and retry.")
        return {"saved": True}

    @app.get("/api/teams/{team_id}/spending")
    def spending(team_id: int, anchor: date, period: str = "month", project_id: Optional[int] = None,
                 user=Depends(get_current_user), db: Session = Depends(get_db)):
        require_team_manager(db, team_id, user.id)
        start, end = period_bounds(anchor, period)
        projects = db.query(models.Project).filter_by(team_id=team_id).all()
        if project_id is not None and not any(project.id == project_id for project in projects):
            raise HTTPException(status_code=404, detail="Project not found in this workspace.")
        rates = db.query(models.EmployeeCostRate).filter_by(team_id=team_id).all()
        budgets = dict(db.query(models.ProjectBudget.project_id, models.ProjectBudget.amount).join(models.Project).filter(models.Project.team_id == team_id).all())
        selected = [project for project in projects if project_id is None or project.id == project_id]
        complete_budget = bool(selected) and all(project.id in budgets for project in selected)
        budget = sum((budgets[project.id] for project in selected if project.id in budgets), Decimal(0)) if complete_budget else None
        tasks = db.query(models.Task).options(joinedload(models.Task.assignments)).filter_by(team_id=team_id)
        if project_id is not None:
            tasks = tasks.filter(models.Task.project_id == project_id)
        tasks = tasks.all()
        task_ids = [task.id for task in tasks]
        entries = db.query(models.TaskEffortEntry).filter(models.TaskEffortEntry.task_id.in_(task_ids)).all() if task_ids else []
        daily = {}
        missing_entries = 0
        for entry in entries:
            worked = entry.work_date or entry.created_at.date()
            if worked > min(end, date.today()):
                continue
            rate = rate_on(rates, entry.user_id, worked)
            if rate is None:
                missing_entries += 1
            else:
                daily[worked] = daily.get(worked, Decimal(0)) + Decimal(str(entry.hours)) * rate
        remaining_cost = Decimal(0)
        missing_tasks = 0
        for task in tasks:
            if task.status in {"Completed", "Closed", "Cancelled"}:
                continue
            if task.remaining_effort_hours is None:
                missing_tasks += 1
                continue
            if task.remaining_effort_hours == 0:
                continue
            assignees = [assignment.user_id for assignment in task.assignments if assignment.role != "Observer"]
            task_rates = [rate_on(rates, employee, date.today()) for employee in assignees]
            if not task_rates or any(rate is None for rate in task_rates):
                missing_tasks += 1
            else:
                remaining_cost += Decimal(str(task.remaining_effort_hours)) * sum(task_rates, Decimal(0)) / len(task_rates)
        cumulative = sum((value for day, value in daily.items() if day < start), Decimal(0))
        series = []
        day = start
        while day <= min(end, date.today()):
            cumulative += daily.get(day, Decimal(0))
            series.append({"date": day, "spend": round(daily.get(day, Decimal(0)), 2) if not missing_entries else None,
                           "remaining_budget": round(budget - cumulative, 2) if budget is not None and not missing_entries else None})
            day += timedelta(days=1)
        actual = sum(daily.values(), Decimal(0))
        # Forecasts use today's actuals and remaining work, never a historical cutoff.
        current_window = start <= date.today() <= end
        forecast = actual + remaining_cost if current_window and not missing_entries and not missing_tasks else None
        return {
            "currency": "NOK", "start": start, "end": end, "series": series,
            "budget": budget, "actual_to_date": round(actual, 2) if not missing_entries else None,
            "period_spend": round(sum((value for day, value in daily.items() if day >= start), Decimal(0)), 2) if not missing_entries else None,
            "forecast": round(forecast, 2) if forecast is not None else None,
            "missing_rate_entries": missing_entries, "unestimated_tasks": missing_tasks,
            "rates": [{"user_id": rate.user_id, "effective_from": rate.effective_from, "hourly_cost": rate.hourly_cost} for rate in rates],
            "budgets": [{"project_id": key, "amount": value} for key, value in budgets.items()],
        }
