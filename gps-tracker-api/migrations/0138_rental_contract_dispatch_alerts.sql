-- 계약 등록·출고 알림 표시. 배포 전부터 있던 계약에는 알림을 보내지 않도록 표시를 먼저 채운다.
ALTER TABLE rental_contracts ADD COLUMN contract_alerted_at timestamptz;
ALTER TABLE rental_contracts ADD COLUMN dispatch_alerted_at timestamptz;
UPDATE rental_contracts SET contract_alerted_at = now(), dispatch_alerted_at = now();

ALTER TABLE notification_settings ADD COLUMN rental_contract_alert boolean NOT NULL DEFAULT true;
ALTER TABLE notification_settings ADD COLUMN rental_dispatch_alert boolean NOT NULL DEFAULT true;
