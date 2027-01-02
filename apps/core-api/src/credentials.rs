//! Kode kasir, token agent, dan pembatas percobaan.
//! Nilai asli langsung diubah menjadi hash. Tipe di sini sengaja tidak punya `Debug`,
//! supaya tidak bisa ikut tercetak di log.

use std::{
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use sha2::{Digest, Sha256};

pub const MAX_ACCESS_CODE_CHARS: usize = 200;
const MIN_ACCESS_CODE_CHARS: usize = 12;
const MIN_AGENT_TOKEN_CHARS: usize = 32;

/// Hash SHA-256 dari kode atau token.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct SecretHash([u8; 32]);

impl SecretHash {
    pub fn of(secret: &str) -> Self {
        Self(Sha256::digest(secret.as_bytes()).into())
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

/// Membatasi jumlah percobaan dalam satu jendela waktu. Berlaku global untuk satu
/// proses API dan kembali ke nol saat restart.
pub struct RateLimiter {
    max: u32,
    window: Duration,
    state: Mutex<(Instant, u32)>,
}

impl RateLimiter {
    pub fn new(max: u32, window: Duration) -> Self {
        Self {
            max,
            window,
            state: Mutex::new((Instant::now(), 0)),
        }
    }

    /// Menjalankan `attempt` jika batas belum tercapai. Hanya hasil `false` yang dihitung.
    /// Pemeriksaan dan hitungan memakai lock yang sama, jadi request bersamaan tidak lolos.
    /// `Err` berisi jumlah detik sampai boleh mencoba lagi.
    pub fn attempt(&self, now: Instant, attempt: impl FnOnce() -> bool) -> Result<bool, u64> {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        let (started, failures) = &mut *state;

        if now.duration_since(*started) >= self.window {
            *started = now;
            *failures = 0;
        }

        if *failures >= self.max {
            let left = self.window - now.duration_since(*started);
            return Err(left.as_secs() + 1);
        }

        let succeeded = attempt();
        if !succeeded {
            *failures += 1;
        }
        Ok(succeeded)
    }
}

pub struct AuthSettings {
    pub dev_enabled: bool,
    /// `None` berarti login kasir nonaktif (hanya mungkin di development).
    pub cashier_code: Option<SecretHash>,
    /// `None` berarti token agent nonaktif (hanya mungkin di development).
    pub agent_token: Option<SecretHash>,
    pub cashier_limiter: RateLimiter,
    pub guest_limiter: RateLimiter,
}

impl AuthSettings {
    /// Pesan error hanya menyebut nama variabel, tidak pernah nilainya.
    pub fn new(dev_enabled: bool, cashier_code: &str, agent_token: &str) -> Result<Self, String> {
        let cashier_code = cashier_code.trim();
        let agent_token = agent_token.trim();

        check_length(
            "CASHIER_ACCESS_CODE",
            cashier_code,
            MIN_ACCESS_CODE_CHARS,
            dev_enabled,
        )?;
        check_length(
            "AGENT_API_TOKEN",
            agent_token,
            MIN_AGENT_TOKEN_CHARS,
            dev_enabled,
        )?;

        if cashier_code.chars().count() > MAX_ACCESS_CODE_CHARS {
            return Err(format!(
                "CASHIER_ACCESS_CODE must be at most {MAX_ACCESS_CODE_CHARS} characters"
            ));
        }
        if !agent_token.chars().all(|c| c.is_ascii_graphic()) {
            return Err("AGENT_API_TOKEN must be ASCII without spaces".into());
        }
        if !cashier_code.is_empty() && cashier_code == agent_token {
            return Err("CASHIER_ACCESS_CODE and AGENT_API_TOKEN must be different".into());
        }

        let hash = |value: &str| (!value.is_empty()).then(|| SecretHash::of(value));
        Ok(Self {
            dev_enabled,
            cashier_code: hash(cashier_code),
            agent_token: hash(agent_token),
            cashier_limiter: RateLimiter::new(10, Duration::from_secs(5 * 60)),
            guest_limiter: RateLimiter::new(30, Duration::from_secs(60)),
        })
    }
}

fn check_length(name: &str, value: &str, min: usize, optional: bool) -> Result<(), String> {
    if value.is_empty() {
        return if optional {
            Ok(())
        } else {
            Err(format!("{name} is required unless APP_ENV=development"))
        };
    }
    if value.chars().count() < min {
        return Err(format!("{name} must be at least {min} characters"));
    }
    Ok(())
}
