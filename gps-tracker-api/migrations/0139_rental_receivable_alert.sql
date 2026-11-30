-- 미수금 알림. 배포 전 계약은 표시를 먼저 채워 과거 미수금이 한꺼번에 알려지지 않게 한다.
ALTER TABLE rental_contracts ADD COLUMN receivable_alerted_at timestamptz;
UPDATE rental_contracts SET receivable_alerted_at = now();

ALTER TABLE notification_settings ADD COLUMN rental_receivable_alert boolean NOT NULL DEFAULT true;
