use std::{env, path::Path};

pub struct AppConfig {
    pub database_host: String,
    pub database_port: u16,
    pub database_user: String,
    pub database_password: String,
    pub database_name: String,
    pub app_host: String,
    pub app_port: u16,
    pub cors_allowed_origin: String,
    pub dev_auth_enabled: bool,
}

impl AppConfig {
    pub fn load() -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let env_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.env");

        // Di container variabel datang dari environment, tanpa file .env.
        if env_path.exists() {
            dotenvy::from_path(&env_path)?;
        }

        Ok(Self {
            database_host: env::var("POSTGRES_HOST")?,
            database_port: env::var("POSTGRES_PORT")?.parse()?,
            database_user: env::var("POSTGRES_USER")?,
            database_password: env::var("POSTGRES_PASSWORD")?,
            database_name: env::var("POSTGRES_DB")?,

            app_host: env::var("APP_HOST").unwrap_or_else(|_| "127.0.0.1".into()),

            app_port: env::var("APP_PORT")
                .unwrap_or_else(|_| "8080".into())
                .parse()?,

            cors_allowed_origin: env::var("CORS_ALLOWED_ORIGIN")
                .unwrap_or_else(|_| "http://localhost:3000".into()),

            dev_auth_enabled: env::var("APP_ENV").is_ok_and(|value| value == "development"),
        })
    }
}
