//! Renommer / supprimer un profil. Le nom affiché change, jamais l'id ;
//! la suppression déplace le dossier dans une corbeille datée (rien n'est effacé)
//! et refuse de supprimer le dernier profil.

mod common;

use scrat_lib::storage::{self, EnvelopeType, Profile, StorageError};

fn profile(id: &str, name: &str) -> Profile {
    Profile { id: id.into(), name: name.into(), color: "#7c3aed".into(), birth_year: None }
}

#[test]
fn rename_changes_display_name_only() {
    let t = common::TestEnv::new("profiles-rename");
    let dir = t.data_dir();
    storage::ops::add_profile(t.store(), profile("alice", "Alice")).unwrap();
    storage::ops::add_account(t.store(), "alice", "Livret A".into(), EnvelopeType::LivretA, 100.0, 0.0, None, None).unwrap();
    let data_before = std::fs::read(dir.join("alice").join("data.json")).unwrap();

    let renamed = storage::ops::rename_profile(t.store(), "alice", "  Alice M.  ").unwrap();
    assert_eq!(renamed.id, "alice", "l'id ne change jamais");
    assert_eq!(renamed.name, "Alice M.", "nom nettoyé");

    let profiles = t.store().profiles().unwrap();
    assert_eq!(profiles.len(), 1);
    assert_eq!((profiles[0].id.as_str(), profiles[0].name.as_str()), ("alice", "Alice M."));
    assert_eq!(std::fs::read(dir.join("alice").join("data.json")).unwrap(), data_before, "données intactes");
}

#[test]
fn rename_rejects_unknown_profile_and_empty_name() {
    let t = common::TestEnv::new("profiles-rename-errors");
    storage::ops::add_profile(t.store(), profile("alice", "Alice")).unwrap();
    assert!(matches!(storage::ops::rename_profile(t.store(), "bob", "Bob"), Err(StorageError::NotFound(_))));
    assert!(matches!(storage::ops::rename_profile(t.store(), "alice", "   "), Err(StorageError::Invalid(_))));
    assert!(matches!(storage::ops::rename_profile(t.store(), "../x", "X"), Err(StorageError::InvalidProfile(_))));
    assert_eq!(t.store().profiles().unwrap()[0].name, "Alice");
}

#[test]
fn delete_moves_profile_folder_to_dated_trash() {
    let t = common::TestEnv::new("profiles-delete");
    let dir = t.data_dir();
    storage::ops::add_profile(t.store(), profile("alice", "Alice")).unwrap();
    storage::ops::add_profile(t.store(), profile("bob", "Bob")).unwrap();
    storage::ops::add_account(t.store(), "bob", "PEA".into(), EnvelopeType::Pea, 5000.0, 0.0, None, None).unwrap();
    storage::ops::add_account(t.store(), "alice", "Livret A".into(), EnvelopeType::LivretA, 100.0, 0.0, None, None).unwrap();
    let bob_data = std::fs::read(dir.join("bob").join("data.json")).unwrap();
    let alice_data = std::fs::read(dir.join("alice").join("data.json")).unwrap();

    let trashed = storage::ops::delete_profile(t.store(), "bob").unwrap();

    let ids: Vec<_> = t.store().profiles().unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(ids, ["alice"]);
    assert!(!dir.join("bob").exists(), "le dossier a quitté la liste active");
    let trash_path = dir.join(&trashed);
    assert!(trashed.starts_with("_trash/"), "corbeille dans le data dir : {trashed}");
    assert!(trashed.ends_with("-bob"), "corbeille datée et nommée : {trashed}");
    assert_eq!(std::fs::read(trash_path.join("data.json")).unwrap(), bob_data, "rien n'est effacé");
    let kept: Profile = serde_json::from_str(&std::fs::read_to_string(trash_path.join("profile.json")).unwrap()).unwrap();
    assert_eq!(kept.name, "Bob", "le nom est gardé pour une restauration à la main");
    assert_eq!(std::fs::read(dir.join("alice").join("data.json")).unwrap(), alice_data, "l'autre profil est intact");
}

#[test]
fn delete_refuses_last_profile_and_unknown_profile() {
    let t = common::TestEnv::new("profiles-delete-last");
    let dir = t.data_dir();
    storage::ops::add_profile(t.store(), profile("alice", "Alice")).unwrap();
    storage::ops::add_account(t.store(), "alice", "Livret A".into(), EnvelopeType::LivretA, 100.0, 0.0, None, None).unwrap();

    let err = storage::ops::delete_profile(t.store(), "alice").expect_err("le dernier profil ne se supprime pas");
    assert!(matches!(err, StorageError::Conflict(_)));
    assert!(err.to_string().contains("dernier profil"));
    assert!(dir.join("alice").join("data.json").exists());
    assert_eq!(t.store().profiles().unwrap().len(), 1);
    assert!(!dir.join("_trash").exists());

    assert!(matches!(storage::ops::delete_profile(t.store(), "bob"), Err(StorageError::NotFound(_))));
    assert!(matches!(storage::ops::delete_profile(t.store(), "../alice"), Err(StorageError::InvalidProfile(_))));
}
