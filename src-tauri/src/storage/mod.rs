//! Persistance de Scrat, derrière une frontière unique :
//! - `model` : structures sérialisées, format, migrations en mémoire, validations ;
//! - `store` : trait `Store` (lectures + écriture tout ou rien) et unité de travail `Uow` ;
//! - `ops` : écritures métier, écrites une fois pour tous les backends ;
//! - `operations` : opérations atomiques (un geste = une écriture, soldes
//!   calculés au moment d'écrire, annulables) ;
//! - `loan_ops` : prêts, corrections du restant dû et périodes d'assurance
//!   (bien commun : une copie par profil, sous le même id) ;
//! - `plan_ops` : versements programmés et DCA (créer, confirmer une échéance
//!   avec son opération en une écriture, la passer) ;
//! - `subscription_ops` : abonnements de consommation (créer, modifier, supprimer) ;
//! - `project_ops` : projets (créer, modifier, supprimer) et réserve de précaution ;
//! - `property_ops` : propriétaires d'un bien (copies reliées par le libellé
//!   normalisé : quote-parts, renommage, propriétaire ajouté ou retiré) ;
//! - `audit` : données orphelines et identifiants en double (migration et
//!   restauration, mêmes règles pour les deux backends) ;
//! - `json` : backend JSON (dossier `SCRAT_DATA_DIR`), seul à toucher au disque ;
//! - `sqlite` : backend SQLite (`scrat.db`, feature `sqlite`, serveur seulement) ;
//! - `migrate` : passage JSON → SQLite et retour (empreinte, audit des
//!   orphelins, import vérifié, ouverture du serveur, `--dump-json`).
//!
//! Le reste du code reçoit un `&dyn Store` (via `AppCtx` côté serveur) : il ne
//! lit aucune variable d'environnement et n'ouvre aucun fichier de données.

pub mod audit;
pub mod imports;
pub mod json;
pub mod loan_ops;
#[cfg(feature = "sqlite")]
pub mod migrate;
pub mod model;
pub mod operations;
pub mod plan_ops;
pub mod ops;
pub mod property_ops;
pub mod market_ops;
pub mod project_ops;
pub mod subscription_ops;
#[cfg(feature = "sqlite")]
pub mod sqlite;
pub mod store;

#[cfg(test)]
pub(crate) mod contract;

pub use audit::{Duplicate, Orphan};
pub use imports::{ConfirmedOccurrence, Corrected, ImportRecord};
pub use json::{resolve_data_dir, JsonStore};
pub use model::*;
#[cfg(feature = "sqlite")]
pub use sqlite::SqliteStore;
pub use store::{write_with, Backend, Changes, Store, TrashMove, Uow};
