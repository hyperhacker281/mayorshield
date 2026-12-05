"""Database engine and session handling. SQLite for the prototype, PostgreSQL-ready."""
from __future__ import annotations

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


class Base(DeclarativeBase):
    pass


engine = None
SessionLocal = sessionmaker(autoflush=False, expire_on_commit=False)

FTS_DDL = (
    "CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5("
    "heading, text, chunk_id UNINDEXED, municipality_id UNINDEXED, "
    "tokenize = 'unicode61 remove_diacritics 2')"
)


def init_engine(url: str):
    """Create the engine for `url` and bind the session factory to it."""
    global engine
    if engine is not None:
        engine.dispose()
    kwargs = {}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 15}
    engine = create_engine(url, **kwargs)
    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def _pragmas(conn, _record):
            cur = conn.cursor()
            cur.execute("PRAGMA foreign_keys = ON")
            cur.execute("PRAGMA journal_mode = WAL")
            cur.close()
    SessionLocal.configure(bind=engine)
    return engine


def is_sqlite() -> bool:
    return engine is not None and engine.dialect.name == "sqlite"


def create_all() -> None:
    from . import models  # noqa: F401  (registers the tables)

    Base.metadata.create_all(engine)
    add_missing_columns()
    if is_sqlite():
        with engine.begin() as conn:
            conn.execute(text(FTS_DDL))


def add_missing_columns() -> None:
    """A minimal migration: columns added to the models since the database was created.

    Enough for a prototype. A real deployment would use a migration tool such as Alembic.
    """
    from sqlalchemy import inspect

    inspector = inspect(engine)
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            have = {c["name"] for c in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in have:
                    continue
                ddl = f'ALTER TABLE {table.name} ADD COLUMN {column.name} {column.type.compile(engine.dialect)}'
                default = getattr(column.default, "arg", None)
                if isinstance(default, bool):
                    ddl += " DEFAULT " + ("TRUE" if default else "FALSE")
                elif isinstance(default, (int, float)):
                    ddl += f" DEFAULT {default}"
                elif isinstance(default, str):
                    ddl += " DEFAULT '" + default.replace("'", "''") + "'"
                conn.execute(text(ddl))
        # colours changed from two to four: claims moved from yellow to blue, abuse from red to orange
        if "flags" in inspector.get_table_names():
            conn.execute(text("UPDATE flags SET tier='blue' WHERE tier='yellow' AND flag_type IN "
                              "('contradicts_official_data','no_source','impersonation')"))
            # four colours became seven categories: older flags get the category that matches their kind
            conn.execute(text("UPDATE flags SET category = CASE flag_type WHEN 'threat' THEN 'threat' "
                              "WHEN 'offensive' THEN 'personal_insult' WHEN 'impersonation' THEN 'spam' "
                              "ELSE 'false_or_repeated_claim' END WHERE category IS NULL"))
            conn.execute(text("UPDATE flags SET urgent = TRUE WHERE category IN ('threat','private_info') "
                              "AND urgent = FALSE"))


def get_db():
    db: Session = SessionLocal()
    try:
        yield db
    finally:
        db.close()
