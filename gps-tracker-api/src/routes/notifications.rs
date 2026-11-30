// /api/v1/notifications/* — per-user 알림 설정
//
// FCM 워커가 이벤트 발송 전 이 설정을 참조해서 끔/켬, 임계치 적용.
// STATUS 분류 (frontend classifyDevice) 와 1:1 매핑되도록 토글 구성.

use axum::{extract::State, routing::get, Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use crate::{
    auth::AuthUser,
    error::{AppError, AppResult},
    state::AppState,
};

#[derive(Debug, Serialize, FromRow)]
pub struct NotificationSettings {
    pub user_id: i64,
    pub motion_alert: bool,
    pub low_batt_alert: bool,
    pub offline_alert: bool,
    pub geofence_alert: bool,
    pub device_health_alert: bool,
    pub lost_alert: bool,
    pub reservation_alert: bool,
    pub rental_alert: bool,
    pub rental_overdue_alert: bool,
    pub rental_contract_alert: bool,
    pub rental_dispatch_alert: bool,
    pub rental_receivable_alert: bool,
    // STATUS 확장 (0014)
    pub signal_loss_alert: bool,
    pub online_alert: bool,
    pub sleep_alert: bool,
    pub wake_alert: bool,
    pub cycle_first_fix_alert: bool, // 0036: 매 사이클 첫 fix 알림 (default FALSE)
    pub low_batt_threshold_mv: i32,
    pub offline_minutes: i32,
    pub signal_loss_minutes: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateSettings {
    pub motion_alert: Option<bool>,
    pub low_batt_alert: Option<bool>,
    pub offline_alert: Option<bool>,
    pub geofence_alert: Option<bool>,
    pub device_health_alert: Option<bool>,
    pub lost_alert: Option<bool>,
    pub reservation_alert: Option<bool>,
    pub rental_alert: Option<bool>,
    pub rental_overdue_alert: Option<bool>,
    pub rental_contract_alert: Option<bool>,
    pub rental_dispatch_alert: Option<bool>,
    pub rental_receivable_alert: Option<bool>,
    pub signal_loss_alert: Option<bool>,
    pub online_alert: Option<bool>,
    pub sleep_alert: Option<bool>,
    pub wake_alert: Option<bool>,
    pub cycle_first_fix_alert: Option<bool>,
    pub low_batt_threshold_mv: Option<i32>,
    pub offline_minutes: Option<i32>,
    pub signal_loss_minutes: Option<i32>,
}

pub fn router() -> Router<AppState> {
    Router::new().route(
        "/notifications/settings",
        get(get_settings).patch(update_settings),
    )
}

const SELECT_COLS: &str = r#"
    user_id, motion_alert, low_batt_alert, offline_alert, geofence_alert,
    device_health_alert, lost_alert, reservation_alert, rental_alert, rental_overdue_alert,
    rental_contract_alert, rental_dispatch_alert, rental_receivable_alert,
    signal_loss_alert, online_alert, sleep_alert, wake_alert, cycle_first_fix_alert,
    low_batt_threshold_mv, offline_minutes, signal_loss_minutes,
    created_at, updated_at
"#;

/// GET /notifications/settings — 없으면 기본값으로 생성하여 반환 (idempotent).
async fn get_settings(
    State(state): State<AppState>,
    user: AuthUser,
) -> AppResult<Json<NotificationSettings>> {
    sqlx::query("INSERT INTO notification_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user.user_id)
        .execute(&state.db)
        .await?;

    let q = format!("SELECT {SELECT_COLS} FROM notification_settings WHERE user_id = $1");
    let row: NotificationSettings = sqlx::query_as(&q)
        .bind(user.user_id)
        .fetch_one(&state.db)
        .await?;
    Ok(Json(row))
}

/// PATCH /notifications/settings — 보낸 필드만 갱신.
async fn update_settings(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpdateSettings>,
) -> AppResult<Json<NotificationSettings>> {
    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO notification_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user.user_id)
        .execute(&mut *tx)
        .await?;
    let current: (i32,i32,i32) = sqlx::query_as("SELECT low_batt_threshold_mv,signal_loss_minutes,offline_minutes FROM notification_settings WHERE user_id=$1 FOR UPDATE")
        .bind(user.user_id).fetch_one(&mut *tx).await?;
    let battery = req.low_batt_threshold_mv.unwrap_or(current.0);
    let signal = req.signal_loss_minutes.unwrap_or(current.1);
    let offline = req.offline_minutes.unwrap_or(current.2);
    if !(3000..=4200).contains(&battery)
        || !(1..=30).contains(&signal)
        || !(5..=10080).contains(&offline)
        || signal >= offline
    {
        return Err(AppError::BadRequest("배터리 기준은 3000~4200mV, 수신 지연은 1~30분, 연결 확인은 5분~7일로 설정해 주세요. 연결 확인 시간은 수신 지연 시간보다 길어야 합니다.".into()));
    }

    sqlx::query(
        r#"UPDATE notification_settings
              SET motion_alert          = COALESCE($2,  motion_alert),
                  low_batt_alert        = COALESCE($3,  low_batt_alert),
                  offline_alert         = COALESCE($4,  offline_alert),
                  geofence_alert        = COALESCE($5,  geofence_alert),
                  device_health_alert   = COALESCE($6,  device_health_alert),
                  lost_alert            = COALESCE($7,  lost_alert),
                  signal_loss_alert     = COALESCE($8,  signal_loss_alert),
                  online_alert          = COALESCE($9,  online_alert),
                  sleep_alert           = COALESCE($10, sleep_alert),
                  wake_alert            = COALESCE($11, wake_alert),
                  cycle_first_fix_alert = COALESCE($12, cycle_first_fix_alert),
                  low_batt_threshold_mv = COALESCE($13, low_batt_threshold_mv),
                  offline_minutes       = COALESCE($14, offline_minutes),
                  signal_loss_minutes   = COALESCE($15, signal_loss_minutes),
                  reservation_alert     = COALESCE($16, reservation_alert),
                  rental_alert          = COALESCE($17, rental_alert),
                  rental_overdue_alert  = COALESCE($18, rental_overdue_alert),
                  rental_contract_alert = COALESCE($19, rental_contract_alert),
                  rental_dispatch_alert = COALESCE($20, rental_dispatch_alert),
                  rental_receivable_alert = COALESCE($21, rental_receivable_alert),
                  updated_at            = now()
            WHERE user_id = $1"#,
    )
    .bind(user.user_id)
    .bind(req.motion_alert)
    .bind(req.low_batt_alert)
    .bind(req.offline_alert)
    .bind(req.geofence_alert)
    .bind(req.device_health_alert)
    .bind(req.lost_alert)
    .bind(req.signal_loss_alert)
    .bind(req.online_alert)
    .bind(req.sleep_alert)
    .bind(req.wake_alert)
    .bind(req.cycle_first_fix_alert)
    .bind(req.low_batt_threshold_mv)
    .bind(req.offline_minutes)
    .bind(req.signal_loss_minutes)
    .bind(req.reservation_alert)
    .bind(req.rental_alert)
    .bind(req.rental_overdue_alert)
    .bind(req.rental_contract_alert)
    .bind(req.rental_dispatch_alert)
    .bind(req.rental_receivable_alert)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_settings(State(state), user).await
}
