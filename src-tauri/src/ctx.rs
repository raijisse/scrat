//! Contexte du serveur, construit une fois au démarrage (`scrat-server`) et
//! injecté partout (routeur, tableau de bord, boucle des cours) : rien ne relit
//! l'environnement ni n'ouvre de fichier de données en dehors du store.

use crate::price_history::PriceCache;
use crate::quotes::{self, QuoteCache};
use crate::storage::Store;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppCtx {
    /// Persistance (JSON aujourd'hui).
    pub store: Arc<dyn Store>,
    /// Cours en direct, en mémoire (60 s).
    pub quotes: QuoteCache,
    /// Cache disque des clôtures et dividendes (hors dossier de données).
    pub prices: PriceCache,
    /// Chandeliers d'un an par titre, en mémoire (Marchés).
    pub candles: crate::candles::CandleCache,
}

impl AppCtx {
    pub fn new(store: Arc<dyn Store>, prices: PriceCache) -> Self {
        AppCtx { store, quotes: quotes::new_cache(), prices, candles: crate::candles::new_cache() }
    }
}
