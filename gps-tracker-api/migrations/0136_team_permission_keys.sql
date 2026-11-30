-- Rental and cargo staff permissions move to the service-specific keys.
-- Existing groups keep their working rights: dispatch_read gave contract and
-- dispatch access, handover_note gave the handover note right. Retired rights
-- (service_read, fleet_read) are dropped because no staff screen uses them any more.

ALTER TABLE rental_staff_groups DROP CONSTRAINT rental_staff_groups_permissions_check;
UPDATE rental_staff_groups SET permissions = ARRAY(
    SELECT DISTINCT p FROM (
        SELECT unnest(CASE o WHEN 'dispatch_read' THEN ARRAY['contracts','dispatch']
                             WHEN 'handover_note' THEN ARRAY['return'] ELSE ARRAY[]::text[] END) AS p
        FROM unnest(rental_staff_groups.permissions) o
    ) m ORDER BY p);
ALTER TABLE rental_staff_groups ADD CONSTRAINT rental_staff_groups_permissions_check
    CHECK (permissions <@ ARRAY['contracts','dispatch','return','payments','refunds']);

ALTER TABLE cargo_staff_groups DROP CONSTRAINT cargo_staff_groups_permissions_check;
UPDATE cargo_staff_groups SET permissions = ARRAY(
    SELECT DISTINCT p FROM (
        SELECT unnest(CASE o WHEN 'dispatch_read' THEN ARRAY['orders','dispatch']
                             WHEN 'handover_note' THEN ARRAY['transport'] ELSE ARRAY[]::text[] END) AS p
        FROM unnest(cargo_staff_groups.permissions) o
    ) m ORDER BY p);
ALTER TABLE cargo_staff_groups ADD CONSTRAINT cargo_staff_groups_permissions_check
    CHECK (permissions <@ ARRAY['orders','dispatch','transport','evidence','settlement']);
