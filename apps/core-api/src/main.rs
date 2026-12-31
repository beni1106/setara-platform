mod auth;
mod config;
mod database;
mod dto;
mod errors;
mod handlers;
mod idempotency;
mod openapi;
mod routes;
mod state;

#[cfg(test)]
mod tests;

use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

use config::AppConfig;
use state::AppState;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // Load application configuration.
    let config = AppConfig::load()?;

    // Initialize structured application logging.
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .with_target(false)
        .try_init()?;

    tracing::info!("Starting SETARA Core API");

    // Connect to PostgreSQL.
    let db_pool = database::connect(&config).await?;

    tracing::info!("PostgreSQL connection successful");

    // Apply pending database migrations.
    database::migrate(&db_pool).await?;

    tracing::info!("Database migrations applied successfully");

    // Initialize shared application state.
    let app_state = AppState {
        db: db_pool,
        dev_auth_enabled: config.dev_auth_enabled,
    };

    // Initialize application routes and middleware.
    let app = routes::create_router(app_state, &config.cors_allowed_origin)?;

    // Start HTTP server.
    let address = format!("{}:{}", config.app_host, config.app_port);

    let listener = TcpListener::bind(&address).await?;

    tracing::info!(
        address = %address,
        "SETARA Core API is running"
    );

    axum::serve(listener, app).await?;

    Ok(())
}
