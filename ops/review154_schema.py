"""Install a reviewed additive fleet migration within one PostgreSQL transaction."""
import base64
import hashlib
import json
import sys
import time

BASELINE = "68890bce05837d65c26ffb342b847c555276891cf8e4a4948cb982372735a932"
WITH_ADDRESS = "3420e02d25048da41959556d5582657b83451db91d96c0979b2430d409d968ce"
MIGRATION = "2d2d2319c27c68a16988a8ae997617334ee4b2625545204aa3411924c753f14dce9ca5e435bfa3a4684e6af4931bd439"
PURPOSE_MIGRATION = "96c2b65c8048308157c1acf09b7c30221d6b4bbf69dd24e91b862efb9b5696f57d68cf0733bea73cbd8daa2bdba417cc"
WITH_PURPOSES = "ab5cd905dad9567a3b067fb606007fd7330148c714b60dac49fad52c474f47bc"
APPROVAL_MIGRATION = "e426fba0feb035fa1786cf99b353fe4fde79b309db85087d29857d06b9e3cf7f32a2eea3e2892803e85138e03dd8d97e"
WITH_APPROVAL = "9a4c4b609be5360147e5093f62ec8cecc3ab5b21af9be42901d4d2aa9f78d365"


def ledger(cursor):
    cursor.execute("SELECT version, encode(checksum,'hex'), success FROM _sqlx_migrations ORDER BY version")
    rows = cursor.fetchall()
    if not all(row[2] for row in rows):
        raise RuntimeError("unsuccessful migration entry")
    digest = hashlib.sha256("".join(f"{v}:{c}\n" for v, c, _ in rows).encode()).hexdigest()
    return dict(count=len(rows), latest=rows[-1][0], digest=digest)


def booking_state(cursor, omitted=("destination_address",)):
    # Keep private row values inside PostgreSQL; compare the ordered set of original rows.
    cursor.execute("""SELECT count(*), encode(sha256(convert_to(COALESCE(
        string_agg((to_jsonb(r)-%s::text[])::text,E'\n' ORDER BY id),''),'UTF8')),'hex')
        FROM vehicle_reservations r""", (list(omitted),))
    return cursor.fetchone()


def purpose_state(cursor):
    from psycopg2 import sql
    result = {}
    for table in ("vehicle_reservations", "trip_annotations"):
        cursor.execute(sql.SQL("""SELECT count(*), encode(sha256(convert_to(COALESCE(
            string_agg(row_value,E'\n' ORDER BY row_value COLLATE "C"),''),'UTF8')),'hex')
            FROM (SELECT (to_jsonb(r)-'company_purpose_id')::text AS row_value FROM {} r) s""")
                       .format(sql.Identifier(table)))
        result[table] = cursor.fetchone()
    return result


def install_purposes(cursor, migration):
    from psycopg2 import sql
    cursor.execute("LOCK TABLE vehicle_reservations, trip_annotations IN ACCESS EXCLUSIVE MODE")
    before = ledger(cursor)
    if before["digest"] != WITH_ADDRESS:
        raise RuntimeError("unexpected starting ledger")
    original = purpose_state(cursor)
    cursor.execute("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='vehicle_reservations'::regclass")
    owner, = cursor.fetchone()
    cursor.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(owner)))
    started = time.monotonic_ns()
    cursor.execute(migration.decode())
    cursor.execute("""INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time)
        VALUES (118,'fleet trip purposes',true,%s,%s)""", (bytes.fromhex(PURPOSE_MIGRATION), time.monotonic_ns()-started))
    after = ledger(cursor)
    cursor.execute("""SELECT NOT EXISTS(SELECT 1 FROM vehicle_reservations WHERE company_purpose_id IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM trip_annotations WHERE company_purpose_id IS NOT NULL)
        AND has_table_privilege(current_user,'fleet_trip_purposes','INSERT,UPDATE,DELETE,SELECT')
        AND has_sequence_privilege(current_user,'fleet_trip_purposes_id_seq','USAGE')""")
    if not cursor.fetchone()[0] or after["digest"] != WITH_PURPOSES or purpose_state(cursor) != original:
        raise RuntimeError("fleet rows, application privileges or resulting ledger differ")
    return dict(before=before, after=after, original_columns_verified=True,
                existing_rows={table:state[0] for table,state in original.items()}, new_links_empty=True, owner=owner)


def install_approval(cursor, migration):
    from psycopg2 import sql
    cursor.execute("LOCK TABLE vehicle_reservations IN ACCESS EXCLUSIVE MODE")
    before = ledger(cursor)
    if before["digest"] != WITH_PURPOSES:
        raise RuntimeError("unexpected starting ledger")
    omitted = ("approval_required", "submitted_by")
    original = booking_state(cursor, omitted)
    cursor.execute("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='vehicle_reservations'::regclass")
    owner, = cursor.fetchone()
    cursor.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(owner)))
    started = time.monotonic_ns()
    cursor.execute(migration.decode())
    cursor.execute("""INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time)
        VALUES (116,'fleet reservation approval',true,%s,%s)""", (bytes.fromhex(APPROVAL_MIGRATION), time.monotonic_ns()-started))
    after = ledger(cursor)
    cursor.execute("""SELECT NOT EXISTS(SELECT FROM fleet_reservation_policy)
        AND NOT EXISTS(SELECT FROM vehicle_reservations WHERE approval_required OR submitted_by IS NOT NULL)
        AND has_table_privilege(current_user,'fleet_reservation_policy','SELECT,INSERT,UPDATE')""")
    if not cursor.fetchone()[0] or after["digest"] != WITH_APPROVAL or booking_state(cursor, omitted) != original:
        raise RuntimeError("unexpected booking data, policy defaults or resulting ledger")
    return dict(before=before, after=after, existing_reservations=original[0], original_columns_verified=True,
                policies_enabled=0, existing_approval_requests=0, owner=owner)


def run(db, mode, sql):
    checksum = hashlib.sha384(sql).hexdigest()
    if checksum not in (MIGRATION, PURPOSE_MIGRATION, APPROVAL_MIGRATION) or mode not in ("check", "apply"):
        raise ValueError("unexpected migration file or operation")
    with db, db.cursor() as cursor:
        cursor.execute("SET LOCAL lock_timeout='3s'")
        cursor.execute("SET LOCAL statement_timeout='15s'")
        if mode == "apply":
            cursor.execute("LOCK TABLE _sqlx_migrations IN EXCLUSIVE MODE")
            if checksum == PURPOSE_MIGRATION:
                return install_purposes(cursor, sql)
            if checksum == APPROVAL_MIGRATION:
                return install_approval(cursor, sql)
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
