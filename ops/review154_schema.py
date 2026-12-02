"""Install the additive reservation address migration within one PostgreSQL transaction."""
import base64
import hashlib
import json
import sys
import time

BASELINE = "68890bce05837d65c26ffb342b847c555276891cf8e4a4948cb982372735a932"
WITH_ADDRESS = "3420e02d25048da41959556d5582657b83451db91d96c0979b2430d409d968ce"
MIGRATION = "2d2d2319c27c68a16988a8ae997617334ee4b2625545204aa3411924c753f14dce9ca5e435bfa3a4684e6af4931bd439"


def ledger(cursor):
    cursor.execute("SELECT version, encode(checksum,'hex'), success FROM _sqlx_migrations ORDER BY version")
    rows = cursor.fetchall()
    if not all(row[2] for row in rows):
        raise RuntimeError("unsuccessful migration entry")
    digest = hashlib.sha256("".join(f"{v}:{c}\n" for v, c, _ in rows).encode()).hexdigest()
    return dict(count=len(rows), latest=rows[-1][0], digest=digest)


def booking_state(cursor):
    # Keep private row values inside PostgreSQL; compare the ordered set of original rows.
    cursor.execute("""SELECT count(*), encode(sha256(convert_to(COALESCE(
        string_agg((to_jsonb(r)-'destination_address')::text,E'\n' ORDER BY id),''),'UTF8')),'hex')
        FROM vehicle_reservations r""")
    return cursor.fetchone()


def run(db, mode, sql):
    if hashlib.sha384(sql).hexdigest() != MIGRATION or mode not in ("check", "apply"):
        raise ValueError("unexpected migration file or operation")
    with db, db.cursor() as cursor:
        cursor.execute("SET LOCAL lock_timeout='3s'")
        cursor.execute("SET LOCAL statement_timeout='15s'")
        if mode == "apply":
            cursor.execute("LOCK TABLE _sqlx_migrations IN EXCLUSIVE MODE")
            cursor.execute("LOCK TABLE vehicle_reservations IN ACCESS EXCLUSIVE MODE")
        before = ledger(cursor)
        if mode == "check":
            return before
        if before["digest"] != BASELINE:
            raise RuntimeError("unexpected starting ledger")
        old = booking_state(cursor)
        started = time.monotonic_ns()
        cursor.execute(sql.decode("utf-8"))
        cursor.execute("""INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time)
            VALUES (135,'fleet reservation destination address',true,%s,%s)""",
                       (bytes.fromhex(MIGRATION), time.monotonic_ns() - started))
        after = ledger(cursor)
        cursor.execute("SELECT count(destination_address) FROM vehicle_reservations")
        if cursor.fetchone()[0] or after["digest"] != WITH_ADDRESS or booking_state(cursor) != old:
            raise RuntimeError("reservation data or resulting ledger changed unexpectedly")
        return dict(before=before, after=after, existing_reservations=old[0], original_columns_verified=True)


if __name__ == "__main__":
    import psycopg2

    mode, database, encoded = sys.argv[1:]
    if database not in ("gps_tracker", "gps_tracker_dev_prodreview_20261020"):
        raise ValueError("unexpected database")
    db = psycopg2.connect(dbname=database, connect_timeout=5)
    try:
        print(json.dumps(run(db, mode, base64.b64decode(encoded, validate=True))))
    finally:
        db.close()
