//! Vehicle reservations do not depend on a current SIM connection.
use crate::{
    auth::{fleet::FleetScope, AuthUser},
    error::{AppError, AppResult},
    state::AppState,
};
use axum::{
    extract::{Path, Query, State},
    routing::{get, post, put},
    Extension, Json, Router,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::Value;
mod review;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/corporate/vehicle-reservations", get(list).post(create))
        .route(
            "/corporate/reservation-policy",
            get(review::policy).put(review::set_policy),
        )
        .route(
            "/corporate/vehicle-reservations/:id/review",
            post(review::decide),
        )
        .route(
            "/corporate/vehicle-reservations/:id/history",
            get(review::history),
        )
        .route(
            "/corporate/vehicle-reservations/:id",
            put(update).delete(cancel),
        )
}
#[derive(Deserialize)]
struct Filter {
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
    vehicle_id: Option<i64>,
    status: Option<String>,
}
#[derive(Deserialize)]
struct Input {
    vehicle_id: i64,
    driver_staff_id: Option<i64>,
    starts_at: DateTime<Utc>,
    ends_at: DateTime<Utc>,
    purpose: Option<String>,
    #[serde(default, deserialize_with = "super::fleet_trip_purposes::read_link")]
    company_purpose_id: Option<Option<i64>>,
    report_purpose: Option<String>,
    note: Option<String>,
    /// Absent keeps the saved address (older clients); null or blank clears it.
    #[serde(default, deserialize_with = "present_text")]
    destination_address: Option<Option<String>>,
    status: Option<String>,
    updated_at: Option<DateTime<Utc>>,
}
fn present_text<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}
/// Trim the address, store blanks as NULL and refuse more than 200 characters.
fn destination_address(value: Option<Option<String>>) -> AppResult<Option<Option<String>>> {
    let Some(value) = value else { return Ok(None) };
    let value = value.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
    if value.as_ref().is_some_and(|s| s.chars().count() > 200) {
        return Err(AppError::BadRequest(
            "목적지 주소는 200자 이내로 입력해 주세요.".into(),
        ));
    }
    Ok(Some(value))
}
const ROW:&str="SELECT to_jsonb(r)||jsonb_build_object('vehicle_name',v.name,'license_plate',v.license_plate,'driver_name',COALESCE(r.driver_name_snapshot,s.name),'vehicle_id',r.fleet_vehicle_id,'company_purpose_name',p.name) FROM vehicle_reservations r JOIN fleet_vehicles v ON v.id=r.fleet_vehicle_id AND v.owner_id=r.user_id LEFT JOIN staff s ON s.id=r.driver_staff_id AND s.user_id=r.user_id LEFT JOIN fleet_trip_purposes p ON p.id=r.company_purpose_id AND p.owner_id=r.user_id";
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<Filter>,
    scope: Option<Extension<FleetScope>>,
) -> AppResult<Json<Vec<Value>>> {
    let from = q.from.unwrap_or(Utc::now() - chrono::Duration::days(7));
    let to = q.to.unwrap_or(Utc::now() + chrono::Duration::days(31));
    if to <= from || to - from > chrono::Duration::days(366) {
        return Err(AppError::BadRequest(
            "조회 기간을 1년 이내로 선택해 주세요.".into(),
        ));
    }
    let statuses = q
        .status
        .map(|s| s.split(',').map(str::to_owned).collect::<Vec<_>>());
    let mut rows: Vec<Value>=sqlx::query_scalar(&format!("{ROW} WHERE r.user_id=$1 AND r.starts_at<$3 AND r.ends_at>$2 AND ($4::bigint IS NULL OR r.fleet_vehicle_id=$4) AND ($5::text[] IS NULL OR r.status=ANY($5)) ORDER BY r.starts_at DESC,r.id DESC"))
        .bind(user.user_id).bind(from).bind(to).bind(q.vehicle_id).bind(statuses).fetch_all(&state.db).await?;
    for r in &mut rows {
        let can_review = review::can_review(scope.as_ref().map(|s| &s.0), r);
        let can_edit = scope
            .as_ref()
            .is_none_or(|s| s.manager() || r["driver_staff_id"].as_i64() == s.staff);
        r["can_edit"] = serde_json::json!(can_edit);
        r["can_review"] = serde_json::json!(can_review);
    }
    Ok(Json(rows))
}
async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    scope: Option<Extension<crate::auth::fleet::FleetScope>>,
    Json(input): Json<Input>,
) -> AppResult<Json<Value>> {
    save(&state, user.user_id, None, input, scope.map(|s| s.0))
        .await
        .map(Json)
}
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<i64>,
    scope: Option<Extension<crate::auth::fleet::FleetScope>>,
    Json(input): Json<Input>,
) -> AppResult<Json<Value>> {
    save(&state, user.user_id, Some(id), input, scope.map(|s| s.0))
        .await
        .map(Json)
}
async fn save(
    state: &AppState,
    owner: i64,
    id: Option<i64>,
    mut input: Input,
    scope: Option<crate::auth::fleet::FleetScope>,
) -> AppResult<Value> {
    input.destination_address = destination_address(input.destination_address.take())?;
    if input.ends_at <= input.starts_at
        || input.ends_at - input.starts_at > chrono::Duration::days(366)
    {
        return Err(AppError::BadRequest(
            "종료 시간을 시작 시간 이후로 선택해 주세요. 최대 1년까지 예약할 수 있습니다.".into(),
        ));
    }
    if input
        .purpose
        .as_ref()
        .is_some_and(|s| s.chars().count() > 500)
        || input
            .note
            .as_ref()
            .is_some_and(|s| s.chars().count() > 2000)
    {
        return Err(AppError::BadRequest("목적 또는 메모가 너무 깁니다.".into()));
    }
    if input
        .report_purpose
        .as_deref()
        .is_some_and(|v| !matches!(v, "commute" | "business" | "other"))
    {
        return Err(AppError::BadRequest("운행 용무를 확인해 주세요.".into()));
    }
    let mut status = input.status.clone().unwrap_or_else(|| "planned".into());
    if ![
        "pending",
        "planned",
        "in_progress",
        "completed",
        "cancelled",
    ]
    .contains(&status.as_str())
    {
        return Err(AppError::BadRequest("잘못된 예약 상태입니다.".into()));
    }
    let mut tx = state.db.begin().await?;
    // Serialize modifications for this owner's reservations (including moves
    // between vehicles) so reversed lock orders cannot double-book or deadlock.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("fleet-reservations:{owner}"))
        .execute(&mut *tx)
        .await?;
    let before: Option<Value> = if let Some(id) = id {
        Some(sqlx::query_scalar("SELECT to_jsonb(r) FROM vehicle_reservations r WHERE id=$1 AND user_id=$2 AND fleet_vehicle_id IS NOT NULL FOR UPDATE").bind(id).bind(owner).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?)
    } else {
        None
    };
    if let Some(ref scope) = scope {
        scope.vehicle(input.vehicle_id)?;
        if !scope.manager() && input.driver_staff_id != scope.staff {
            return Err(AppError::Forbidden);
        }
        if let Some(ref before) = before {
            scope.vehicle(
                before["fleet_vehicle_id"]
                    .as_i64()
                    .ok_or(AppError::NotFound)?,
            )?;
            if !scope.manager() && before["driver_staff_id"].as_i64() != scope.staff {
                return Err(AppError::Forbidden);
            }
        }
    }
    let actor = scope.as_ref().map_or(owner, |s| s.actor);
    let previous_purpose = before
        .as_ref()
        .and_then(|row| row["company_purpose_id"].as_i64());
    let company_purpose_id = input.company_purpose_id.unwrap_or(previous_purpose);
    super::fleet_trip_purposes::validate_link(&mut tx, owner, company_purpose_id, previous_purpose)
        .await?;
    let guarded = before
        .as_ref()
        .is_some_and(|row| row["approval_required"] == true);
    if let Some(row) = before.as_ref() {
        if guarded || input.updated_at.is_some() {
            review::check_version(row, input.updated_at)?;
        }
        if guarded {
            status = review::edited_status(row, &input, &status)?.to_owned();
        }
    }
    if status == "pending" && !guarded {
        return Err(AppError::BadRequest(
            "승인 대기는 회사 예약 정책에 따라 적용됩니다.".into(),
        ));
    }
    let enabled: bool = sqlx::query_scalar(
        "SELECT enabled FROM fleet_vehicles WHERE id=$1 AND owner_id=$2 FOR SHARE",
    )
    .bind(input.vehicle_id)
    .bind(owner)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if !enabled
        && (id.is_none() || ["pending", "planned", "in_progress"].contains(&status.as_str()))
    {
        return Err(AppError::BadRequest(
            "사용 정지 차량은 예약할 수 없습니다.".into(),
        ));
    }
    super::fleet_team::driver_allowed(&mut tx, owner, input.driver_staff_id, input.vehicle_id)
        .await?;
    if let Some(staff) = input.driver_staff_id {
        let valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM staff WHERE id=$1 AND user_id=$2 AND active)",
        )
        .bind(staff)
        .bind(owner)
        .fetch_one(&mut *tx)
        .await?;
        if !valid {
            return Err(AppError::BadRequest(
                "현재 계정의 활성 사용자를 선택해 주세요.".into(),
            ));
        }
    }
    if ["pending", "planned", "in_progress"].contains(&status.as_str()) {
        let overlap:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM vehicle_reservations WHERE fleet_vehicle_id=$1 AND status IN ('pending','planned','in_progress') AND starts_at<$3 AND ends_at>$2 AND ($4::bigint IS NULL OR id<>$4))")
            .bind(input.vehicle_id).bind(input.starts_at).bind(input.ends_at).bind(id).fetch_one(&mut *tx).await?;
        if overlap {
            return Err(AppError::Conflict(
                "이용 시간이 겹치는 예약이 있습니다.".into(),
            ));
        }
    }
    let address = input.destination_address.clone().unwrap_or_else(|| {
        before
            .as_ref()
            .and_then(|row| row["destination_address"].as_str().map(str::to_owned))
    });
    let saved: i64 = if let Some(id) = id {
        sqlx::query_scalar("UPDATE vehicle_reservations SET fleet_vehicle_id=$3,device_id=NULL,driver_staff_id=$4,starts_at=$5,ends_at=$6,purpose=$7,note=$8,status=$9,report_purpose=$10,company_purpose_id=$11,destination_address=$12,alerted_at=CASE WHEN starts_at IS DISTINCT FROM $5 OR fleet_vehicle_id IS DISTINCT FROM $3 THEN NULL ELSE alerted_at END,ended_alerted_at=CASE WHEN ends_at IS DISTINCT FROM $6 OR fleet_vehicle_id IS DISTINCT FROM $3 THEN NULL ELSE ended_alerted_at END,updated_at=clock_timestamp() WHERE id=$1 AND user_id=$2 RETURNING id")
            .bind(id).bind(owner).bind(input.vehicle_id).bind(input.driver_staff_id).bind(input.starts_at).bind(input.ends_at).bind(input.purpose).bind(input.note).bind(status).bind(input.report_purpose).bind(company_purpose_id).bind(&address).fetch_one(&mut *tx).await.map_err(booking_error)?
    } else {
        sqlx::query_scalar("INSERT INTO vehicle_reservations(user_id,fleet_vehicle_id,driver_staff_id,starts_at,ends_at,purpose,note,status,report_purpose,submitted_by,company_purpose_id,destination_address) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id")
            .bind(owner).bind(input.vehicle_id).bind(input.driver_staff_id).bind(input.starts_at).bind(input.ends_at).bind(input.purpose).bind(input.note).bind(status).bind(input.report_purpose).bind(actor).bind(company_purpose_id).bind(&address).fetch_one(&mut *tx).await.map_err(booking_error)?
    };
    let mut row: Value = sqlx::query_scalar(&format!("{ROW} WHERE r.id=$1 AND r.user_id=$2"))
        .bind(saved)
        .bind(owner)
        .fetch_one(&mut *tx)
        .await?;
    if id.is_some() && row["approval_required"] == true {
        review::audit(
            &mut tx,
            owner,
            actor,
            saved,
            "reservation_change",
            (
                before.as_ref().and_then(|r| r["status"].as_str()),
                row["status"].as_str().unwrap_or("pending"),
            ),
            "",
        )
        .await?;
        if row["status"] == "pending" {
            sqlx::query("UPDATE vehicle_reservations SET submitted_by=$2 WHERE id=$1")
                .bind(saved)
                .bind(actor)
                .execute(&mut *tx)
                .await?;
            row["submitted_by"] = serde_json::json!(actor);
        }
    }
    row["can_review"] = serde_json::json!(review::can_review(scope.as_ref(), &row));
    sqlx::query("INSERT INTO fleet_vehicle_audit(owner_id,vehicle_id,action,before_value,after_value) VALUES($1,$2,'reservation',$3::jsonb - 'destination_address',$4::jsonb - 'destination_address' - 'company_purpose_name')").bind(owner).bind(input.vehicle_id).bind(before).bind(&row).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(row)
}
#[derive(Deserialize)]
struct CancelVersion {
    updated_at: Option<DateTime<Utc>>,
}
async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<i64>,
    Query(version): Query<CancelVersion>,
    scope: Option<Extension<crate::auth::fleet::FleetScope>>,
) -> AppResult<Json<Value>> {
    // Retain the old booking and its audit instead of physically deleting it.
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("fleet-reservations:{}", user.user_id))
        .execute(&mut *tx)
        .await?;
    let before:Value=sqlx::query_scalar("SELECT to_jsonb(r) FROM vehicle_reservations r WHERE id=$1 AND user_id=$2 AND fleet_vehicle_id IS NOT NULL FOR UPDATE").bind(id).bind(user.user_id).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?;
    if let Some(Extension(ref scope)) = scope {
        scope.vehicle(
            before["fleet_vehicle_id"]
                .as_i64()
                .ok_or(AppError::NotFound)?,
        )?;
        if !scope.manager() && before["driver_staff_id"].as_i64() != scope.staff {
            return Err(AppError::Forbidden);
        }
    }
    if before["status"] == "cancelled" {
        return Ok(Json(serde_json::json!({"ok":true})));
    }
    if before["approval_required"] == true {
        review::check_version(&before, version.updated_at)?;
        if before["status"] == "rejected" || before["status"] == "completed" {
            return Err(AppError::Conflict("이미 종료된 예약입니다.".into()));
        }
        review::audit(
            &mut tx,
            user.user_id,
            scope.as_ref().map_or(user.user_id, |s| s.actor),
            id,
            "reservation_change",
            (before["status"].as_str(), "cancelled"),
            "",
        )
        .await?;
    }
    sqlx::query("UPDATE vehicle_reservations SET status='cancelled',updated_at=clock_timestamp() WHERE id=$1").bind(id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO fleet_vehicle_audit(owner_id,vehicle_id,action,before_value,after_value) VALUES($1,$2,'reservation_cancel',$3::jsonb - 'destination_address',jsonb_build_object('reservation_id',$4::bigint))")
        .bind(user.user_id).bind(before["fleet_vehicle_id"].as_i64().unwrap()).bind(before).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"ok":true})))
}

