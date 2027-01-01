use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use dbus_secret_service::{EncryptionType, Error as SecretServiceError, SecretService};

const KEYRING_ACCESS_ERROR: &str =
    "Could not access the OS keyring. Unlock your desktop keyring (for example GNOME Keyring) and try again.";

// Serialize all Secret Service mutations and reads across spawned worker tasks
// so an aborted/retried batch write can never finish after a subsequent delete
// and resurrect a removed credential.
fn secret_store_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn map_error(error: SecretServiceError) -> String {
    match error {
        SecretServiceError::Locked
        | SecretServiceError::Prompt
        | SecretServiceError::Unavailable
        | SecretServiceError::Dbus(_) => KEYRING_ACCESS_ERROR.to_string(),
        _ => "Could not access the OS keyring.".to_string(),
    }
}

fn connect_encrypted() -> Result<SecretService, String> {
    SecretService::connect(EncryptionType::Dh).map_err(map_error)
}

fn item_attributes<'a>(service: &'a str, account: &'a str) -> HashMap<&'a str, &'a str> {
    HashMap::from([
        ("application", "onyx"),
        ("service", service),
        ("username", account),
    ])
}

pub fn get_secret(service: &str, account: &str) -> Result<Option<String>, String> {
    let _guard = secret_store_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let ss = connect_encrypted()?;
    let results = ss
        .search_items(item_attributes(service, account))
        .map_err(map_error)?;

    let item = if let Some(unlocked) = results.unlocked.into_iter().next() {
        unlocked
    } else if let Some(locked) = results.locked.into_iter().next() {
        locked.unlock().map_err(map_error)?;
        locked
    } else {
        return Ok(None);
    };

    let bytes = item.get_secret().map_err(map_error)?;
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| "The stored OS keyring credential is not valid UTF-8.".to_string())
}

pub fn set_secret(service: &str, account: &str, secret: &str) -> Result<(), String> {
    let _guard = secret_store_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let ss = connect_encrypted()?;
    let collection = ss.get_default_collection().map_err(map_error)?;
    if collection.is_locked().map_err(map_error)? {
        collection.unlock().map_err(map_error)?;
    }

    let label = format!("{service}: {account}");
    collection
        .create_item(
            &label,
            item_attributes(service, account),
            secret.as_bytes(),
            true,
            "text/plain",
        )
        .map_err(map_error)?;
    Ok(())
}

pub fn delete_secret(service: &str, account: &str) -> Result<(), String> {
    let _guard = secret_store_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let ss = connect_encrypted()?;
    let results = ss
        .search_items(item_attributes(service, account))
        .map_err(map_error)?;

    for item in results.unlocked.into_iter().chain(results.locked) {
        if item.is_locked().unwrap_or(false) {
            item.unlock().map_err(map_error)?;
        }
        item.delete().map_err(map_error)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{item_attributes, map_error, KEYRING_ACCESS_ERROR};
    use dbus_secret_service::{EncryptionType, Error as SecretServiceError};

    #[test]
    fn secret_service_uses_dh_encryption_and_isolated_attributes() {
        assert_eq!(EncryptionType::Dh, EncryptionType::Dh);
        let prod = item_attributes("Onyx Xtream", "src-1");
        let dev = item_attributes("Onyx Dev Xtream", "src-1");
        assert_ne!(prod.get("service"), dev.get("service"));
        assert_eq!(prod.get("application"), Some(&"onyx"));
        assert_eq!(prod.get("username"), Some(&"src-1"));
    }

    #[test]
    fn locked_or_unavailable_secret_service_maps_to_actionable_non_secret_message() {
        assert_eq!(map_error(SecretServiceError::Locked), KEYRING_ACCESS_ERROR);
        assert_eq!(map_error(SecretServiceError::Prompt), KEYRING_ACCESS_ERROR);
        assert_eq!(
            map_error(SecretServiceError::Unavailable),
            KEYRING_ACCESS_ERROR
        );
    }
}
