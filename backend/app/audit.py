from sqlalchemy import DDL, event, text


def register_audit_triggers(audit_table):
    sqlite_update = DDL(
        """
        CREATE TRIGGER IF NOT EXISTS audit_events_no_update
        BEFORE UPDATE ON audit_events
        BEGIN
            SELECT RAISE(ABORT, 'audit events are immutable');
        END
        """
    ).execute_if(dialect="sqlite")
    sqlite_delete = DDL(
        """
        CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
        BEFORE DELETE ON audit_events
        BEGIN
            SELECT RAISE(ABORT, 'audit events are immutable');
        END
        """
    ).execute_if(dialect="sqlite")
    postgres_function = DDL(
        """
        CREATE OR REPLACE FUNCTION prevent_audit_event_mutation()
        RETURNS trigger AS $$
        BEGIN
            RAISE EXCEPTION 'audit events are immutable';
        END;
        $$ LANGUAGE plpgsql
        """
    ).execute_if(dialect="postgresql")
    postgres_trigger = DDL(
        """
        CREATE TRIGGER audit_events_no_mutation
        BEFORE UPDATE OR DELETE ON audit_events
        FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_mutation()
        """
    ).execute_if(dialect="postgresql")
    for statement in (
        sqlite_update,
        sqlite_delete,
        postgres_function,
        postgres_trigger,
    ):
        event.listen(audit_table, "after_create", statement)


def install_audit_immutability(target_engine):
    if target_engine.dialect.name == "sqlite":
        statements = (
            """
            CREATE TRIGGER IF NOT EXISTS audit_events_no_update
            BEFORE UPDATE ON audit_events
            BEGIN
                SELECT RAISE(ABORT, 'audit events are immutable');
            END
            """,
            """
            CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
            BEFORE DELETE ON audit_events
            BEGIN
                SELECT RAISE(ABORT, 'audit events are immutable');
            END
            """,
        )
    elif target_engine.dialect.name == "postgresql":
        statements = (
            """
            CREATE OR REPLACE FUNCTION prevent_audit_event_mutation()
            RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'audit events are immutable';
            END;
            $$ LANGUAGE plpgsql
            """,
            """
            DROP TRIGGER IF EXISTS audit_events_no_mutation ON audit_events
            """,
            """
            CREATE TRIGGER audit_events_no_mutation
            BEFORE UPDATE OR DELETE ON audit_events
            FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_mutation()
            """,
        )
    else:
        raise RuntimeError(
            "Immutable audit storage is not configured for database dialect '{}'.".format(
                target_engine.dialect.name
            )
        )

    with target_engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))
