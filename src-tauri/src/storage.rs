use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub initial_balance: f64,
    pub target: f64,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub account_id: String,
    pub date: NaiveDate,
    pub contribution: f64,
    pub balance: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Property {
    pub id: String,
    pub label: String,
    pub purchase_price: f64,
    #[serde(default = "default_property_share")]
    pub share: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PropertyUpdate {
    pub id: String,
    pub property_id: String,
    pub date: NaiveDate,
    pub estimated_value: f64,
    pub crd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppData {
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    #[serde(default)]
    pub properties: Vec<Property>,
    #[serde(default)]
    pub property_updates: Vec<PropertyUpdate>,
    pub objective_deadline: NaiveDate,
}

fn default_property_share() -> f64 {
    1.0
}

impl AppData {
    pub fn default_data() -> Self {
        AppData {
            accounts: vec![
                Account { id: "livret-a".into(), label: "Livret A".into(), initial_balance: 18700.0, target: 22250.0, color: "#00ff9f".into() },
                Account { id: "per".into(), label: "PER".into(), initial_balance: 3750.0, target: 6000.0, color: "#b388ff".into() },
                Account { id: "pee".into(), label: "PEE Picta".into(), initial_balance: 2100.0, target: 6000.0, color: "#ffb300".into() },
                Account { id: "pea".into(), label: "PEA".into(), initial_balance: 12500.0, target: 23000.0, color: "#00d4ff".into() },
            ],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
        }
    }
}

fn data_dir() -> PathBuf {
    let home = dirs::home_dir().expect("Could not find home directory");
    home.join("Library/Mobile Documents/com~apple~CloudDocs/financial-planner")
}

fn data_file_path() -> PathBuf {
    data_dir().join("data.json")
}

pub fn dashboard_file_path() -> PathBuf {
    data_dir().join("dashboard.html")
}

/// Migrate data from old location (~/.financial-planner/) to iCloud Drive if needed.
fn migrate_if_needed() {
    let home = dirs::home_dir().expect("Could not find home directory");
    let old_path = home.join(".financial-planner").join("data.json");
    let new_path = data_file_path();
    if old_path.exists() && !new_path.exists() {
        if let Some(parent) = new_path.parent() {
            fs::create_dir_all(parent).ok();
        }
        fs::copy(&old_path, &new_path).ok();
        fs::remove_file(&old_path).ok();
        // Clean up old directory if empty
        fs::remove_dir(home.join(".financial-planner")).ok();
    }
}

pub fn load_data() -> AppData {
    migrate_if_needed();
    let path = data_file_path();
    if path.exists() {
        let content = fs::read_to_string(&path).expect("Failed to read data file");
        serde_json::from_str(&content).expect("Failed to parse data file")
    } else {
        let data = AppData::default_data();
        save_data(&data);
        data
    }
}

pub fn save_data(data: &AppData) {
    let path = data_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("Failed to create data directory");
    }
    let json = serde_json::to_string_pretty(data).expect("Failed to serialize data");
    fs::write(&path, json).expect("Failed to write data file");
}

pub fn add_entry(account_id: String, date: NaiveDate, contribution: f64, balance: f64) -> Entry {
    let mut data = load_data();
    let entry = Entry {
        id: Uuid::new_v4().to_string(),
        account_id,
        date,
        contribution,
        balance,
    };
    data.entries.push(entry.clone());
    save_data(&data);
    entry
}

pub fn delete_entry(entry_id: &str) -> bool {
    let mut data = load_data();
    let len_before = data.entries.len();
    data.entries.retain(|e| e.id != entry_id);
    let deleted = data.entries.len() < len_before;
    if deleted {
        save_data(&data);
    }
    deleted
}

pub fn add_property(label: String, purchase_price: f64, share: f64) -> Property {
    let mut data = load_data();
    let property = Property {
        id: Uuid::new_v4().to_string(),
        label,
        purchase_price,
        share,
    };
    data.properties.push(property.clone());
    save_data(&data);
    property
}

pub fn delete_property(property_id: &str) -> bool {
    let mut data = load_data();
    let len_before = data.properties.len();
    data.properties.retain(|p| p.id != property_id);
    let deleted = data.properties.len() < len_before;
    if deleted {
        data.property_updates.retain(|u| u.property_id != property_id);
        save_data(&data);
    }
    deleted
}

pub fn add_property_update(
    property_id: String,
    date: NaiveDate,
    estimated_value: f64,
    crd: f64,
) -> PropertyUpdate {
    let mut data = load_data();
    let update = PropertyUpdate {
        id: Uuid::new_v4().to_string(),
        property_id,
        date,
        estimated_value,
        crd,
    };
    data.property_updates.push(update.clone());
    save_data(&data);
    update
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_default_data_has_four_accounts() {
        let data = AppData::default_data();
        assert_eq!(data.accounts.len(), 4);
        assert_eq!(data.accounts[0].id, "livret-a");
        assert_eq!(data.accounts[3].id, "pea");
    }

    #[test]
    fn test_serde_roundtrip() {
        let data = AppData::default_data();
        let json = serde_json::to_string_pretty(&data).unwrap();
        let parsed: AppData = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.accounts.len(), 4);
        assert_eq!(parsed.objective_deadline, NaiveDate::from_ymd_opt(2026, 12, 31).unwrap());
    }

    #[test]
    fn test_entry_serde() {
        let entry = Entry {
            id: "test-id".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
            contribution: 500.0,
            balance: 13000.0,
        };
        let json = serde_json::to_string(&entry).unwrap();
        let parsed: Entry = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.contribution, 500.0);
        assert_eq!(parsed.balance, 13000.0);
        assert_eq!(parsed.date, NaiveDate::from_ymd_opt(2026, 3, 15).unwrap());
    }

    #[test]
    fn test_property_serde() {
        let prop = Property {
            id: "prop-1".into(),
            label: "Résidence principale".into(),
            purchase_price: 290000.0,
            share: 0.55,
        };
        let json = serde_json::to_string(&prop).unwrap();
        let parsed: Property = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.label, "Résidence principale");
        assert_eq!(parsed.purchase_price, 290000.0);
        assert_eq!(parsed.share, 0.55);
    }

    #[test]
    fn test_property_update_serde() {
        let update = PropertyUpdate {
            id: "upd-1".into(),
            property_id: "prop-1".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(),
            estimated_value: 320000.0,
            crd: 245000.0,
        };
        let json = serde_json::to_string(&update).unwrap();
        let parsed: PropertyUpdate = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.estimated_value, 320000.0);
        assert_eq!(parsed.crd, 245000.0);
    }

    #[test]
    fn test_backward_compat_no_properties() {
        let old_json = r#"{
            "accounts": [],
            "entries": [],
            "objective_deadline": "2026-12-31"
        }"#;
        let parsed: AppData = serde_json::from_str(old_json).unwrap();
        assert!(parsed.properties.is_empty());
        assert!(parsed.property_updates.is_empty());
    }
}
