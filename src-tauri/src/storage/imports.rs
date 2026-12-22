//! Bank statement imports (format 14): what an import wrote, kept so it can
//! be listed and undone exactly. Types only for now.

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use super::operations::Op;

/// What one import wrote into a profile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportRecord {
    pub id: String,
    pub account_id: String,
    pub source: String,
    pub period_from: NaiveDate,
    pub period_to: NaiveDate,
    pub key: String,
    pub created_at: DateTime<Utc>,
    /// Ids of the operations the import added.
    pub added: Vec<String>,
    /// Operations the import modified, as they were before.
    pub corrected: Vec<Corrected>,
    /// Scheduled occurrences the import confirmed.
    pub confirmed: Vec<ConfirmedOccurrence>,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undone_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Corrected {
    pub operation_id: String,
    pub before: Op,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConfirmedOccurrence {
    pub plan_id: String,
    pub date: NaiveDate,
}
