use std::{
    env::{self, VarError},
    path::Path,
};

use crate::credentials::AuthSettings;

pub struct AppConfig {
    pub database_host: String,
    pub database_port: u16,
    pub database_user: String,
    pub database_password: String,
    pub database_name: String,
    pub app_host: String,
    pub app_port: u16,
    pub cors_allowed_origin: String,
    pub auth: AuthSettings,
}

/// Error bawaan `env::var` memuat nilainya jika bukan Unicode, jadi tidak diteruskan.
fn secret_from_env(name: &str) -> Result<String, String> {
    match env::var(name) {
        Ok(value) => Ok(value),
        Err(VarError::NotPresent) => Ok(String::new()),
        Err(VarError::NotUnicode(_)) => Err(format!("{name} is not valid Unicode")),
    }
}

impl AppConfig {
    pub fn load() -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let env_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.env");

        // Di container variabel datang dari environment, tanpa file .env.
        if env_path.exists() {
            // Error parsing dari dotenvy memuat isi barisnya, jadi tidak diteruskan.
            dotenvy::from_path(&env_path).map_err(|error| match error {
                dotenvy::Error::LineParse(..) => "A line in .env has an invalid format".to_owned(),
                other => format!("Could not read .env: {other}"),
            })?;
        }

        Ok(Self {
            database_host: env::var("POSTGRES_HOST")?,
            database_port: env::var("POSTGRES_PORT")?.parse()?,
            database_user: env::var("POSTGRES_USER")?,
            database_password: env::var("POSTGRES_PASSWORD")?,
            database_name: env::var("POSTGRES_DB")?,

            app_host: env::var("APP_HOST").unwrap_or_else(|_| "127.0.0.1".into()),

            app_port: env::var("APP_PORT")
                .unwrap_or_else(|_| "8081".into())
                .parse()?,

            cors_allowed_origin: env::var("CORS_ALLOWED_ORIGIN")
                .unwrap_or_else(|_| "http://localhost:3000".into()),

            auth: AuthSettings::new(
                env::var("APP_ENV").is_ok_and(|value| value == "development"),
                &secret_from_env("CASHIER_ACCESS_CODE")?,
                &secret_from_env("AGENT_API_TOKEN")?,
            )?,
        })
    }
}
