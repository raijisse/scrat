use crate::storage::{Account, Entry, Property, PropertyUpdate, Household, Position, SharesAt, Tombstone, AppData, Households, Profile, ProfilesConfig};
use chrono::{DateTime, Utc, Duration};
use std::collections::HashMap;

pub trait Record {
    fn id(&self) -> &str;
    fn modified_at(&self) -> DateTime<Utc>;
}
impl Record for Account { fn id(&self) -> &str { &self.id } fn modified_at(&self) -> DateTime<Utc> { self.modified_at } }
impl Record for Entry { fn id(&self) -> &str { &self.id } fn modified_at(&self) -> DateTime<Utc> { self.modified_at } }
impl Record for Property { fn id(&self) -> &str { &self.id } fn modified_at(&self) -> DateTime<Utc> { self.modified_at } }
impl Record for PropertyUpdate { fn id(&self) -> &str { &self.id } fn modified_at(&self) -> DateTime<Utc> { self.modified_at } }
impl Record for Household { fn id(&self) -> &str { &self.id } fn modified_at(&self) -> DateTime<Utc> { self.modified_at } }

/// Union two record lists by id with last-write-wins, dropping any id whose
/// tombstone is newer than the surviving record. Order-independent.
pub fn merge_by_id<T: Record + Clone>(local: Vec<T>, remote: Vec<T>, tombstones: &[Tombstone]) -> Vec<T> {
    let mut by_id: HashMap<String, T> = HashMap::new();
    for r in local.into_iter().chain(remote.into_iter()) {
        match by_id.get(r.id()) {
            // equal modified_at: keep first-seen; sub-µs ties on Utc::now() are practically impossible
            Some(existing) if existing.modified_at() >= r.modified_at() => {}
            _ => { by_id.insert(r.id().to_string(), r); }
        }
    }
    let ts: HashMap<&str, DateTime<Utc>> =
        tombstones.iter().map(|t| (t.id.as_str(), t.deleted_at)).collect();
    let mut out: Vec<T> = by_id
        .into_values()
        .filter(|r| ts.get(r.id()).map_or(true, |&d| d < r.modified_at()))
        .collect();
    // Sort by id so the output order is deterministic (independent of input order
    // / HashMap iteration), which lets callers compare merge results byte-for-byte.
    out.sort_by(|a, b| a.id().cmp(b.id()));
    out
}

/// Like merge_by_id for positions, but unions the append-only shares_history of
/// records present on both sides (scalar fields follow LWW).
///
/// The output is sorted by id; its order is insignificant (deterministic only so
/// callers can compare merge results byte-for-byte).
pub fn merge_positions(local: Vec<Position>, remote: Vec<Position>, tombstones: &[Tombstone]) -> Vec<Position> {
    let mut remote_by_id: HashMap<String, Position> = remote.into_iter().map(|p| (p.id.clone(), p)).collect();
    let mut out: Vec<Position> = Vec::new();
    for l in local {
        if let Some(r) = remote_by_id.remove(&l.id) {
            // Compute the unioned history first (needs both sides), then move the
            // LWW winner by value and overwrite its history — no full clone.
            let history = union_shares(&l, &r);
            let mut winner = if r.modified_at >= l.modified_at { r } else { l };
            winner.shares_history = history;
            out.push(winner);
        } else {
            out.push(l);
        }
    }
    out.extend(remote_by_id.into_values());
    let ts: HashMap<&str, DateTime<Utc>> = tombstones.iter().map(|t| (t.id.as_str(), t.deleted_at)).collect();
    let mut out: Vec<Position> = out
        .into_iter()
        .filter(|p| ts.get(p.id.as_str()).map_or(true, |&d| d < p.modified_at))
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// Union shares events by date; on a same-date clash keep the value from the
/// position with the newer modified_at (deterministic).
fn union_shares(l: &Position, r: &Position) -> Vec<SharesAt> {
    let (first, second) = if l.modified_at >= r.modified_at { (r, l) } else { (l, r) };
    let mut by_date: HashMap<chrono::NaiveDate, f64> = HashMap::new();
    for s in &first.shares_history { by_date.insert(s.date, s.shares); }
    for s in &second.shares_history { by_date.insert(s.date, s.shares); } // newer overrides
    let mut events: Vec<SharesAt> = by_date.into_iter().map(|(date, shares)| SharesAt { date, shares }).collect();
    events.sort_by_key(|s| s.date);
    events
}

/// The full per-device snapshot exchanged in one sync round-trip.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Store {
    pub profiles: ProfilesConfig,
    pub households: Households,
    pub data: HashMap<String, AppData>, // profile id -> data
}

