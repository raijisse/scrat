//! Persistance de Scrat, derrière une frontière unique :
//! - `model` : structures sérialisées, format, migrations en mémoire, validations ;
//! - `store` : trait `Store` (lectures + écriture tout ou rien) et unité de travail `Uow` ;
//! - `ops` : écritures métier, écrites une fois pour tous les backends ;
//! - `json` : backend JSON (dossier `SCRAT_DATA_DIR`), seul à toucher au disque.
//!
//! Le reste du code reçoit un `&dyn Store` (via `AppCtx` côté serveur) : il ne
//! lit aucune variable d'environnement et n'ouvre aucun fichier de données.

pub mod json;
pub mod model;
pub mod ops;
pub mod store;

pub use json::{resolve_data_dir, JsonStore};
pub use model::*;
pub use store::{write_with, Backend, Changes, Store, TrashMove, Uow};
