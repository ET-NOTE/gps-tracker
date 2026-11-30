-- 반납 지연 알림을 반납 예정 알림과 따로 끌 수 있도록 분리한다.
-- 기존 사용자는 이전 rental_alert 값을 이어받는다. 0137 이전에는 두 알림이 같은 설정이었다.
ALTER TABLE notification_settings ADD COLUMN rental_overdue_alert boolean NOT NULL DEFAULT true;
UPDATE notification_settings SET rental_overdue_alert = rental_alert;
