use crate::storage::{Account, Entry, Property, PropertyUpdate, Household, Tombstone};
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

#[cfg(test)]
mod tests {
    use super::*;
    fn ts(secs: i64) -> DateTime<Utc> { DateTime::<Utc>::from_timestamp(secs, 0).unwrap() }
    fn entry(id: &str, bal: f64, at: i64) -> Entry {
        Entry { id: id.into(), account_id: "a".into(), date: chrono::NaiveDate::from_ymd_opt(2026,1,1).unwrap(),
                contribution: 0.0, balance: bal, deductible: false, modified_at: ts(at) }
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
