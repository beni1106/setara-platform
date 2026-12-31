//! Idempotency untuk request yang mengubah data.
//! Key diklaim di dalam transaksi yang sama dengan perubahannya, sehingga request
//! kembar yang datang bersamaan akan menunggu, lalu menerima respons yang sama.
//! Jika transaksi gagal, klaim ikut di-rollback.

use axum::http::{HeaderMap, StatusCode};
use serde::Serialize;
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::errors::ApiError;

pub fn key_from(headers: &HeaderMap) -> Result<String, ApiError> {
    headers
        .get("idempotency-key")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|key| !key.is_empty() && key.len() <= 255)
        .map(str::to_owned)
        .ok_or(ApiError::BadRequest(
            "Header Idempotency-Key is required (max 255 characters)",
        ))
}

pub struct Claim<'a> {
    pub actor_id: Uuid,
    pub operation: &'a str,
    pub key: &'a str,
}

impl Claim<'_> {
    /// `Some(body)` berarti request ini sudah pernah berhasil diproses.
    pub async fn begin<T: Serialize>(
        &self,
        conn: &mut PgConnection,
        request: &T,
    ) -> Result<Option<Value>, ApiError> {
        let request = serde_json::to_value(request).map_err(ApiError::internal)?;

        sqlx::query(
            "DELETE FROM idempotency_keys
             WHERE actor_user_id = $1 AND operation = $2 AND idempotency_key = $3
               AND expires_at <= NOW()",
        )
        .bind(self.actor_id)
        .bind(self.operation)
        .bind(self.key)
        .execute(&mut *conn)
        .await?;

        let inserted = sqlx::query(
            "INSERT INTO idempotency_keys
                 (actor_user_id, operation, idempotency_key, request_hash, expires_at)
             VALUES ($1, $2, $3,
                     encode(sha256(convert_to($4::jsonb::text, 'UTF8')), 'hex'),
                     NOW() + INTERVAL '24 hours')
             ON CONFLICT (actor_user_id, operation, idempotency_key) DO NOTHING",
        )
        .bind(self.actor_id)
        .bind(self.operation)
        .bind(self.key)
        .bind(&request)
        .execute(&mut *conn)
        .await?;

        if inserted.rows_affected() == 1 {
            return Ok(None);
        }

        let (same_request, body): (bool, Option<Value>) = sqlx::query_as(
            "SELECT request_hash = encode(sha256(convert_to($4::jsonb::text, 'UTF8')), 'hex'),
                    response_body
             FROM idempotency_keys
             WHERE actor_user_id = $1 AND operation = $2 AND idempotency_key = $3",
        )
        .bind(self.actor_id)
        .bind(self.operation)
        .bind(self.key)
        .bind(&request)
        .fetch_one(&mut *conn)
        .await?;

        if !same_request {
            return Err(ApiError::IdempotencyKeyReused);
        }

        body.map(Some)
            .ok_or_else(|| ApiError::internal("idempotency record without response"))
    }

    pub async fn complete(
        &self,
        conn: &mut PgConnection,
        resource_id: Uuid,
        status: StatusCode,
        body: &Value,
    ) -> Result<(), ApiError> {
        sqlx::query(
            "UPDATE idempotency_keys
             SET response_status = $6, response_body = $4, resource_id = $5
             WHERE actor_user_id = $1 AND operation = $2 AND idempotency_key = $3",
        )
        .bind(self.actor_id)
        .bind(self.operation)
        .bind(self.key)
        .bind(body)
        .bind(resource_id)
        .bind(status.as_u16() as i16)
        .execute(conn)
        .await?;

        Ok(())
    }
}