pub(super) fn booking_error(e: sqlx::Error) -> AppError {
    if e.as_database_error().and_then(|e| e.code()).as_deref() == Some("23P01") {
        AppError::Conflict("이용 시간이 겹치는 예약이 있습니다.".into())
    } else {
        AppError::Database(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn input(extra: Value) -> Input {
        let mut body = json!({"vehicle_id":1,"starts_at":"2026-11-20T00:00:00Z","ends_at":"2026-11-20T01:00:00Z"});
        body.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        serde_json::from_value(body).unwrap()
    }
    #[test]
    fn absent_address_keeps_and_null_or_blank_clears() {
        assert_eq!(
            destination_address(input(json!({})).destination_address).unwrap(),
            None
        );
        assert_eq!(
            destination_address(input(json!({"destination_address":null})).destination_address)
                .unwrap(),
            Some(None)
        );
        assert_eq!(
            destination_address(input(json!({"destination_address":"   "})).destination_address)
                .unwrap(),
            Some(None)
        );
        assert_eq!(
            destination_address(
                input(json!({"destination_address":"  서울특별시 강남구 테헤란로 123 "}))
                    .destination_address
            )
            .unwrap(),
            Some(Some("서울특별시 강남구 테헤란로 123".into()))
        );
    }
    #[test]
    fn address_is_limited_to_200_characters() {
        assert!(destination_address(Some(Some("가".repeat(200)))).is_ok());
        assert!(matches!(
            destination_address(Some(Some("가".repeat(201)))),
            Err(AppError::BadRequest(_))
        ));
    }
    #[test]
    fn changed_address_needs_another_review_but_absent_address_does_not() {
        let row = json!({"fleet_vehicle_id":1,"starts_at":"2026-11-20T00:00:00Z","ends_at":"2026-11-20T01:00:00Z","status":"planned","destination_address":"서울"});
        assert_eq!(
            review::edited_status(&row, &input(json!({})), "planned").unwrap(),
            "planned"
        );
        assert_eq!(
            review::edited_status(
                &row,
                &input(json!({"destination_address":"서울"})),
                "planned"
            )
            .unwrap(),
            "planned"
        );
        assert_eq!(
            review::edited_status(
                &row,
                &input(json!({"destination_address":"부산"})),
                "planned"
            )
            .unwrap(),
            "pending"
        );
    }
}
