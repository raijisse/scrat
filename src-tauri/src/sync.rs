use crate::storage::{Account, Entry, Property, PropertyUpdate, Household, Position, SharesAt, Tombstone};
use chrono::{DateTime, Utc};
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
    by_id
        .into_values()
        .filter(|r| ts.get(r.id()).map_or(true, |&d| d < r.modified_at()))
        .collect()
}

/// Like merge_by_id for positions, but unions the append-only shares_history of
/// records present on both sides (scalar fields follow LWW).
pub fn merge_positions(local: Vec<Position>, remote: Vec<Position>, tombstones: &[Tombstone]) -> Vec<Position> {
    let mut remote_by_id: HashMap<String, Position> = remote.into_iter().map(|p| (p.id.clone(), p)).collect();
    let mut out: Vec<Position> = Vec::new();
    for l in local {
        if let Some(r) = remote_by_id.remove(&l.id) {
            let mut winner = if r.modified_at >= l.modified_at { r.clone() } else { l.clone() };
            winner.shares_history = union_shares(&l, &r);
            out.push(winner);
        } else {
            out.push(l);
        }
    }
    out.extend(remote_by_id.into_values());
    let ts: HashMap<&str, DateTime<Utc>> = tombstones.iter().map(|t| (t.id.as_str(), t.deleted_at)).collect();
    out.into_iter()
        .filter(|p| ts.get(p.id.as_str()).map_or(true, |&d| d < p.modified_at))
        .collect()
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
        let ab = sorted(merge_by_id(a.clone(), b.clone(), &[]));
        let ba = sorted(merge_by_id(b, a, &[]));
        assert_eq!(ids_bals(&ab), ids_bals(&ba));
        let again = sorted(merge_by_id(ab.clone(), ab.clone(), &[]));
        assert_eq!(ids_bals(&ab), ids_bals(&again));
    }

    fn sorted(mut v: Vec<Entry>) -> Vec<Entry> { v.sort_by(|x,y| x.id.cmp(&y.id)); v }
    fn ids_bals(v: &[Entry]) -> Vec<(String,f64)> { v.iter().map(|e|(e.id.clone(), e.balance)).collect() }
}