const TOMBSTONE_TTL_DAYS: i64 = 90;

pub fn purge_tombstones(tombstones: Vec<Tombstone>, now: DateTime<Utc>) -> Vec<Tombstone> {
    let cutoff = now - Duration::days(TOMBSTONE_TTL_DAYS);
    tombstones.into_iter().filter(|t| t.deleted_at >= cutoff).collect()
}

fn merge_tombstones(a: &[Tombstone], b: &[Tombstone]) -> Vec<Tombstone> {
    let mut by_id: HashMap<String, DateTime<Utc>> = HashMap::new();
    for t in a.iter().chain(b.iter()) {
        let e = by_id.entry(t.id.clone()).or_insert(t.deleted_at);
        if t.deleted_at > *e { *e = t.deleted_at; }
    }
    by_id.into_iter().map(|(id, deleted_at)| Tombstone { id, deleted_at }).collect()
}

pub fn merge_app_data(local: &AppData, remote: &AppData) -> AppData {
    let tombstones: Vec<Tombstone> = merge_tombstones(&local.tombstones, &remote.tombstones);
    let (newer, older) = if remote.modified_at >= local.modified_at { (remote, local) } else { (local, remote) };
    let mut out = AppData {
        accounts: merge_by_id(local.accounts.clone(), remote.accounts.clone(), &tombstones),
        entries: merge_by_id(local.entries.clone(), remote.entries.clone(), &tombstones),
        properties: merge_by_id(local.properties.clone(), remote.properties.clone(), &tombstones),
        property_updates: merge_by_id(local.property_updates.clone(), remote.property_updates.clone(), &tombstones),
        positions: merge_positions(local.positions.clone(), remote.positions.clone(), &tombstones),
        objective_deadline: newer.objective_deadline,
        ultimate_target: newer.ultimate_target.clone(),
        currency: newer.currency.clone(),
        badges: { let mut m = older.badges.clone(); m.extend(newer.badges.clone()); m },
        portfolio_snapshots: { let mut m = older.portfolio_snapshots.clone(); m.extend(newer.portfolio_snapshots.clone()); m },
        tombstones: purge_tombstones(tombstones, Utc::now()),
        modified_at: newer.modified_at,
    };
    out.tombstones.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

pub fn merge_households(local: &Households, remote: &Households) -> Households {
    let tombstones = merge_tombstones(&local.tombstones, &remote.tombstones);
    Households {
        households: merge_by_id(local.households.clone(), remote.households.clone(), &tombstones),
        tombstones: purge_tombstones(tombstones, Utc::now()),
    }
}

/// Profiles have no modified_at (rarely edited); union by id, local wins clashes.
pub fn merge_profiles(local: &ProfilesConfig, remote: &ProfilesConfig) -> ProfilesConfig {
    let mut by_id: HashMap<String, Profile> = remote.profiles.iter().cloned().map(|p| (p.id.clone(), p)).collect();
    for p in &local.profiles { by_id.insert(p.id.clone(), p.clone()); }
    let mut profiles: Vec<Profile> = by_id.into_values().collect();
    profiles.sort_by(|a, b| a.id.cmp(&b.id));
    ProfilesConfig { profiles }
}

pub fn merge_store(local: Store, remote: Store) -> Store {
    let mut data: HashMap<String, AppData> = HashMap::new();
    let ids: std::collections::BTreeSet<String> =
        local.data.keys().chain(remote.data.keys()).cloned().collect();
    for id in ids {
        match (local.data.get(&id), remote.data.get(&id)) {
            (Some(l), Some(r)) => { data.insert(id, merge_app_data(l, r)); }
            (Some(l), None) => { data.insert(id, l.clone()); }
            (None, Some(r)) => { data.insert(id, r.clone()); }
            (None, None) => {}
        }
    }
    Store {
        profiles: merge_profiles(&local.profiles, &remote.profiles),
        households: merge_households(&local.households, &remote.households),
        data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ts(secs: i64) -> DateTime<Utc> { DateTime::<Utc>::from_timestamp(secs, 0).unwrap() }
    fn entry(id: &str, bal: f64, at: i64) -> Entry {
        Entry { id: id.into(), account_id: "a".into(), date: chrono::NaiveDate::from_ymd_opt(2026,1,1).unwrap(),
                contribution: 0.0, balance: bal, deductible: false, modified_at: ts(at) }
    }

    fn pos(id: &str, hist: &[(i64,f64)], at: i64) -> Position {
        Position { id: id.into(), account_id: "a".into(), ticker: "T".into(), label: "T".into(),
            shares: 0.0, avg_cost: 0.0,
            shares_history: hist.iter().map(|(d,s)| SharesAt { date: chrono::NaiveDate::from_ymd_opt(2026,1,*d as u32).unwrap(), shares: *s }).collect(),
            modified_at: ts(at) }
    }

    #[test]
    fn positions_union_shares_history() {
        let local = vec![pos("p1", &[(1,10.0)], 10)];
        let remote = vec![pos("p1", &[(2,20.0)], 20)];
        let merged = merge_positions(local, remote, &[]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].shares_history.len(), 2); // both events kept
    }

    #[test]
    fn union_shares_same_date_clash_newer_position_wins() {
        // Same position id, same shares_history date, different shares values.
        // The position with the newer modified_at must win the clash for that date.
        let local = vec![pos("p1", &[(1, 10.0)], 10)]; // older
        let remote = vec![pos("p1", &[(1, 20.0)], 20)]; // newer
        let merged = merge_positions(local, remote, &[]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].shares_history.len(), 1, "single date kept");
        assert_eq!(merged[0].shares_history[0].shares, 20.0, "newer position's value survives");

        // Order-independent: swapping sides keeps the same winner.
        let local = vec![pos("p1", &[(1, 20.0)], 20)]; // newer
        let remote = vec![pos("p1", &[(1, 10.0)], 10)]; // older
        let merged = merge_positions(local, remote, &[]);
        assert_eq!(merged[0].shares_history[0].shares, 20.0, "newer wins regardless of arg order");
    }

    #[test]
    fn tombstone_newer_than_record_prevents_resurrection() {
        let local: Vec<Entry> = vec![];
        let remote = vec![entry("e1", 1.0, 10)];
        let tombstones = vec![Tombstone { id: "e1".into(), deleted_at: ts(20) }];
        let merged = merge_by_id(local, remote, &tombstones);
        assert!(merged.is_empty());
    }

    #[test]
    fn tombstone_equal_timestamp_treated_as_deleted() {
        // boundary: deleted_at == modified_at ⇒ deleted (consistent with the keep predicate d < modified_at)
        let remote = vec![entry("e1", 1.0, 10)];
        let tombstones = vec![Tombstone { id: "e1".into(), deleted_at: ts(10) }];
        assert!(merge_by_id(vec![], remote, &tombstones).is_empty());
    }

    #[test]
    fn union_keeps_records_from_both_sides() {
        let local = vec![entry("e1", 1.0, 10)];
        let remote = vec![entry("e2", 2.0, 10)];
        let merged = merge_by_id(local, remote, &[]);
        assert_eq!(merged.len(), 2);
    }

    #[test]
    fn same_id_newer_modified_at_wins() {
        let local = vec![entry("e1", 1.0, 10)];
        let remote = vec![entry("e1", 99.0, 20)];
        let merged = merge_by_id(local, remote, &[]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].balance, 99.0);
    }

    #[test]
    fn merge_is_commutative_and_idempotent() {
        let a = vec![entry("e1", 1.0, 10), entry("e2", 2.0, 30)];
        let b = vec![entry("e1", 9.0, 20), entry("e3", 3.0, 5)];
        // merge_by_id now sorts its output by id, so a∪b and b∪a are identical
        // Vecs — full order equality holds, not just set equality.
        let ab = merge_by_id(a.clone(), b.clone(), &[]);
        let ba = merge_by_id(b, a, &[]);
        assert_eq!(ids_bals(&ab), ids_bals(&ba), "output Vec order is identical for a∪b and b∪a");
        let again = merge_by_id(ab.clone(), ab.clone(), &[]);
        assert_eq!(ids_bals(&ab), ids_bals(&again));
    }

    fn ids_bals(v: &[Entry]) -> Vec<(String,f64)> { v.iter().map(|e|(e.id.clone(), e.balance)).collect() }

    #[test]
    fn appdata_scalars_follow_store_lww() {
        // Remote newer (b): all scalar fields follow the newer store.
        let mut a = AppData::default_data();
        a.currency = "EUR".into();
        a.objective_deadline = chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
        a.ultimate_target = Some(crate::storage::UltimateTarget { amount: 100.0, target_date: None });
        a.modified_at = ts(10);
        let mut b = AppData::default_data();
        b.currency = "USD".into();
        b.objective_deadline = chrono::NaiveDate::from_ymd_opt(2027, 12, 31).unwrap();
        b.ultimate_target = Some(crate::storage::UltimateTarget { amount: 999.0, target_date: None });
        b.modified_at = ts(20);
        let merged = merge_app_data(&a, &b);
        assert_eq!(merged.currency, "USD");
        assert_eq!(merged.objective_deadline, chrono::NaiveDate::from_ymd_opt(2027, 12, 31).unwrap());
        assert_eq!(merged.ultimate_target.as_ref().unwrap().amount, 999.0);
    }

    #[test]
    fn appdata_scalars_local_newer_wins() {
        // Local newer (a): scalar fields follow local — the inverse LWW case.
        let mut a = AppData::default_data();
        a.currency = "GBP".into();
        a.objective_deadline = chrono::NaiveDate::from_ymd_opt(2028, 6, 30).unwrap();
        a.ultimate_target = Some(crate::storage::UltimateTarget { amount: 42.0, target_date: None });
        a.modified_at = ts(30);
        let mut b = AppData::default_data();
        b.currency = "USD".into();
        b.objective_deadline = chrono::NaiveDate::from_ymd_opt(2027, 1, 1).unwrap();
        b.ultimate_target = Some(crate::storage::UltimateTarget { amount: 999.0, target_date: None });
        b.modified_at = ts(20);
        let merged = merge_app_data(&a, &b);
        assert_eq!(merged.currency, "GBP");
        assert_eq!(merged.objective_deadline, chrono::NaiveDate::from_ymd_opt(2028, 6, 30).unwrap());
        assert_eq!(merged.ultimate_target.as_ref().unwrap().amount, 42.0);
    }

    #[test]
    fn merge_store_is_commutative_on_currency() {
        let a = test_store("EUR", 10);
        let b = test_store("USD", 20);
        let ab = merge_store(a.clone(), b.clone());
        let ba = merge_store(b, a);
        assert_eq!(ab.data["regis"].currency, ba.data["regis"].currency);
        assert_eq!(ab.data["regis"].currency, "USD");
    }

    #[test]
    fn old_tombstones_are_purged() {
        let t = vec![
            Tombstone { id: "old".into(), deleted_at: ts(0) },
            Tombstone { id: "recent".into(), deleted_at: Utc::now() },
        ];
        let kept = purge_tombstones(t, Utc::now());
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].id, "recent");
    }

    fn test_store(cur: &str, at: i64) -> Store {
        let mut d = AppData::default_data(); d.currency = cur.into(); d.modified_at = ts(at);
        Store { profiles: ProfilesConfig { profiles: vec![] }, households: Households::default(),
                data: std::collections::HashMap::from([("regis".to_string(), d)]) }
    }

    #[test]
    fn resync_of_a_merged_store_is_value_equal_noop() {
        // Build a store whose AppData has the nondeterministic HashMap fields populated
        // (badges + portfolio_snapshots) — these are what made a to_string() comparison
        // false-positive on every sync.
        let mut d = AppData::default_data();
        d.currency = "EUR".into();
        d.modified_at = ts(100);
        d.badges.insert("b1".into(), crate::storage::BadgeUnlock { unlocked_at: chrono::NaiveDate::from_ymd_opt(2026,1,1).unwrap() });
        d.badges.insert("b2".into(), crate::storage::BadgeUnlock { unlocked_at: chrono::NaiveDate::from_ymd_opt(2026,2,1).unwrap() });
        d.portfolio_snapshots.insert("2026-05_pea".into(), 15000.0);
        d.portfolio_snapshots.insert("2026-04_pea".into(), 5000.0);
        let store = Store {
            profiles: ProfilesConfig { profiles: vec![] },
            households: Households::default(),
            data: std::collections::HashMap::from([("regis".to_string(), d)]),
        };
        // The first sync canonicalises (Vec fields become id-sorted) — this is what
        // lands on disk. (A pre-sync store may legitimately reorder once here.)
        let merged0 = merge_store(store.clone(), store.clone());
        // A SUBSEQUENT sync must be a no-op: `local` = merged0 from disk; a JSON
        // round-trip stands in for the HTTP response (fresh HashMap seed). The
        // change-detection comparison sync_now uses (serde_json::to_value) must report
        // "no change", independent of HashMap iteration order.
        let roundtripped: Store = serde_json::from_str(&serde_json::to_string(&merged0).unwrap()).unwrap();
        let merged1 = merge_store(merged0.clone(), roundtripped);
        assert_eq!(
            serde_json::to_value(&merged1).unwrap(),
            serde_json::to_value(&merged0).unwrap(),
            "re-syncing an already-merged store must be value-equal (changed=false), \
             independent of HashMap iteration order"
        );
    }
}
