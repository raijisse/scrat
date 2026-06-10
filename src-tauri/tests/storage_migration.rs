mod common;

use scrat_lib::storage;

/// Legacy JSON with two accounts carrying the old `category` field.
const OLD_JSON: &str = r##"{
    "accounts": [
        {"id":"a1","label":"Livret A","initial_balance":100.0,"target":200.0,"color":"#fff","category":"safe"},
        {"id":"a2","label":"Compte mystère","initial_balance":50.0,"target":100.0,"color":"#fff","category":"safe"}
    ],
    "entries": [],
    "objective_deadline": "2026-12-31"
}"##;

#[test]
fn test_load_data_migrates_with_backup() {
    let (dir, _env) = common::set_temp_data_dir("migrate");
    std::fs::create_dir_all(dir.join("regis")).unwrap();
    let data_path = dir.join("regis").join("data.json");
    std::fs::write(&data_path, OLD_JSON).unwrap();

    let data = storage::load_data("regis").unwrap();
    assert_eq!(data.accounts[0].envelope_type, storage::EnvelopeType::LivretA);
    assert!(data.accounts[1].needs_typing);

    // Backup of the pre-migration file exists and still holds the old schema.
    let bak = data_path.with_extension("pre-envelope.bak");
    assert!(bak.exists());
    let bak_content = std::fs::read_to_string(&bak).unwrap();
    assert!(bak_content.contains("\"category\""), "backup must preserve legacy field");

    // data.json was rewritten without the legacy field.
    assert!(!std::fs::read_to_string(&data_path).unwrap().contains("\"category\""));

    // Reload: idempotent, backup content is byte-for-byte identical.
    let bak_before = bak_content.clone();
    let again = storage::load_data("regis").unwrap();
    assert_eq!(again.accounts[0].envelope_type, storage::EnvelopeType::LivretA);
    let bak_after = std::fs::read_to_string(&bak).unwrap();
    assert_eq!(bak_before, bak_after, "backup must be untouched on reload");
}

#[test]
fn test_load_data_backup_failure_returns_pristine() {
    // Simulate a backup failure by creating a DIRECTORY where the backup file
    // should go. bak.exists() returns true for a dir, but fs::copy into a dir
    // path fails, so we need a different approach: make the parent dir read-only.
    //
    // Choice: refactored `persist_migration(bak_path, data) -> bool` with the
    // parent dir made unwritable. This is reliable on macOS/Linux and avoids
    // platform-specific flakiness from set_permissions readonly on the profile
    // dir (which would also break the data.json write check).
    //
    // Concretely: we make the profile dir read-only AFTER writing data.json but
    // BEFORE calling load_data, so fs::copy to produce the .bak fails.
    // KEY assertion: returned AppData still has legacy_category present (account
    // untyped) and data.json on disk is unchanged (no migration persisted).
    let (dir, _env) = common::set_temp_data_dir("bak-fail");
    let profile_dir = dir.join("regis");
    std::fs::create_dir_all(&profile_dir).unwrap();
    let data_path = profile_dir.join("data.json");
    std::fs::write(&data_path, OLD_JSON).unwrap();

    // Make the profile dir read-only so fs::copy(.bak) will fail.
    let mut perms = std::fs::metadata(&profile_dir).unwrap().permissions();
    #[allow(clippy::permissions_set_readonly_false)]
    {
        use std::os::unix::fs::PermissionsExt;
        perms.set_mode(0o555); // r-xr-xr-x — no write
    }
    std::fs::set_permissions(&profile_dir, perms).unwrap();

    let result = storage::load_data("regis");

    // Restore permissions so cleanup works.
    let mut perms2 = std::fs::metadata(&profile_dir).unwrap().permissions();
    {
        use std::os::unix::fs::PermissionsExt;
        perms2.set_mode(0o755);
    }
    std::fs::set_permissions(&profile_dir, perms2).unwrap();

    let data = result.unwrap();

    // The returned data must be PRISTINE (untyped): legacy_category still present.
    assert_eq!(
        data.accounts[0].legacy_category.as_deref(),
        Some("safe"),
        "on backup failure, returned data must be unmigrated (legacy_category present)"
    );
    assert_eq!(
        data.accounts[0].envelope_type,
        storage::EnvelopeType::Other,
        "on backup failure, envelope_type must remain Other (unmigrated)"
    );

    // data.json must be unchanged (no migration persisted).
    let on_disk = std::fs::read_to_string(&data_path).unwrap();
    assert!(
        on_disk.contains("\"category\""),
        "data.json must not be rewritten when backup fails"
    );

    // No .bak file should exist.
    let bak = data_path.with_extension("pre-envelope.bak");
    assert!(!bak.exists(), "no backup file should exist after failed backup");
}
